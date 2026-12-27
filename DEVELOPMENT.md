# Developer notes

How Persian Voice Typer is built and why. The user guide is [README.md](README.md); how to set up and send changes is [CONTRIBUTING.md](CONTRIBUTING.md).

## Source files

| File | |
| --- | --- |
| `src/extension.js` | Commands, status bar, model picker, and the state shown in the panel. |
| `src/panel.js` | Sidebar webview provider. `media/panel.js` and `media/panel.css` render it; dictated text is set in Vazirmatn (`media/fonts`, SIL Open Font License). |
| `src/models.js` | Model list and engine release, with pinned URLs, sizes and SHA-256. |
| `src/download.js` | Resumable download (`.part` file + HTTP Range), retries, checksum check. |
| `src/storage.js` | Download locations, progress notifications, extracting the engine. |
| `src/engine.js` | Calls `transcribe.dll` through [koffi](https://koffi.dev) (FFI). Only loaded inside `src/engineProcess.js`. |
| `src/engineClient.js` | Starts `src/engineProcess.js`, a child process that exists only while a Whisper model is loaded, because the GPU driver can't be fully released from a running process. With the CPU selected, the GPU backend isn't loaded at all. |
| `src/tinyasr.js` | TinyASR models: same interface as `engine.js`, but runs `tinyasr-mt-relaxed.wasm` in a Node worker (`src/tinyasrWorker.js`), with one more worker per extra CPU thread (`src/tinyasrHelper.js`). A job that gets no answer times out and closes the engine. |
| `src/hotkey.js` | Single-key hotkey. VS Code keybindings can't bind a modifier alone, so it polls `GetAsyncKeyState` every 20 ms. |
| `src/keyboard.js` | Sends Ctrl+V (with left Ctrl, so a Right Ctrl hotkey ignores it) and Backspace, and checks whether a window of this VS Code instance is in front: the foreground window's process must be an ancestor of the extension host (read once with a Toolhelp snapshot). `vscode.window.state.focused` is not used for this: it often reads false while the window is in front, which used to drop dictations. |
| `src/link.js` | Picks one host window among all open windows (named pipe, first to listen wins) and carries state and actions between them. |
| `src/ffi.js` | Shared koffi instance and its config. |
| `src/recorder.js` | Records the default microphone at 16 kHz mono with the Windows `waveIn` API, in 100 ms buffers, so audio can be read while recording. No ffmpeg needed. |

Notes:

- Recordings whose peak level is below 0.01 are skipped, because Whisper invents text for silence.
- koffi's default async stack (128 KB) is too small for `transcribe_open` and crashes the process. `ffi.js` raises it to 16 MB; koffi only accepts this before the first library is loaded, so all modules get koffi from `ffi.js`.
- `engine.js` checks the struct sizes against `transcribe_abi_struct_size()`. If you change the engine version in `models.js`, check the structs in `transcribe.h`.
- Whisper.cpp itself can't load these GGUF files (`bad magic`); transcribe.cpp loads both GGUF and the GGML `.bin`.

## Lint and package

```
npm run lint
npm run package
```

This builds `persian-voice-typer-win32-x64-<version>.vsix` (~800 KB; models are not included).

## Release

Every push and pull request is linted and packaged by `.github/workflows/ci.yml`. Releases are published by `.github/workflows/publish.yml` with Marketplace Trusted Publishing, so no token is stored anywhere.

1. Bump `version` in `package.json` and add an entry to `CHANGELOG.md`.
2. Commit and push.
3. Tag and push the tag:
   ```
   git tag v1.0.1
   git push origin v1.0.1
   ```

The workflow checks the tag matches `package.json`, builds on Windows (the package bundles koffi's win32-x64 binary), checks the package loads, publishes, and attaches the `.vsix` to a GitHub release.

To build without publishing, run the workflow by hand from the Actions tab with **dry run** checked; the `.vsix` is kept as a build artifact.

One-time setup: on https://marketplace.visualstudio.com/manage, open publisher `behdadkd` → **Trusted Publishing** → **Create**, with repository owner `behdadkd`, repository `persian-voice-typer-vscode-extention`, workflow `publish.yml`, environment empty.

## Typing while you speak: implementation

With **Type while I speak** on (`voicetyper.streaming`), the recording so far is transcribed again about every 0.5 s and the new words are typed into the focused box. A word is typed once two passes agree on it, so words appear about 0.5–1 s after you say them. The recorder (`src/recorder.js`) uses the Windows `waveIn` API so audio can be read while recording.

While the hotkey is held only text is added: any key sent then arrives as Ctrl+key, and Ctrl+Backspace would delete whole words. After release, the final pass is compared with what was typed and only the changed tail is fixed with Backspace and one paste. If the final pass is empty (silence), the live text is removed.

Measured with GGML F16 on the RTX 4060: a new partial pass every 0.5 s, each taking 0.19–0.33 s for 0.5–10 s of audio. On a CPU each pass takes seconds, so typing lags well behind.

Background: transcribe.cpp's streaming API (`transcribe_stream_*`) is not available for Whisper models (`supports_streaming = false`), which is why the recording is re-transcribed instead.


## Several windows: implementation

Only one window does the work. The first window to start becomes the host: it loads the model (once, so GPU memory is used once), records, listens to the hotkey and types. The other windows connect to it over a named pipe (`src/link.js`) and mirror its state, so every window's panel shows the same status, live text and recent dictations, and their buttons and commands are sent to the host.

Holding the hotkey types into whichever VS Code window is in front, because the text is pasted into the focused control. If the host window closes, another window takes over; it loads the model the next time you dictate. Separate VS Code installs or `--user-data-dir` profiles each have their own host.


## Measured speed

Measured with Q4_K_M on a 7.6-second clip (i7-13650HX, 14 cores / 20 threads; RTX 4060 Laptop):

| Processor | Time to transcribe |
| --- | --- |
| RTX 4060 (GPU) | 0.3 s |
| Intel integrated GPU | 12.6 s |
| CPU, 1 thread | 26 s |
| CPU, 4 threads | 10.6 s |
| CPU, auto threads | 9.0 s |
| CPU, 14 or 20 threads | 8.1 s |

