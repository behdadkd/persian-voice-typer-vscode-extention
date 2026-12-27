# Third-party notices

Persian Voice Typer is licensed under the [MIT License](LICENSE). It includes, or downloads on first use, the components below. The included components, transcribe.cpp and the Whisper models allow use, redistribution and commercial use; their conditions are attribution and keeping their license texts, which this file and the included license files do. TinyASR, an optional download, is under the GPL-3.0.

## Included in the extension package

| Component | Version | License | Copyright | Source |
| --- | --- | --- | --- | --- |
| koffi | 3.5.1 | MIT | © Niels Martignène | <https://koffi.dev> |
| node-addon-api (part of koffi) | — | MIT | © Node.js API collaborators | <https://github.com/nodejs/node-addon-api> |
| Vazirmatn font (`media/fonts/Vazirmatn.woff2`) | 33.003 | SIL Open Font License 1.1 | © 2015 The Vazirmatn Project Authors | <https://github.com/rastikerdar/vazirmatn> |

The full license texts are in the package: `node_modules/koffi/LICENSE.txt`, `node_modules/koffi/vendor/node-addon-api/LICENSE.md` and `media/fonts/OFL.txt`. The font is included unmodified.

## Downloaded on first use

These are not part of the extension package. The extension downloads them from their original locations, pinned to a fixed release or commit, and checks each file against a SHA-256 hash.

### Speech engine

| Component | Version | License | Copyright | Source |
| --- | --- | --- | --- | --- |
| transcribe.cpp (Windows, Vulkan/CPU build) | 0.6.0 | MIT | © The transcribe.cpp authors | <https://github.com/handy-computer/transcribe.cpp> |
| ggml (part of transcribe.cpp) | — | MIT | © The ggml authors | <https://github.com/ggml-org/ggml> |
| miniz (part of transcribe.cpp) | — | MIT | © Rich Geldreich, Tenacious Software, RAD Game Tools, Valve Software | <https://github.com/richgel999/miniz> |
| Silero VAD (part of transcribe.cpp) | — | MIT | © Silero Team | <https://github.com/snakers4/silero-vad> |

The release archive includes all four license texts in its `licenses/` folder, which the extension keeps next to the engine.

### TinyASR (only if you choose a TinyASR model)

| Component | License | Source |
| --- | --- | --- |
| TinyASR engine (`tinyasr-mt-relaxed.wasm`, unmodified) | GPL-3.0 | <https://github.com/dkaraush/tinyasr> |
| TinyASR models `fa` and `en-fa` (unmodified) | GPL-3.0 | <https://huggingface.co/TelegramMessenger/TinyASR> |
| Silero VAD | MIT, © Silero Team | <https://github.com/snakers4/silero-vad> |

### Speech models

| Model | License | Source |
| --- | --- | --- |
| givia/whisper-large-v3-turbo-persian (GGML) | CC BY 4.0 | <https://huggingface.co/givia/whisper-large-v3-turbo-persian> |
| givia/whisper-large-v3-turbo-persian-gguf (GGUF) | CC BY 4.0 | <https://huggingface.co/givia/whisper-large-v3-turbo-persian-gguf> |

**Attribution (CC BY 4.0).** The models are by **givia**, licensed under [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). They are a fine-tune of [OpenAI Whisper large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo) (MIT, © OpenAI). The extension uses them unmodified.

The models were trained on openly licensed Persian speech. As their authors ask, we credit:

- [FLEURS](https://huggingface.co/datasets/google/fleurs) — Google, CC BY 4.0
- [YODAS2](https://huggingface.co/datasets/espnet/yodas2) — ESPnet / Carnegie Mellon University, CC BY 3.0, and the creators of its videos
- The creators of 96 YouTube channels whose Creative Commons videos and subtitles were used; they are listed by name on the [model card](https://huggingface.co/givia/whisper-large-v3-turbo-persian#attribution)
- [Neyshekar](https://huggingface.co/datasets/shekar-ai/Neyshekar), [Common Voice 26.0 fa](https://huggingface.co/datasets/aliyzd95/common_voice_26_0_fa) and [ManaTTS](https://huggingface.co/datasets/MahtaFetrat/Mana-TTS) — CC0 1.0

## Development tools

Not included in the package: [@vscode/vsce](https://github.com/microsoft/vscode-vsce), [ESLint](https://eslint.org) and [@types/vscode](https://github.com/DefinitelyTyped/DefinitelyTyped), all MIT.
