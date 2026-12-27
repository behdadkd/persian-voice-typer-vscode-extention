const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');

const AUTO_THREADS = 4;
const LOAD_TIMEOUT_MS = 60000;

/** TinyASR model on the CPU. Same interface as Engine in engine.js. */
class TinyEngine {
  /**
   * files: { wasmPath, vadPath, modelPath }; languages: codes the model has, default first.
   * threads: CPU threads; 0 = automatic.
   */
  static async open(files, languages, { threads = 0 } = {}) {
    const n = Math.max(1, Math.min(threads || AUTO_THREADS, os.availableParallelism()));
    const engine = new TinyEngine({ ...files, threads: n }, languages);
    try {
      await engine.ready;
    } catch (e) {
      throw new Error(`Could not load model: ${e.message}`);
    }
    return engine;
  }

  constructor(workerData, languages) {
    this.languages = languages;
    this.threads = workerData.threads;
    this.device = 'CPU';
    this.deviceType = 'cpu';
    this.closed = false;
    this.jobs = new Map();
    this.nextId = 1;
    this.worker = new Worker(path.join(__dirname, 'tinyasrWorker.js'), { workerData });
    // Job 0 is loading the model.
    this.ready = this._job(0, LOAD_TIMEOUT_MS);
    this.worker.on('message', ({ id, text, error }) => {
      const job = this.jobs.get(id);
      if (error) job?.reject(new Error(error));
      else job?.resolve(text);
    });
    this.worker.on('error', (e) => this._close(e.message));
    this.worker.on('exit', () => this._close('the speech engine stopped'));
  }

  // If the worker never answers, the job fails and the engine closes, so dictation can't get stuck.
  _job(id, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this._close('the speech engine did not respond'), timeoutMs);
      const settle = (fn) => (value) => {
        clearTimeout(timer);
        this.jobs.delete(id);
        fn(value);
      };
      this.jobs.set(id, { resolve: settle(resolve), reject: settle(reject) });
    });
  }

  _close(reason) {
    if (this.closed) return;
    this.closed = true;
    for (const job of [...this.jobs.values()]) job.reject(new Error(reason));
    this.worker.terminate();
  }

  /** pcm: Float32Array, 16 kHz mono. The worker handles requests in order. */
  transcribe(pcm, language) {
    if (this.closed) return Promise.reject(new Error('Model is closed.'));
    const id = this.nextId++;
    const seconds = pcm.length / 16000;
    const job = this._job(id, 30000 + seconds * 3000);
    this.last = job.catch(() => {});
    this.worker.postMessage({ id, pcm, language: this.languages.includes(language) ? language : this.languages[0] });
    return job.catch((e) => { throw new Error(`Transcription failed: ${e.message}`); });
  }

  /** Lets queued recordings finish, then stops the worker. */
  async dispose() {
    await this.last;
    this._close('Model is closed.');
  }
}

module.exports = { TinyEngine };
