// Runs the TinyASR WebAssembly module off the extension host's main thread.
const { Worker, parentPort, workerData } = require('worker_threads');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');

const ERR_SIZE = 512;
const CHUNK = 16000 * 5;

let x;
let models;
let memory;

const mem = () => new Uint8Array(memory.buffer);

function readString(p) {
  const m = mem();
  return Buffer.from(m.subarray(p, m.indexOf(0, p))).toString('utf8');
}

function withBytes(bytes, fn) {
  const p = x.tinyasr_alloc(bytes.length);
  mem().set(bytes, p);
  try {
    return fn(p, bytes.length);
  } finally {
    x.tinyasr_dealloc(p, bytes.length);
  }
}

// make(err, errSize) returns a pointer, or 0 with the reason in err.
function create(make, fallback) {
  const err = x.tinyasr_alloc(ERR_SIZE);
  mem()[err] = 0;
  try {
    const p = make(err, ERR_SIZE);
    if (!p) throw new Error(readString(err) || fallback);
    return p;
  } finally {
    x.tinyasr_dealloc(err, ERR_SIZE);
  }
}

// Shared control block: [step, task count, next task, helpers done, task, ctx]. See tinyasrHelper.js.
const STACK = 1 << 20;
const SPIN = 2000;
const ctl = new Int32Array(new SharedArrayBuffer(24));
let helpers = 0;

// Called by the module: runs task(ctx, i) for every i < n on the helpers and this thread.
function parallelFor(n, task, ctx) {
  ctl[1] = n;
  ctl[4] = task;
  ctl[5] = ctx;
  Atomics.store(ctl, 2, 0);
  Atomics.store(ctl, 3, 0);
  Atomics.add(ctl, 0, 1);
  Atomics.notify(ctl, 0);
  for (let i; (i = Atomics.add(ctl, 2, 1)) < n;) x.tinyasr_web_task(task, ctx, i);
  // ctx is only valid until this returns, so wait for every helper.
  for (let k = 0, done; (done = Atomics.load(ctl, 3)) < helpers; k++) {
    if (k > SPIN) Atomics.wait(ctl, 3, done, 1);
  }
}

function startHelper(module) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'tinyasrHelper.js'), {
      workerData: {
        module, memory, ctl, spin: SPIN,
        stackTop: x.tinyasr_alloc(STACK) + STACK,
        tls: x.tinyasr_alloc(x.__tls_size.value),
      },
    });
    w.once('message', resolve);
    // A helper that dies later would leave parallelFor waiting, so let it take this worker down.
    w.on('error', (e) => { reject(e); throw e; });
  });
}

async function load({ wasmPath, vadPath, modelPath, threads }) {
  // The limits must match the ones the module was built with.
  memory = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
  const module = await WebAssembly.compile(fs.readFileSync(wasmPath));
  x = (await WebAssembly.instantiate(module, {
    env: { memory, now: () => performance.now() / 1000, parallel_for: parallelFor },
  })).exports;
  await Promise.all(Array.from({ length: threads - 1 }, () => startHelper(module)));
  helpers = threads - 1;
  const model = zlib.gunzipSync(fs.readFileSync(modelPath));
  const vad = zlib.gunzipSync(fs.readFileSync(vadPath));
  models = create((err, n) => withBytes(model, (mp, ml) => withBytes(vad, (vp, vl) =>
    x.tinyasr_load(mp, ml, vp, vl, err, n))), 'unknown error');
  if (helpers) x.tinyasr_set_parallel_for(models, x.tinyasr_web_parallel_for(), 0, threads);
}

function transcribe(pcm, language) {
  const file = create((err, n) => withBytes(Buffer.from(language + '\0'), (lang) =>
    x.tinyasr_file_new(models, lang, 0, err, n)), 'could not start recognition');
  let text = '';
  const drain = () => {
    for (let r; (r = x.tinyasr_file_next(file));) {
      // "join" marks a piece that continues the previous word.
      for (const w of JSON.parse(readString(r))) text += (w.join ? '' : ' ') + w.text;
    }
  };
  try {
    for (let i = 0; i < pcm.length; i += CHUNK) {
      const part = pcm.subarray(i, i + CHUNK);
      withBytes(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), (p) =>
        x.tinyasr_file_push(file, p, part.length));
      drain();
    }
    x.tinyasr_file_finish(file);
    drain();
  } finally {
    x.tinyasr_file_free(file);
  }
  return text.trim();
}

parentPort.on('message', ({ id, pcm, language }) => {
  try {
    parentPort.postMessage({ id, text: transcribe(pcm, language) });
  } catch (e) {
    parentPort.postMessage({ id, error: e.message || String(e) });
  }
});

load(workerData).then(
  () => parentPort.postMessage({ id: 0 }),
  (e) => parentPort.postMessage({ id: 0, error: e.message || String(e) }),
);
