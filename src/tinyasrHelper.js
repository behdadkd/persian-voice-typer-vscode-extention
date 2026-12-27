// One extra CPU thread for tinyasrWorker.js: the same module on the shared memory, with its own stack.
const { parentPort, workerData } = require('worker_threads');

const { module: wasm, memory, ctl, spin, stackTop, tls } = workerData;
const x = new WebAssembly.Instance(wasm, {
  env: {
    memory,
    now: () => performance.now() / 1000,
    parallel_for: () => { throw new Error('nested parallel step'); },
  },
}).exports;
x.__stack_pointer.value = stackTop;
x.__wasm_init_tls(tls);

let seen = Atomics.load(ctl, 0);
parentPort.postMessage('ready');
for (;;) {
  // Steps follow each other within microseconds, so spin briefly before sleeping.
  for (let k = 0; Atomics.load(ctl, 0) === seen; k++) if (k > spin) Atomics.wait(ctl, 0, seen);
  seen = Atomics.load(ctl, 0);
  const n = ctl[1];
  const task = ctl[4];
  const ctx = ctl[5];
  for (let i; (i = Atomics.add(ctl, 2, 1)) < n;) x.tinyasr_web_task(task, ctx, i);
  Atomics.add(ctl, 3, 1);
  Atomics.notify(ctl, 3);
}
