# Changelog

All notable changes to Persian Voice Typer are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-20

First release.

- Hold Right Ctrl and speak; the text is typed where your cursor is: the editor, Copilot Chat, the terminal or a search box.
- Optional typing while you speak.
- Runs locally with transcribe.cpp on NVIDIA, AMD and Intel GPUs, or on the CPU. Nothing is sent to a server.
- Six Persian Whisper models to choose from, 536 MB to 1.6 GB. Downloads resume after an interruption and are checked against a SHA-256 hash.
- Works with several VS Code windows open: the model is loaded once and shared.
- Sidebar panel with status, live text, recent dictations, models and settings.
