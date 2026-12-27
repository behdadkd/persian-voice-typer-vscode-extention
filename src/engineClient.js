const fs = require('fs');
const path = require('path');
const { fork } = require('child_process');

// transcribe.dll loads the GPU driver, and a process can't fully let go of it again. So it runs in a
// child process that exists only while a Whisper model is loaded; ending it frees everything.
class EngineProcess {
  constructor() {
    this.jobs = new Map();
    this.nextId = 1;
    this.closed = false;
    this.child = fork(path.join(__dirname, 'engineProcess.js'), [], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      execArgv: [],
      serialization: 'advanced', // sends audio as binary
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    this.exited = new Promise((resolve) => {
      const done = (reason) => {
        this.closed = true;
        for (const job of this.jobs.values()) job.reject(new Error(reason));
        this.jobs.clear();
        resolve();
      };
      this.child.once('exit', () => done('The speech engine stopped. Try again.'));
      this.child.once('error', (e) => done(`Could not start the speech engine: ${e.message}`));
    });
    this.child.on('message', ({ id, result, error }) => {
      const job = this.jobs.get(id);
      this.jobs.delete(id);
      if (error) job?.reject(new Error(error));
      else job?.resolve(result);
    });
  }

  call(action, args) {
    if (this.closed) return Promise.reject(new Error('Model is closed.'));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.jobs.set(id, { resolve, reject });
      this.child.send({ id, action, args }, (e) => {
        if (e && this.jobs.delete(id)) reject(e);
      });
    });
  }

  /** Resolves once the process is gone, so its model file can be deleted. */
  kill() {
    if (!this.closed) this.child.kill();
    return this.exited;
  }
}

// The engine loads every ggml-*.dll in its backend folder. For CPU use, give it one without the GPU backend.
function cpuBackendDir(runtimeDir) {
  const dir = path.join(runtimeDir, 'cpu-only');
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(runtimeDir)) {
    const to = path.join(dir, name);
    if (/^ggml-cpu.*\.dll$/i.test(name) && !fs.existsSync(to)) {
      try {
        fs.linkSync(path.join(runtimeDir, name), to);
      } catch {
        fs.copyFileSync(path.join(runtimeDir, name), to);
      }
    }
  }
  return dir;
}

/** Whisper model in its own process. Same interface as Engine in engine.js. */
class EngineClient {
  static async open(runtimeDir, modelPath, options) {
    const proc = new EngineProcess();
    try {
      const backendDir = options.device === 'cpu' ? cpuBackendDir(runtimeDir) : runtimeDir;
      const info = await proc.call('open', { runtimeDir, backendDir, modelPath, options });
      return new EngineClient(proc, info);
    } catch (e) {
      proc.kill();
      throw e;
    }
  }

  constructor(proc, { device, deviceType, devices }) {
    this.proc = proc;
    this.device = device;
    this.deviceType = deviceType;
    this.devices = devices;
    this.last = Promise.resolve();
  }

  get closed() {
    return this.proc.closed;
  }

  transcribe(pcm, language) {
    const job = this.proc.call('transcribe', { pcm, language });
    this.last = job.catch(() => {});
    return job;
  }

  /** Lets queued recordings finish, then ends the process. */
  async dispose() {
    await this.last;
    await this.proc.kill();
  }
}

/** Lists compute devices in a process that ends right away. */
async function probeDevices(runtimeDir) {
  const proc = new EngineProcess();
  try {
    return await proc.call('devices', { runtimeDir });
  } finally {
    proc.kill();
  }
}

module.exports = { EngineClient, probeDevices };
