# Security

## Reporting a problem

Please report security problems privately through [GitHub security advisories](https://github.com/behdadkd/persian-voice-typer-vscode-extention/security/advisories/new), not as a public issue. You'll get a reply within a week.

## What the extension does that matters for security

- **Microphone:** recorded only while you hold the hotkey or after you press Start dictation. Audio stays in memory and is never written to disk or sent anywhere.
- **Network:** used only to download the speech engine from GitHub (`github.com/handy-computer/transcribe.cpp` releases) and the model you choose from Hugging Face (`huggingface.co/givia`). If you choose a TinyASR model, its engine comes from `raw.githubusercontent.com/dkaraush/tinyasr` and its files from `huggingface.co/TelegramMessenger`. All URLs are pinned to a fixed release or commit, and every file is checked against a SHA-256 hash in `src/models.js` before it's used. A file that doesn't match is deleted.
- **Native code:** the extension loads `transcribe.dll` (the speech engine) and calls Windows APIs (`user32`, `kernel32`, `winmm`) through [koffi](https://koffi.dev).
- **Keyboard and clipboard:** to type, it puts the text on the clipboard, sends Ctrl+V and puts your previous clipboard text back. It reads key state only to detect the hotkey; it doesn't record what you type.
- **Between VS Code windows:** windows talk over a local named pipe (`\\.\pipe\persian-voice-typer-…`), which is only reachable from your own user account on this computer.
