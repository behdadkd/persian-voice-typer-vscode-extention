const koffi = require('./ffi');

// Records the default microphone at 16 kHz mono 16-bit with the Windows waveIn API. Audio is
// read in small buffers while recording, so callers can transcribe it before recording stops.
const RATE = 16000;
const BUF_SAMPLES = 1600; // 100 ms per buffer
const N_BUFS = 8;
const POLL_MS = 25;
const WHDR_DONE = 1;
const WAVE_MAPPER = 0xffffffff;

let w;
function api() {
  if (w) return w;
  // Registered by name; referenced as vt_waveformatex in the waveInOpen signature below.
  koffi.struct('vt_waveformatex', {
    wFormatTag: 'uint16', nChannels: 'uint16', nSamplesPerSec: 'uint32', nAvgBytesPerSec: 'uint32',
    nBlockAlign: 'uint16', wBitsPerSample: 'uint16', cbSize: 'uint16',
  });
  const WAVEHDR = koffi.struct('vt_wavehdr', {
    lpData: 'void *', dwBufferLength: 'uint32', dwBytesRecorded: 'uint32', dwUser: 'uintptr',
    dwFlags: 'uint32', dwLoops: 'uint32', lpNext: 'void *', reserved: 'uintptr',
  });
  const lib = koffi.load('winmm.dll');
  w = {
    WAVEHDR,
    hdrSize: koffi.sizeof(WAVEHDR),
    open: lib.func('uint32 __stdcall waveInOpen(_Out_ void **h, uint32 dev, vt_waveformatex *fmt, uintptr cb, uintptr inst, uint32 flags)'),
    prepare: lib.func('uint32 __stdcall waveInPrepareHeader(void *h, void *hdr, uint32 size)'),
    unprepare: lib.func('uint32 __stdcall waveInUnprepareHeader(void *h, void *hdr, uint32 size)'),
    add: lib.func('uint32 __stdcall waveInAddBuffer(void *h, void *hdr, uint32 size)'),
    start: lib.func('uint32 __stdcall waveInStart(void *h)'),
    stop: lib.func('uint32 __stdcall waveInStop(void *h)'),
    reset: lib.func('uint32 __stdcall waveInReset(void *h)'),
    close: lib.func('uint32 __stdcall waveInClose(void *h)'),
    errorText: lib.func('uint32 __stdcall waveInGetErrorTextW(uint32 err, _Out_ char16_t *buf, uint32 n)'),
    fmt: {
      wFormatTag: 1, nChannels: 1, nSamplesPerSec: RATE, nAvgBytesPerSec: RATE * 2,
      nBlockAlign: 2, wBitsPerSample: 16, cbSize: 0,
    },
  };
  return w;
}

function check(code, what) {
  if (!code) return;
  const buf = Buffer.alloc(512);
  api().errorText(code, buf, 256);
  throw new Error(`Microphone (${what}): ${buf.toString('utf16le').replace(/\0[\s\S]*$/, '') || `error ${code}`}`);
}

let rec = null; // { handle, hdrs: [{ hdr, data }], chunks: Float32Array[], length, timer }

function readHeader(h) {
  return koffi.decode(h.hdr, api().WAVEHDR);
}

// Moves every finished buffer's audio into rec.chunks and hands the buffer back to the driver.
function drain(requeue) {
  const a = api();
  for (const h of rec.hdrs) {
    const info = readHeader(h);
    if (!(info.dwFlags & WHDR_DONE)) continue;
    const n = info.dwBytesRecorded >> 1;
    if (n > 0) {
      // decode copies the samples; koffi.view (external buffers) is not allowed in VS Code's Electron.
      const pcm = koffi.decode(h.data, 'int16', n);
      const f = new Float32Array(n);
      let sum = 0;
      for (let i = 0; i < n; i++) {
        f[i] = pcm[i] / 32768;
        sum += f[i] * f[i];
      }
      rec.chunks.push(f);
      rec.length += n;
      rec.level = Math.sqrt(sum / n);
    }
    if (requeue) {
      a.unprepare(rec.handle, h.hdr, a.hdrSize);
      koffi.encode(h.hdr, a.WAVEHDR, { lpData: h.data, dwBufferLength: BUF_SAMPLES * 2, dwBytesRecorded: 0, dwUser: 0, dwFlags: 0, dwLoops: 0, lpNext: null, reserved: 0 });
      a.prepare(rec.handle, h.hdr, a.hdrSize);
      a.add(rec.handle, h.hdr, a.hdrSize);
    }
  }
}

function start() {
  if (rec) cancel();
  const a = api();
  const out = [null];
  check(a.open(out, WAVE_MAPPER, a.fmt, 0, 0, 0), 'open');
  rec = { handle: out[0], hdrs: [], chunks: [], length: 0, level: 0, timer: null };
  try {
    for (let i = 0; i < N_BUFS; i++) {
      const data = koffi.alloc('int16', BUF_SAMPLES);
      const hdr = koffi.alloc(a.WAVEHDR, 1);
      koffi.encode(hdr, a.WAVEHDR, { lpData: data, dwBufferLength: BUF_SAMPLES * 2, dwBytesRecorded: 0, dwUser: 0, dwFlags: 0, dwLoops: 0, lpNext: null, reserved: 0 });
      rec.hdrs.push({ hdr, data });
      check(a.prepare(rec.handle, hdr, a.hdrSize), 'prepare');
      check(a.add(rec.handle, hdr, a.hdrSize), 'add buffer');
    }
    check(a.start(rec.handle), 'start');
  } catch (e) {
    cancel();
    throw e;
  }
  rec.timer = setInterval(() => rec && drain(true), POLL_MS);
}

/** Audio recorded so far, 16 kHz mono. Recording continues. */
function snapshot() {
  if (!rec) return new Float32Array(0);
  drain(true);
  return concat(rec.chunks, rec.length);
}

function concat(chunks, length) {
  const out = new Float32Array(length);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function close(keepAudio) {
  if (!rec) return new Float32Array(0);
  const a = api();
  clearInterval(rec.timer);
  a.stop(rec.handle);
  a.reset(rec.handle); // marks queued buffers done, including the partly filled one
  if (keepAudio) drain(false);
  for (const h of rec.hdrs) {
    a.unprepare(rec.handle, h.hdr, a.hdrSize);
    koffi.free(h.hdr);
    koffi.free(h.data);
  }
  a.close(rec.handle);
  const pcm = keepAudio ? concat(rec.chunks, rec.length) : new Float32Array(0);
  rec = null;
  return pcm;
}

/** Stops recording and returns all audio, 16 kHz mono. */
function stop() {
  return close(true);
}

function cancel() {
  close(false);
}

const isRecording = () => !!rec;

/** RMS level of the most recent ~100 ms buffer, 0..1. */
const level = () => (rec ? rec.level : 0);

module.exports = { start, stop, cancel, snapshot, isRecording, level };
