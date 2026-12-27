const koffi = require('./ffi');
const path = require('path');

const TIMESTAMPS_SEGMENT = 2;
const ABI_RUN_PARAMS = 2;
const ABI_SEGMENT = 6;
const ABI_DEVICE_INFO = 13;
const ABI_MODEL_LOAD_PARAMS = 0;
const ABI_SESSION_PARAMS = 1;
const BACKEND_AUTO = 0;
const BACKEND_CPU = 1;
const DEVICE_TYPES = ['cpu', 'gpu', 'igpu', 'accel'];

let api;

function load(runtimeDir, backendDir = runtimeDir) {
  if (api) return api;
  const lib = koffi.load(path.join(runtimeDir, 'transcribe.dll'));
  const RunParams = koffi.struct('vt_run_params', {
    struct_size: 'uint64', task: 'int', timestamps: 'int', pnc: 'int', itn: 'int', diarize: 'int',
    language: 'const char *', target_language: 'const char *', keep_special_tags: 'bool', family: 'void *',
    spec_k_drafts: 'int32', vocabulary: 'void *', n_vocabulary: 'int32', prompt: 'const char *',
    prefix: 'const char *', transcript_style: 'int',
  });
  const Segment = koffi.struct('vt_segment', {
    struct_size: 'uint64', t0_ms: 'int64', t1_ms: 'int64', first_word: 'int', n_words: 'int',
    first_token: 'int', n_tokens: 'int', text: 'const char *', speaker_id: 'int32',
  });
  const DeviceInfo = koffi.struct('vt_device_info', {
    struct_size: 'uint64', name: 'const char *', description: 'const char *', kind: 'const char *',
    device_id: 'const char *', memory_total: 'uint64', memory_free: 'uint64', device_type: 'int',
    device_uuid: 'const char *',
  });
  const LoadParams = koffi.struct('vt_load_params', {
    struct_size: 'uint64', backend: 'int', device: 'void *', no_mmap: 'bool', metadata_only: 'bool',
  });
  const SessionParams = koffi.struct('vt_session_params', {
    struct_size: 'uint64', n_threads: 'int', kv_type: 'int', n_ctx: 'int32',
  });
  api = {
    RunParams,
    Segment,
    abiSize: lib.func('size_t transcribe_abi_struct_size(int)'),
    statusString: lib.func('const char *transcribe_status_string(int)'),
    initBackends: lib.func('int transcribe_init_backends(const char *dir)'),
    open: lib.func('int transcribe_open(const char *path, vt_load_params *lp, vt_session_params *sp, _Out_ void **out)'),
    loadParamsInit: lib.func('void transcribe_model_load_params_init(_Out_ vt_load_params *p)'),
    sessionParamsInit: lib.func('void transcribe_session_params_init(_Out_ vt_session_params *p)'),
    deviceCount: lib.func('int transcribe_device_count()'),
    deviceGet: lib.func('void *transcribe_device_get(int i)'),
    close: lib.func('void transcribe_close(void *s)'),
    getModel: lib.func('void *transcribe_get_model(void *s)'),
    backend: lib.func('const char *transcribe_model_backend(void *m)'),
    runParamsInit: lib.func('void transcribe_run_params_init(_Out_ vt_run_params *p)'),
    run: lib.func('int transcribe_run(void *s, float *pcm, int n, vt_run_params *p)'),
    nSegments: lib.func('int transcribe_n_segments(void *s)'),
    segmentInit: lib.func('void transcribe_segment_init(_Out_ vt_segment *p)'),
    getSegment: lib.func('int transcribe_get_segment(void *s, int i, _Inout_ vt_segment *out)'),
    fullText: lib.func('const char *transcribe_full_text(void *s)'),
    modelDevice: lib.func('void *transcribe_model_device(void *m)'),
    deviceInfoInit: lib.func('void transcribe_device_info_init(_Out_ vt_device_info *p)'),
    deviceGetInfo: lib.func('int transcribe_device_get_info(void *d, _Inout_ vt_device_info *out)'),
  };
  if (Number(api.abiSize(ABI_RUN_PARAMS)) !== koffi.sizeof(RunParams) ||
      Number(api.abiSize(ABI_SEGMENT)) !== koffi.sizeof(Segment) ||
      Number(api.abiSize(ABI_DEVICE_INFO)) !== koffi.sizeof(DeviceInfo) ||
      Number(api.abiSize(ABI_MODEL_LOAD_PARAMS)) !== koffi.sizeof(LoadParams) ||
      Number(api.abiSize(ABI_SESSION_PARAMS)) !== koffi.sizeof(SessionParams)) {
    api = undefined;
    throw new Error('transcribe.cpp version does not match this extension.');
  }
  const st = api.initBackends(backendDir);
  if (st !== 0) throw new Error('transcribe.cpp: ' + api.statusString(st));
  return api;
}

const callAsync = (fn, ...args) =>
  new Promise((resolve, reject) => fn.async(...args, (err, res) => (err ? reject(err) : resolve(res))));

function deviceInfo(a, dev) {
  const info = {};
  a.deviceInfoInit(info);
  if (a.deviceGetInfo(dev, info) !== 0) return null;
  return {
    // device_uuid is stable across restarts; device handles are not.
    id: info.device_uuid || info.device_id || info.description || info.name,
    name: info.description || info.name,
    type: DEVICE_TYPES[info.device_type] || 'gpu',
    memory: Number(info.memory_total),
  };
}

/** Compute devices the engine can use: GPUs first, then integrated GPUs, then the CPU. */
function listDevices(runtimeDir) {
  const a = load(runtimeDir);
  const out = [];
  for (let i = 0; i < a.deviceCount(); i++) {
    const info = deviceInfo(a, a.deviceGet(i));
    if (info && info.type !== 'accel') out.push(info);
  }
  const rank = { gpu: 0, igpu: 1, cpu: 2 };
  return out.sort((x, y) => rank[x.type] - rank[y.type]);
}

/** One loaded model. Native calls run on a worker thread so VS Code stays responsive. */
class Engine {
  /**
   * device: 'auto' (best GPU, else CPU), 'cpu', or a device id from listDevices().
   * threads: CPU threads; 0 lets the engine choose.
   * backendDir: folder to load compute backends from, if not runtimeDir.
   */
  static async open(runtimeDir, modelPath, { device = 'auto', threads = 0, backendDir } = {}) {
    const a = load(runtimeDir, backendDir);
    const lp = {};
    a.loadParamsInit(lp);
    if (device === 'cpu') {
      lp.backend = BACKEND_CPU;
    } else if (device !== 'auto') {
      let handle = null;
      for (let i = 0; i < a.deviceCount() && !handle; i++) {
        const dev = a.deviceGet(i);
        if (deviceInfo(a, dev)?.id === device) handle = dev;
      }
      if (!handle) throw new Error('The selected processor was not found. Choose another one in the Persian Voice Typer panel.');
      lp.backend = BACKEND_AUTO;
      lp.device = handle;
    }
    const sp = {};
    a.sessionParamsInit(sp);
    sp.n_threads = Math.max(0, threads | 0);
    const out = [null];
    const st = await callAsync(a.open, modelPath, lp, sp, out);
    if (st !== 0) throw new Error(`Could not load model: ${a.statusString(st)}`);
    return new Engine(a, out[0]);
  }

  constructor(a, session) {
    this.api = a;
    this.session = session;
    const model = a.getModel(session);
    this.backend = a.backend(model);
    this.device = this.backend;
    this.deviceType = 'gpu';
    try {
      const dev = a.modelDevice(model);
      const info = dev && deviceInfo(a, dev);
      if (info) {
        this.device = info.name;
        this.deviceType = info.type;
      }
    } catch { /* keep backend name */ }
    this.busy = Promise.resolve();
  }

  /** pcm: Float32Array, 16 kHz mono. */
  transcribe(pcm, language) {
    const job = this.busy.then(() => this._run(pcm, language));
    this.busy = job.catch(() => {});
    return job;
  }

  async _run(pcm, language) {
    const a = this.api;
    if (!this.session) throw new Error('Model is closed.');
    const params = {};
    a.runParamsInit(params);
    params.language = language || null;
    params.timestamps = TIMESTAMPS_SEGMENT;
    const st = await callAsync(a.run, this.session, pcm, pcm.length, params);
    if (st !== 0) throw new Error(`Transcription failed: ${a.statusString(st)}`);
    // The model card recommends joining segments; full_text can repeat text across windows.
    const n = a.nSegments(this.session);
    if (n <= 0) return (a.fullText(this.session) || '').trim();
    const parts = [];
    for (let i = 0; i < n; i++) {
      const seg = {};
      a.segmentInit(seg);
      if (a.getSegment(this.session, i, seg) === 0 && seg.text) parts.push(seg.text.trim());
    }
    return parts.filter(Boolean).join(' ');
  }

  async dispose() {
    await this.busy;
    if (this.session) this.api.close(this.session);
    this.session = null;
  }
}

module.exports = { Engine, listDevices };
