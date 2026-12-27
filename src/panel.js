const vscode = require('vscode');
const crypto = require('crypto');

/**
 * Sidebar webview. It only renders state pushed from the extension and sends user actions back;
 * all logic stays in extension.js.
 */
class PanelProvider {
  static viewId = 'voicetyper.panel';

  constructor(extensionUri, { getState, onAction }) {
    this.extensionUri = extensionUri;
    this.getState = getState;
    this.onAction = onAction;
    this.view = undefined;
    this.focused = false;
  }

  resolveWebviewView(view) {
    this.view = view;
    const media = vscode.Uri.joinPath(this.extensionUri, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = this._html(view.webview, media);
    view.webview.onDidReceiveMessage((msg) => {
      if (msg.type === 'ready') this.refresh();
      else if (msg.type === 'focus') this.focused = !!msg.value;
      else this.onAction(msg);
    });
    view.onDidChangeVisibility(() => view.visible && this.refresh());
    view.onDidDispose(() => {
      this.view = undefined;
      this.focused = false;
    });
  }

  /** True while keyboard focus is inside the panel (e.g. right after clicking a button). */
  hasFocus() {
    return !!this.view?.visible && this.focused;
  }

  refresh() {
    if (this.view?.visible) this.view.webview.postMessage({ type: 'state', state: this.getState() });
  }

  // Sent on their own so frequent updates don't re-render the whole panel.
  postLive(text) {
    if (this.view?.visible) this.view.webview.postMessage({ type: 'live', text });
  }

  postLevel(level) {
    if (this.view?.visible) this.view.webview.postMessage({ type: 'level', level });
  }

  _html(webview, media) {
    const nonce = crypto.randomBytes(16).toString('base64');
    const uri = (f) => webview.asWebviewUri(vscode.Uri.joinPath(media, f));
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource}`,
      `font-src ${webview.cspSource}`,
      `style-src ${webview.cspSource} 'nonce-${nonce}'`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style nonce="${nonce}">
  @font-face {
    font-family: 'Vazirmatn';
    src: url('${uri('fonts/Vazirmatn.woff2')}') format('woff2');
    font-weight: 100 900;
    font-display: swap;
  }
</style>
<link rel="stylesheet" href="${uri('panel.css')}">
</head>
<body>
<header class="head">
  <img class="logo" src="${uri('logo.svg')}" alt="">
  <h1 class="title">Persian Voice Typer</h1>
  <button class="switch" id="power" role="switch" aria-checked="true" aria-label="Persian Voice Typer on">
    <span class="track"><span class="thumb"></span></span>
    <span class="switch-text" id="powerText">On</span>
  </button>
</header>

<section class="stage" id="stage" data-state="idle" aria-live="polite">
  <div class="stage-status">
    <span class="dot" aria-hidden="true"></span>
    <span class="status-text" id="statusText">Loading…</span>
    <span class="status-device" id="statusDevice"></span>
  </div>

  <div class="transcript" id="transcript" dir="auto" lang="fa"></div>

  <div class="meter" id="meter" aria-hidden="true"></div>

  <button class="record" id="record">
    <span class="record-icon" aria-hidden="true"></span>
    <span id="recordText">Start dictation</span>
  </button>
  <p class="hint" id="hint"></p>
</section>

<section class="block" id="recentBlock">
  <div class="block-head">
    <h2>Recent</h2>
    <button class="text-button" id="clearHistory">Clear</button>
  </div>
  <ol class="recent" id="recent"></ol>
</section>

<details class="block fold" id="modelFold">
  <summary><h2>Model</h2><span class="summary-value" id="modelSummary"></span></summary>
  <div class="models" id="models" role="radiogroup" aria-label="Speech model"></div>
  <p class="foot" id="engineFoot"></p>
</details>

<details class="block fold" id="settingsFold">
  <summary><h2>Settings</h2></summary>
  <div class="settings">
    <label class="row" id="deviceRow">
      <span class="row-label">Processor</span>
      <select id="device"></select>
    </label>
    <label class="row" id="threadsRow">
      <span class="row-label">CPU threads</span>
      <select id="cpuThreads"></select>
    </label>
    <label class="row">
      <span class="row-label">Hotkey</span>
      <select id="hotkey"></select>
    </label>
    <label class="row">
      <span class="row-label">Language</span>
      <select id="language">
        <option value="fa">Persian</option>
        <option value="en">English</option>
        <option value="">Detect automatically</option>
      </select>
    </label>
    <label class="row toggle-row">
      <span>
        <span class="row-label">Type while I speak</span>
        <span class="row-help">Words appear as you talk. Needs a GPU.</span>
      </span>
      <input type="checkbox" id="streaming" class="toggle">
    </label>
  </div>
</details>

<script nonce="${nonce}" src="${uri('panel.js')}"></script>
</body>
</html>`;
  }
}

module.exports = { PanelProvider };
