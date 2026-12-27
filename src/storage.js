const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const vscode = require('vscode');
const { RUNTIME, TINY_RUNTIME } = require('./models');
const { download } = require('./download');

const MB = 1e6;
const fmtMB = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / MB)} MB`);

// Development builds used the ID voicetyper.voicetyper. Its downloads are moved over once, so
// people who tried those builds don't download 0.5–1.6 GB again.
const OLD_ID = 'voicetyper.voicetyper';

class Storage {
  constructor(context) {
    this.root = context.globalStorageUri.fsPath;
    this.modelsDir = path.join(this.root, 'models');
    this.runtimeDir = path.join(this.root, 'runtime', RUNTIME.version, RUNTIME.dir);
    this.tinyDir = path.join(this.root, 'runtime', TINY_RUNTIME.version);
    adoptOldStorage(this.root);
    fs.mkdirSync(this.modelsDir, { recursive: true });
  }

  modelPath(model) {
    return path.join(this.modelsDir, model.file);
  }

  hasModel(model) {
    return fs.existsSync(this.modelPath(model));
  }

  hasPartial(model) {
    return fs.existsSync(this.modelPath(model) + '.part');
  }

  deleteModel(model) {
    fs.rmSync(this.modelPath(model), { force: true });
    fs.rmSync(this.modelPath(model) + '.part', { force: true });
  }

  hasRuntime() {
    return fs.existsSync(path.join(this.runtimeDir, 'transcribe.dll'));
  }

  async ensureRuntime() {
    if (this.hasRuntime()) return this.runtimeDir;
    const base = path.dirname(this.runtimeDir);
    fs.mkdirSync(base, { recursive: true });
    const archive = path.join(base, 'runtime.tar.gz');
    await this._download('runtime', `Downloading speech engine (${fmtMB(RUNTIME.size)})`, RUNTIME, archive);
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    await promisify(execFile)(tar, ['-xzf', archive, '-C', base]);
    fs.rmSync(archive, { force: true });
    if (!this.hasRuntime()) throw new Error('Speech engine archive did not contain transcribe.dll.');
    return this.runtimeDir;
  }

  tinyFiles() {
    return {
      wasmPath: path.join(this.tinyDir, TINY_RUNTIME.wasm.file),
      vadPath: path.join(this.tinyDir, TINY_RUNTIME.vad.file),
    };
  }

  async ensureTinyRuntime() {
    fs.mkdirSync(this.tinyDir, { recursive: true });
    for (const item of [TINY_RUNTIME.wasm, TINY_RUNTIME.vad]) {
      const dest = path.join(this.tinyDir, item.file);
      if (!fs.existsSync(dest)) {
        await this._download(item.file, `Downloading TinyASR engine (${fmtMB(item.size)})`, item, dest);
      }
    }
    return this.tinyFiles();
  }

  /** The engine a model runs on, for the panel. */
  runtimeState(model) {
    if (model.engine !== 'tinyasr') {
      return {
        version: RUNTIME.version, size: RUNTIME.size, installed: this.hasRuntime(),
        download: this.downloads.get('runtime') || null,
      };
    }
    return {
      version: TINY_RUNTIME.version, size: TINY_RUNTIME.size,
      installed: Object.values(this.tinyFiles()).every((f) => fs.existsSync(f)),
      download: this.downloads.get(TINY_RUNTIME.wasm.file) || this.downloads.get(TINY_RUNTIME.vad.file) || null,
    };
  }

  async ensureRuntimeFor(model) {
    return model.engine === 'tinyasr' ? this.ensureTinyRuntime() : this.ensureRuntime();
  }

  async ensureModel(model) {
    const dest = this.modelPath(model);
    if (fs.existsSync(dest)) return dest;
    await this._download(model.id, `Downloading ${model.label} (${fmtMB(model.size)})`, model, dest);
    return dest;
  }

  /** Active downloads, keyed by model id or 'runtime': { got, total }. */
  downloads = new Map();
  _controllers = new Map();
  _pending = new Map();
  _listeners = new Set();

  onChange(fn) {
    this._listeners.add(fn);
    return { dispose: () => this._listeners.delete(fn) };
  }

  _emit() {
    for (const fn of this._listeners) fn();
  }

  cancelDownload(id) {
    this._controllers.get(id)?.abort();
  }

  // Concurrent requests for the same file share one download.
  _download(id, title, item, dest) {
    if (!this._pending.has(id)) {
      const ctrl = new AbortController();
      this._controllers.set(id, ctrl);
      this.downloads.set(id, { got: 0, total: item.size });
      this._emit();
      let lastEmit = 0;
      const job = withProgress(title, ctrl, (onProgress) =>
        download(item.url, dest, {
          size: item.size, sha256: item.sha256, signal: ctrl.signal,
          onProgress: (got, total) => {
            onProgress(got, total);
            this.downloads.set(id, { got, total });
            // Data arrives in many small chunks; redrawing every panel for each one is wasteful.
            if (Date.now() - lastEmit < 250) return;
            lastEmit = Date.now();
            this._emit();
          },
        }))
        .finally(() => {
          this._pending.delete(id);
          this._controllers.delete(id);
          this.downloads.delete(id);
          this._emit();
        });
      this._pending.set(id, job);
    }
    return this._pending.get(id);
  }
}

function adoptOldStorage(root) {
  const old = path.join(path.dirname(root), OLD_ID);
  if (old === root || !fs.existsSync(old)) return;
  try {
    for (const dir of ['models', 'runtime']) {
      const from = path.join(old, dir);
      if (!fs.existsSync(from)) continue;
      fs.mkdirSync(path.join(root, dir), { recursive: true });
      for (const name of fs.readdirSync(from)) {
        const to = path.join(root, dir, name);
        if (!fs.existsSync(to)) fs.renameSync(path.join(from, name), to);
      }
    }
  } catch {
    // A file in use or on another drive: it is simply downloaded again when needed.
  }
}

function withProgress(title, ctrl, task) {
  return vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title, cancellable: true },
    async (progress, token) => {
      token.onCancellationRequested(() => ctrl.abort());
      let lastPct = 0;
      let lastReport = 0;
      try {
        return await task((got, total) => {
          const now = Date.now();
          if (!total || now - lastReport < 250) return;
          lastReport = now;
          const pct = Math.floor((got / total) * 100);
          progress.report({ increment: pct - lastPct, message: `${fmtMB(got)} / ${fmtMB(total)}` });
          lastPct = pct;
        });
      } catch (e) {
        if (ctrl.signal.aborted) throw new CancelledError();
        throw e;
      }
    });
}

class CancelledError extends Error {
  constructor() {
    super('Download paused. Start it again to resume.');
    this.cancelled = true;
  }
}

module.exports = { Storage, fmtMB, MB };
