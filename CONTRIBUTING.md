# Contributing

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Set up

You need Windows 10 or 11 (64-bit), [Node.js](https://nodejs.org) 22 or later, and VS Code.

```
git clone https://github.com/behdadkd/persian-voice-typer-vscode-extention.git
cd persian-voice-typer-vscode-extention
npm install
```

Open the folder in VS Code and press **F5**. A second VS Code window opens with your version of the extension loaded.

## Before you open a pull request

- Run `npm run lint`.
- Test the part you changed by dictating with it: in the editor and in a text box like Copilot Chat. If you touched the engine, try both a GPU and the CPU.
- Add a line to `CHANGELOG.md` under an **Unreleased** heading if users will notice the change.

[DEVELOPMENT.md](DEVELOPMENT.md) explains how the code is organised and why some parts work the way they do.

## Licensing

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE), like the rest of the project.
