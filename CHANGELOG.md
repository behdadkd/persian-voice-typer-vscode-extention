# Changelog

All notable changes to Persian Voice Typer are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [1.0.2] - 2026-12-26

- The graphics card is no longer touched when the selected model runs on the processor. Whisper models now run in their own process, which ends when the model is unloaded.
- VS Code extensions no longer freeze for a few seconds while the list of processors is read.
- Changing the model or turning the extension off while a model is loading no longer leaves that model in memory.
- If the speech engine stops unexpectedly, the next dictation loads it again.
- Removed the start/stop buttons above the panel; the On/Off switch in the panel does the same.

## [1.0.1] - 2026-12-26

- Two small experimental models, TinyASR Persian (36 MB) and TinyASR Persian + English (30 MB). They run on the CPU, so no graphics card is needed.

## [1.0.0] - 2026-12-20

First release.

- Hold Right Ctrl and speak; the text is typed where your cursor is: the editor, Copilot Chat, the terminal or a search box.
- Optional typing while you speak.
- Runs locally with transcribe.cpp on NVIDIA, AMD and Intel GPUs, or on the CPU. Nothing is sent to a server.
- Six Persian Whisper models to choose from, 536 MB to 1.6 GB. Downloads resume after an interruption and are checked against a SHA-256 hash.
- Works with several VS Code windows open: the model is loaded once and shared.
- Sidebar panel with status, live text, recent dictations, models and settings.
