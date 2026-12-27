const BASE = 'givia/whisper-large-v3-turbo-persian';
const BASE_REV = 'e817c3218df7ef652590f3e53b9035ab8f2c5fb2';
const GGUF = 'givia/whisper-large-v3-turbo-persian-gguf';
const GGUF_REV = '2016bfae1540e1bcd3bc97aab53bbf02a91b1760';

const TINY = 'TelegramMessenger/TinyASR';
const TINY_REV = '7a22af6ecb5b28aab96afb92be6b528b079a4d7d';
const TINY_CODE_REV = '39021c5372df3d311c9968583c60331e03ab097b';

const hf = (repo, rev, file) => `https://huggingface.co/${repo}/resolve/${rev}/${file}`;

function gguf(id, quant, size, sha256, wer, detail) {
  const file = `whisper-large-v3-turbo-persian-${quant}.gguf`;
  return { id, label: quant, file, url: hf(GGUF, GGUF_REV, file), size, sha256, wer, detail };
}

// Mean WER is from the GGUF model card (lower is better).
const MODELS = [
  gguf('q4_k_m', 'Q4_K_M', 536069888, '43f7fe2f3b3eb9b1f24274f6c9d720ec54f708143650c1871d547f1b09ddbbb6', 12.7,
    'Smallest. Recommended default.'),
  gguf('q5_k_m', 'Q5_K_M', 619628288, 'ee3222d07dd626801f58e66351ce1b74138ddac17565bd80b424cf03e31dd3a0', 12.5, ''),
  gguf('q6_k', 'Q6_K', 692537088, '33bd574096ed2ee73868ea32c1a423cd4c159340e9bb9d3c07e5f4525dd23520', 12.6, ''),
  gguf('q8_0', 'Q8_0', 886381920, '2a326a10f6148f6b8a66412eb05bfda3f80d3ac3172c6f8289df8751dd8ba48f', 12.5, ''),
  gguf('f16', 'F16', 1636749120, '6048b03fe2d89de110c08d89ddb979136e50ae02b359f6499c6b948c1fe29e67', 12.5,
    'Full precision.'),
  {
    id: 'ggml',
    label: 'GGML F16',
    file: 'ggml-persian-v3-turbo.bin',
    url: hf(BASE, BASE_REV, 'ggml-persian-v3-turbo.bin'),
    size: 1624555275,
    sha256: 'bca7276dbf3be1a99dd4d40e4fa91b0d2de1ebca54abdb61084d103c19dd7c83',
    wer: null,
    detail: 'whisper.cpp format of the same model.',
  },
  {
    id: 'tiny_fa',
    label: 'TinyASR Persian',
    file: 'tinyasr-fa.tzf.gz',
    url: hf(TINY, TINY_REV, 'models/fa.tzf.gz'),
    size: 35815690,
    sha256: '88dce8f9af55e337f325834222808017fe5764a35e5a8ac52375b4779808e71f',
    wer: null,
    engine: 'tinyasr',
    languages: ['fa'],
    note: 'runs on the CPU',
    detail: 'Very small, no GPU needed. Persian only. Experimental.',
  },
  {
    id: 'tiny_en_fa',
    label: 'TinyASR Persian + English',
    file: 'tinyasr-en-fa.tzf.gz',
    url: hf(TINY, TINY_REV, 'models/en-fa.tzf.gz'),
    size: 30111631,
    sha256: '026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411',
    wer: null,
    engine: 'tinyasr',
    languages: ['fa', 'en'],
    note: 'runs on the CPU',
    detail: 'Very small, no GPU needed. Uses the Language setting. Experimental.',
  },
];

// transcribe.cpp native library. The Vulkan build runs on NVIDIA, AMD and Intel GPUs and falls back to CPU.
const RUNTIME = {
  version: '0.6.0',
  url: 'https://github.com/handy-computer/transcribe.cpp/releases/download/v0.6.0/transcribe-native-0.6.0-windows-x86_64-cpu-vulkan.tar.gz',
  size: 18044508,
  sha256: 'd30604227513b5b6545544940806379b5d4e2349efd47265d4db6611cdab453f',
  dir: 'transcribe-native-windows-x86_64-cpu-vulkan',
};

// TinyASR's multi-threaded WebAssembly build and the voice detector it needs. Licensed GPL-3.0 (Silero VAD: MIT), so they are
// downloaded from their original locations and never bundled.
const TINY_RUNTIME = {
  version: `tinyasr-${TINY_CODE_REV.slice(0, 7)}`,
  size: 935138 + 1936861,
  wasm: {
    file: 'tinyasr-mt-relaxed.wasm',
    url: `https://raw.githubusercontent.com/dkaraush/tinyasr/${TINY_CODE_REV}/web/tinyasr-mt-relaxed.wasm`,
    size: 935138,
    sha256: 'a129bb4e1eb5beabd3bdf544fc0491c7d3231d2f01aad5d1273eeb960dc4923f',
  },
  vad: {
    file: 'silero_vad.onnx.gz',
    url: hf(TINY, TINY_REV, 'models/silero_vad.onnx.gz'),
    size: 1936861,
    sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
  },
};

const getModel = (id) => MODELS.find((m) => m.id === id);

module.exports = { MODELS, RUNTIME, TINY_RUNTIME, getModel };
