<p align="center">
  <img src="media/icon.png" width="96" alt="">
</p>

<h1 align="center">Persian Voice Typer</h1>

<p align="center">
  Type Persian (Farsi) by speaking, anywhere in VS Code. Runs on your own computer.
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=behdadkd.persian-voice-typer"><img src="https://img.shields.io/visual-studio-marketplace/v/behdadkd.persian-voice-typer?label=Marketplace" alt="Marketplace version"></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=behdadkd.persian-voice-typer"><img src="https://img.shields.io/visual-studio-marketplace/i/behdadkd.persian-voice-typer" alt="Installs"></a>
  <a href="https://github.com/behdadkd/persian-voice-typer-vscode-extention/actions/workflows/ci.yml"><img src="https://github.com/behdadkd/persian-voice-typer-vscode-extention/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/behdadkd/persian-voice-typer-vscode-extention/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT License"></a>
</p>

Hold **Right Ctrl**, speak, and let go. The text is typed where your cursor is: in the editor, in Copilot Chat, in the terminal or in a search box. Speech recognition runs on your graphics card or processor, and nothing you say leaves your computer.

<p align="center">
  <img src="images/panel.png" width="446" alt="The Persian Voice Typer panel while dictating a Persian sentence">
</p>

## Requirements

- Windows 10 or 11, 64-bit
- VS Code 1.90 or later
- A microphone
- About 1 GB of free disk space for the default model
- Recommended: a graphics card (NVIDIA, AMD or Intel). It also works on the processor, but more slowly.

## Getting started

1. Install **Persian Voice Typer** from the Marketplace.
2. Click the **Persian Voice Typer** icon in the Activity Bar on the left.
3. Click where you want to type.
4. Hold **Right Ctrl** for a moment. The first time, you're asked to download the speech model (536 MB by default). It's downloaded once and shared by all your VS Code windows and projects.
5. When the panel says **Ready**, hold **Right Ctrl**, speak, and release.

Right Ctrl keeps working for your normal shortcuts: a quick tap, or Right Ctrl together with another key (like Right Ctrl+C), doesn't start dictation.

## Features

- **Types anywhere in VS Code.** The editor, Copilot Chat, the terminal and search boxes. Your clipboard is put back afterwards.
- **Type while I speak.** Turn it on in Settings to see words appear as you talk. Needs a graphics card.
- **Runs locally.** On NVIDIA, AMD and Intel graphics cards, or on the processor. No account, no internet needed after the first download.
- **Several windows.** The model is loaded once, however many VS Code windows are open. Text goes to the window you're working in.
- **Recent dictations.** Click one in the panel to type it again; right-click to copy it.
- **On/off switch.** Turn it off to unload the model and free memory.

## Commands

Open the Command Palette (`Ctrl+Shift+P`) and type **Persian Voice Typer**.

| Command | Shortcut |
| --- | --- |
| Start/Stop Dictation | Hold **Right Ctrl**, or `Ctrl+Alt+V` |
| Open Panel | |
| Select Model | |
| Delete Downloaded Model | |
| Activate / Deactivate | |

`Ctrl+Alt+V` can be changed in **Keyboard Shortcuts**; the hold key is changed in Settings.

## Settings

Open **Settings** in the panel, or search for "Persian Voice Typer" in VS Code settings.

| Setting | What it does | Default |
| --- | --- | --- |
| Processor | Graphics card, integrated graphics or processor. **Auto** picks the best graphics card. | Auto |
| CPU threads | How many processor cores to use when running on the processor. | Automatic |
| Hotkey | The key to hold: Right Ctrl, Right Alt, Right Shift, Menu, Scroll Lock, Pause or Insert. | Right Ctrl |
| Language | Persian, English, or detect automatically. | Persian |
| Type while I speak | Type words as you talk instead of after you stop. | Off |
| Model | Which model to use. See below. | Q4_K_M |

## Models

The Whisper models are all the same Persian model, stored at different sizes. Smaller ones download faster and use less memory; accuracy is almost the same.

| Model | Size | Word error rate |
| --- | --- | --- |
| Q4_K_M (default) | 536 MB | 12.7% |
| Q5_K_M | 620 MB | 12.5% |
| Q6_K | 693 MB | 12.6% |
| Q8_0 | 886 MB | 12.5% |
| F16 | 1.6 GB | 12.5% |
| GGML F16 | 1.6 GB | – |
| TinyASR Persian (experimental) | 36 MB | – |
| TinyASR Persian + English (experimental) | 30 MB | – |

The TinyASR models are a different, much smaller model that always runs on the processor, so the **Processor** setting doesn't apply. **CPU threads** does; Automatic uses 4. TinyASR Persian always writes Persian; the Persian + English model follows the **Language** setting.

Word error rates are from the [model card](https://huggingface.co/givia/whisper-large-v3-turbo-persian-gguf). Downloads can be paused and resume where they stopped. Choose or delete a model in the panel under **Model**.

## Speed

On an RTX 4060 laptop GPU, 8 seconds of speech is typed in about 0.3 seconds. On the processor alone it takes about as long as the speech itself (8 seconds on a 14-core Intel i7), so a graphics card is recommended, especially for **Type while I speak**.

## Troubleshooting

**Nothing is typed.** Check the status line in the panel. "No speech heard" means the microphone didn't pick up sound. In Windows Settings, open *Privacy & security → Microphone*, turn on *Let desktop apps access your microphone*, and check that the right microphone is the default input.

**Words are wrong.** Speak a little slower and closer to the microphone, or try a larger model under **Model**. Rare names and technical terms are the most common mistakes.

**It's slow.** Under **Settings → Processor**, choose your graphics card instead of the processor.

**A few words appear after I stop speaking.** Whisper sometimes writes a word for silence or background noise. Release the key soon after you finish speaking.

## Privacy

Your voice is processed on your computer and never sent anywhere. The extension connects to the internet only to download the speech engine (from GitHub) and the model you choose (from Hugging Face). Each download is checked against a fixed SHA-256 hash before it's used. See [SECURITY.md](SECURITY.md) for details.

## Known limitations

- Windows only.
- Typing happens inside VS Code windows only, not in other programs.
- Trained on Iranian Persian; Dari and Tajik haven't been tested.
- Numbers are sometimes written as digits and sometimes as words.

## Credits

Persian Voice Typer is built on the work of others:

- **Speech model:** [whisper-large-v3-turbo-persian](https://huggingface.co/givia/whisper-large-v3-turbo-persian) by givia, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). A fine-tune of [OpenAI Whisper large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo) (MIT), trained on [FLEURS](https://huggingface.co/datasets/google/fleurs), [YODAS2](https://huggingface.co/datasets/espnet/yodas2), Creative Commons YouTube videos and other openly licensed Persian speech.
- **Speech engine:** [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) (MIT), built on [ggml](https://github.com/ggml-org/ggml) (MIT).
- **Small models and their engine:** [TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) ([source](https://github.com/dkaraush/tinyasr), GPL-3.0), with [Silero VAD](https://github.com/snakers4/silero-vad) (MIT).
- **Native calls from Node.js:** [koffi](https://koffi.dev) (MIT).
- **Persian font in the panel:** [Vazirmatn](https://github.com/rastikerdar/vazirmatn) (SIL Open Font License 1.1).

The model and engine are downloaded from their original locations, not redistributed. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for every component, its license and the full attribution.

## Contributing

Bug reports and ideas are welcome as [issues](https://github.com/behdadkd/persian-voice-typer-vscode-extention/issues). To work on the code, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 behdadkd
