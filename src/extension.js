const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { MODELS, getModel } = require('./models');
const { Storage, fmtMB } = require('./storage');
const os = require('os');
const { EngineClient, probeDevices } = require('./engineClient');
const { TinyEngine } = require('./tinyasr');
const { PanelProvider } = require('./panel');
const recorder = require('./recorder');
const hotkey = require('./hotkey');
const keyboard = require('./keyboard');
const { Link } = require('./link');

const HISTORY_KEY = 'voicetyper.history';
const HISTORY_MAX = 20;
const DEVICES_KEY = 'voicetyper.devices';
// Peak level of a silent mic on the dev machine was ~0.003; speech is typically above 0.05.
const SILENCE_PEAK = 0.01;
// Hold mode: shorter presses are treated as a normal key tap and discarded.
const HOLD_DELAY_MS = 250;
// Streaming: start a new partial pass this often, once at least this much new audio has arrived.
const STREAM_INTERVAL_MS = 500;
const STREAM_MIN_NEW_S = 0.3;

let context;
let storage;
let panel;
let statusItem;
let engine;
let engineModelId;
let loading;
let hotkeyId = 'none'; // read 50 times a second, so kept out of the settings API
// idle | loading | recording | transcribing | error
let phase = 'idle';
let lastError = '';

// Multiple windows: one host window does all the work (model, mic, hotkey, typing); the others
// mirror its state and forward their panel actions and commands. See link.js.
let link;
let isHost = false;
let hostState = null; // client: the latest state received from the host
let hotkeyWatch = null;

const config = () => vscode.workspace.getConfiguration('voicetyper');

function activate(ctx) {
  context = ctx;
  storage = new Storage(ctx);

  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusItem.command = 'voicetyper.toggle';
  statusItem.show();

  panel = new PanelProvider(ctx.extensionUri, { getState: panelState, onAction: (msg) => run(() => panelAction(msg)) });

  ctx.subscriptions.push(
    statusItem,
    vscode.window.registerWebviewViewProvider(PanelProvider.viewId, panel),
    vscode.commands.registerCommand('voicetyper.toggle', () => run(() => command('toggle'))),
    vscode.commands.registerCommand('voicetyper.selectModel', () => run(selectModel)),
    vscode.commands.registerCommand('voicetyper.manageModels', () => run(manageModels)),
    vscode.commands.registerCommand('voicetyper.openPanel', () =>
      vscode.commands.executeCommand(`${PanelProvider.viewId}.focus`)),
    vscode.commands.registerCommand('voicetyper.activate', () => run(() => setEnabled(true))),
    vscode.commands.registerCommand('voicetyper.deactivate', () => run(() => setEnabled(false))),
    storage.onChange(refresh),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (isHost && ['model', 'device', 'cpuThreads'].some((k) => e.affectsConfiguration(`voicetyper.${k}`))) unloadEngine();
      if (e.affectsConfiguration('voicetyper.enabled')) applyEnabled();
      if (e.affectsConfiguration('voicetyper')) {
        updateHotkey();
        refresh();
      }
    }),
    { dispose: () => { stopStreaming(); if (phase === 'recording') recorder.cancel(); unloadEngine(); } },
  );
  vscode.commands.executeCommand('setContext', 'voicetyper.enabled', isEnabled());
  startLink();
  refresh();
}

// ---------- Multiple windows ----------

function startLink() {
  // Windows that share models (same VS Code install and user data dir) share one host.
  link = new Link(`${process.execPath}|${context.globalStorageUri.fsPath}`.toLowerCase());
  context.subscriptions.push({ dispose: () => link.dispose() });

  link.on('host', becomeHost);
  link.on('message', onHostMessage);
  link.on('lost', () => {
    // The host window closed; until a new host is elected, show the last known state as idle.
    hostState = hostState && { ...hostState, phase: 'idle', engine: null, livePreview: '' };
    refresh();
  });
  link.on('clientMessage', (id, msg) => run(() => onClientMessage(id, msg)));
  link.on('clientJoined', (id) => link.sendTo(id, { t: 'state', state: getState() }));
  link.on('clientGone', () => refresh());
  link.start();
}

function becomeHost() {
  isHost = true;
  hostState = null;
  keyboard.warmUp();
  updateHotkey();
  hotkeyWatch = hotkey.watch(() => hotkeyId, hotkeyHandler());
  context.subscriptions.push(hotkeyWatch);
  applyEnabled();
  refresh();
}

// Host -> client messages.
async function onHostMessage(msg) {
  switch (msg.t) {
    case 'state':
      hostState = msg.state;
      updateStatusBar();
      panel?.refresh();
      return;
    case 'live':
      if (hostState) hostState.livePreview = msg.text;
      updateStatusBar();
      panel?.postLive(msg.text);
      return;
    case 'level':
      panel?.postLevel(msg.level);
      return;
    case 'ask': {
      // Only the window the user is in shows the question; the others answer "no answer".
      let pick = null;
      if (vscode.window.state.focused) {
        pick = (await vscode.window.showInformationMessage(msg.text, ...msg.buttons)) ?? null;
        if (pick === 'Choose another model') await vscode.commands.executeCommand('voicetyper.openPanel');
      }
      link.send({ t: 'reply', id: msg.id, value: pick });
      return;
    }
    case 'notify':
      if (msg.kind === 'error') vscode.window.showErrorMessage(`Persian Voice Typer: ${msg.text}`);
      else if (msg.kind === 'focusedError') {
        // Sent to every window; only the one the user is in shows the popup.
        if (vscode.window.state.focused) vscode.window.showErrorMessage(`Persian Voice Typer: ${msg.text}`);
      } else vscode.window.setStatusBarMessage(msg.text, 4000);
  }
}

// Client -> host messages: a panel action or command from another window.
async function onClientMessage(id, msg) {
  if (msg.t !== 'action') return;
  try {
    await handleAction(msg.action);
  } catch (e) {
    // Show the error in the window that asked, and in every panel via the state.
    if (!e.cancelled) {
      link.sendTo(id, { t: 'notify', kind: 'error', text: e.message || String(e) });
      lastError = e.message || String(e);
      setPhase('error');
    }
  }
}

// Panel actions and commands go to the host. In a client window they are forwarded.
async function command(type, extra = {}) {
  return panelAction({ type, ...extra }, { fromCommand: true });
}

async function panelAction(msg, { fromCommand = false } = {}) {
  // Settings are user settings shared by every window, so any window can write them directly.
  if (msg.type === 'setting' || msg.type === 'setEnabled' || msg.type === 'selectModel') {
    return handleAction(msg);
  }
  // Copy and the delete confirmation run in this window; the delete itself goes to the host.
  if (msg.type === 'copyHistory') return handleAction(msg);
  if (msg.type === 'deleteModel' && !msg.confirmed) return handleAction({ ...msg, type: 'confirmDelete' });

  // Clicking the panel moves keyboard focus into it; give it back to the editor before typing.
  const refocus = !fromCommand && (msg.type === 'toggle' || msg.type === 'insertHistory');
  if (refocus && panel?.hasFocus()) await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
  if (isHost) return handleAction(msg);
  if (link?.role !== 'client') throw new Error('Still connecting to the other VS Code windows. Try again in a moment.');
  link.send({ t: 'action', action: msg });
}

function panelState() {
  if (isHost || !hostState) {
    const s = getState();
    if (!isHost) {
      // Not connected yet: show settings and models from disk, but no engine.
      s.phase = 'idle';
      s.engine = null;
    }
    return s;
  }
  // Settings are read locally so a change shows instantly, before the host echoes it.
  return { ...hostState, enabled: isEnabled(), settings: localSettings() };
}

// A status-bar message in every window, so the one the user is typing in shows it.
function notifyAll(text) {
  vscode.window.setStatusBarMessage(text, 4000);
  link?.broadcast({ t: 'notify', kind: 'info', text });
}

function broadcastState() {
  if (isHost && link) link.broadcast({ t: 'state', state: getState() });
}

function updateHotkey() {
  hotkeyId = isEnabled() ? config().get('hotkey') : 'none';
}

const isEnabled = () => config().get('enabled') !== false;

// Saved as a user setting, so every window and future sessions follow it.
async function setEnabled(on) {
  await config().update('enabled', on, vscode.ConfigurationTarget.Global);
}

// When inactive: no hotkey, no dictation, and the model is unloaded to free GPU/CPU memory.
function applyEnabled() {
  const on = isEnabled();
  vscode.commands.executeCommand('setContext', 'voicetyper.enabled', on);
  if (!isHost) return;
  if (!on) {
    stopStreaming();
    if (phase === 'recording') recorder.cancel();
    if (phase !== 'idle') setPhase('idle');
    unloadEngine();
  }
}

async function run(fn) {
  try {
    await fn();
  } catch (e) {
    if (e.cancelled) {
      vscode.window.showInformationMessage(`Persian Voice Typer: ${e.message}`);
    } else if (isHost) {
      lastError = e.message || String(e);
      setPhase('error');
      // The panel of every window shows the error; the popup goes to the window that is in front.
      if (keyboard.vscodeIsForeground() && vscode.window.state.focused) {
        vscode.window.showErrorMessage(`Persian Voice Typer: ${lastError}`);
      } else {
        link?.broadcast({ t: 'notify', kind: 'focusedError', text: lastError });
        if (!link?.clients.size) vscode.window.showErrorMessage(`Persian Voice Typer: ${lastError}`);
      }
    } else {
      vscode.window.showErrorMessage(`Persian Voice Typer: ${e.message || e}`);
    }
  }
}

function setPhase(p) {
  phase = p;
  if (p !== 'error') lastError = '';
  refresh();
}

function currentModel() {
  return getModel(config().get('model')) || MODELS[0];
}

function refresh() {
  updateStatusBar();
  panel?.refresh();
  broadcastState();
}

function updateStatusBar() {
  if (!statusItem) return;
  // In a client window, show the host's phase and live text.
  const s = isHost || !hostState ? { phase, livePreview, engineLabel: engine ? engineDeviceLabel() : '' }
    : { phase: hostState.phase, livePreview: hostState.livePreview || '', engineLabel: hostState.engine?.device || '' };
  const model = currentModel();
  statusItem.backgroundColor = undefined;
  if (!isEnabled()) {
    statusItem.text = '$(mute) Voice Typer: off';
    statusItem.tooltip = 'Persian Voice Typer is inactive. Click to activate.';
    statusItem.command = 'voicetyper.activate';
    return;
  }
  statusItem.command = 'voicetyper.toggle';
  if (s.phase === 'recording') {
    const short = s.livePreview.length > 60 ? '…' + s.livePreview.slice(-60) : s.livePreview;
    statusItem.text = `$(record) ${short || 'Listening…'}`;
    statusItem.tooltip = 'Click to stop and insert text';
    statusItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
  } else if (s.phase === 'transcribing' || s.phase === 'loading') {
    statusItem.text = '$(loading~spin) Voice Typer';
    statusItem.tooltip = s.phase === 'loading' ? 'Loading model…' : 'Transcribing…';
  } else {
    statusItem.text = '$(mic) Voice Typer';
    statusItem.tooltip = `Start dictation (${model.label}${s.engineLabel ? ` on ${s.engineLabel}` : ''})\n${shortcutHint()}`;
  }
}

function hotkeyLabel() {
  return hotkey.KEYS[config().get('hotkey')]?.label;
}

function shortcutHint() {
  const key = hotkeyLabel();
  if (!key) return 'Ctrl+Alt+V';
  return `Hold ${key} and speak, or Ctrl+Alt+V`;
}

function history() {
  return context.globalState.get(HISTORY_KEY, []);
}

function dirSize(dir) {
  let total = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return total;
}

function getState() {
  const active = currentModel();
  return {
    phase,
    enabled: isEnabled(),
    livePreview,
    error: lastError,
    shortcut: shortcutHint(),
    hotkeys: Object.entries(hotkey.KEYS).map(([id, k]) => ({ id, label: k.label })),
    engine: engine ? { model: getModel(engineModelId)?.label, device: engineDeviceLabel() } : null,
    devices: deviceChoices(),
    maxThreads: os.availableParallelism(),
    models: MODELS.map((m) => ({
      id: m.id,
      label: m.label,
      size: m.size,
      wer: m.wer,
      note: m.note,
      cpuOnly: m.engine === 'tinyasr',
      recommended: m.id === MODELS[0].id,
      active: m.id === active.id,
      downloaded: storage.hasModel(m),
      partial: storage.hasPartial(m),
      download: storage.downloads.get(m.id) || null,
    })),
    runtime: storage.runtimeState(active),
    diskUsed: dirSize(storage.root),
    settings: localSettings(),
    windows: link?.windowCount || 1,
    history: history().map((h) => ({
      text: h.text,
      time: new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    })),
  };
}

function localSettings() {
  return {
    language: config().get('language') ?? 'fa',
    hotkey: config().get('hotkey') || 'none',
    streaming: !!config().get('streaming'),
    device: config().get('device') || 'auto',
    cpuThreads: config().get('cpuThreads') ?? 0,
  };
}

// Runs an action. Engine actions only ever run in the host window.
async function handleAction(msg) {
  const model = msg.id && getModel(msg.id);
  switch (msg.type) {
    case 'setEnabled':
      return setEnabled(!!msg.value);
    case 'toggle':
      return toggle();
    case 'selectModel':
      if (model) await config().update('model', model.id, vscode.ConfigurationTarget.Global);
      return;
    case 'download':
      if (!model) return;
      await storage.ensureRuntimeFor(model);
      await storage.ensureModel(model);
      return refresh();
    case 'cancelDownload':
      return storage.cancelDownload(msg.id);
    case 'deleteModel':
      return model && deleteModel(model);
    case 'confirmDelete':
      return model && confirmDelete(model);
    case 'setting':
      if (['language', 'hotkey', 'device', 'cpuThreads', 'streaming'].includes(msg.key)) {
        await config().update(msg.key, msg.value, vscode.ConfigurationTarget.Global);
      }
      return;
    case 'insertHistory':
    case 'copyHistory': {
      const item = history()[msg.index];
      if (!item) return;
      if (msg.type === 'copyHistory') {
        await vscode.env.clipboard.writeText(item.text);
        vscode.window.setStatusBarMessage('Persian Voice Typer: copied', 2000);
      } else {
        await insertText(item.text);
      }
      return;
    }
    case 'clearHistory':
      await context.globalState.update(HISTORY_KEY, []);
      return refresh();
  }
}

function engineDeviceLabel() {
  if (!engine) return '';
  if (engine.deviceType !== 'cpu') return engine.device;
  const n = engine.threads || config().get('cpuThreads') || 0;
  if (engine.threads) return `CPU, ${n} thread${n === 1 ? '' : 's'}`;
  return `${engine.device} (CPU, ${n ? `${n} thread${n === 1 ? '' : 's'}` : 'auto threads'})`;
}

// Listing devices wakes the GPU driver, so the list is saved. It's only looked up when a Whisper model is
// selected and there is no saved list, and updated whenever a model is loaded with GPU support.
let probing = false;
function deviceChoices() {
  const saved = context.globalState.get(DEVICES_KEY);
  if (!saved && !probing && isHost && isEnabled() && currentModel().engine !== 'tinyasr' && storage.hasRuntime()) {
    probing = true; // once per session, even if it fails
    probeDevices(storage.runtimeDir).then(saveDevices).catch(() => {});
  }
  const gpus = (saved || []).filter((d) => d.type !== 'cpu');
  const cpu = (saved || []).find((d) => d.type === 'cpu');
  const gb = (b) => (b ? ` · ${Math.round(b / 1e9)} GB` : '');
  return [
    { id: 'auto', label: 'Auto (best GPU, else CPU)' },
    ...gpus.map((d) => ({ id: d.id, label: `${d.type === 'igpu' ? 'Integrated GPU' : 'GPU'}: ${d.name}${gb(d.memory)}` })),
    { id: 'cpu', label: `CPU${cpu ? `: ${cpu.name}` : ''}` },
  ];
}

async function saveDevices(devices) {
  if (!devices?.length) return;
  await context.globalState.update(DEVICES_KEY, devices);
  refresh();
}

function unloadEngine() {
  const old = engine;
  engine = undefined;
  engineModelId = undefined;
  loading = undefined;
  old?.dispose();
}

// Shows a question in the window the user is working in: this one if it's focused, otherwise the
// focused client window answers. 'Choose another model' opens the panel there.
async function askInFocusedWindow(text, buttons) {
  const ask = async () => {
    const pick = await vscode.window.showInformationMessage(text, ...buttons);
    if (pick === 'Choose another model') await vscode.commands.executeCommand('voicetyper.openPanel');
    return pick;
  };
  if (vscode.window.state.focused || !link?.clients.size) return ask();
  const answers = await Promise.all([...link.clients.keys()].map((id) => link.request(id, { t: 'ask', text, buttons })));
  return answers.find((a) => a !== undefined && a !== null);
}

// False after the engine's process or worker has died, so the next dictation loads it again.
function engineReady() {
  return !!engine && !engine.closed && engineModelId === currentModel().id;
}

async function ensureEngine() {
  const model = currentModel();
  if (engineReady()) return engine;
  if (!storage.hasModel(model) && !storage.downloads.has(model.id)) {
    const verb = storage.hasPartial(model) ? 'Resume download' : 'Download';
    const pick = await askInFocusedWindow(
      `Persian Voice Typer needs the ${model.label} model (${fmtMB(model.size)}). ${verb} it now?`,
      [verb, 'Choose another model']);
    if (pick !== verb) return undefined;
  }
  if (!loading) {
    const job = (async () => {
      setPhase('loading');
      try {
        const runtime = await storage.ensureRuntimeFor(model);
        const modelPath = await storage.ensureModel(model);
        const e = model.engine === 'tinyasr'
          ? await TinyEngine.open({ ...runtime, modelPath }, model.languages, { threads: config().get('cpuThreads') || 0 })
          : await EngineClient.open(runtime, modelPath, {
            device: config().get('device') || 'auto',
            threads: config().get('cpuThreads') || 0,
          });
        // Turned off, or another model or processor chosen, while this one was loading.
        if (loading !== job) {
          e.dispose();
          return undefined;
        }
        unloadEngine();
        engine = e;
        engineModelId = model.id;
        if (e.devices) saveDevices(e.devices);
        return e;
      } finally {
        if (phase === 'loading' && (!loading || loading === job)) setPhase('idle');
      }
    })().finally(() => { if (loading === job) loading = undefined; });
    loading = job;
  }
  return loading;
}

async function toggle() {
  if (!isEnabled()) {
    const pick = await vscode.window.showInformationMessage('Persian Voice Typer is inactive.', 'Activate');
    if (pick === 'Activate') await setEnabled(true);
    return;
  }
  if (phase === 'recording') return stopAndInsert();
  return startRecording();
}

async function startRecording() {
  if (!isEnabled()) return false;
  if (phase === 'recording' || phase === 'loading' || phase === 'transcribing') return false;
  const e = await ensureEngine();
  if (!e || phase === 'recording') return false;
  recorder.start();
  livePreview = '';
  live = null;
  setPhase('recording');
  startLevelMeter();
  if (config().get('streaming')) {
    live = createLiveTyper();
    startStreaming(e);
  }
  return true;
}

function cancelRecording() {
  if (phase !== 'recording') return;
  const typer = live;
  live = null;
  stopStreaming().then(() => typer?.finish(''));
  recorder.cancel();
  setPhase('idle');
}

// Streaming: Whisper has no incremental mode, so while recording the audio so far is transcribed
// again in a loop and the result is shown as a live preview. Partial results change as more audio
// arrives, so only the final pass (after stopping) is inserted.
let livePreview = '';
let streamLoop = null;

// Microphone level for the panel's meter, so it's visible that audio is coming in.
let levelTimer = null;
function startLevelMeter() {
  clearInterval(levelTimer);
  levelTimer = setInterval(() => {
    if (phase !== 'recording') {
      clearInterval(levelTimer);
      levelTimer = null;
      panel?.postLevel(0);
      link?.broadcast({ t: 'level', level: 0 });
      return;
    }
    const level = recorder.level();
    panel?.postLevel(level);
    link?.broadcast({ t: 'level', level });
  }, 100);
}

function startStreaming(e) {
  const loop = { stopped: false, done: null };
  streamLoop = loop;
  loop.done = (async () => {
    let lastLen = 0;
    while (!loop.stopped && phase === 'recording') {
      const started = Date.now();
      const pcm = recorder.snapshot();
      // Wait for new audio, and skip the first moment so the preview doesn't start with noise.
      if (pcm.length >= 16000 * 0.5 && pcm.length - lastLen >= 16000 * STREAM_MIN_NEW_S) {
        lastLen = pcm.length;
        try {
          const text = await e.transcribe(pcm, config().get('language'));
          if (!loop.stopped && phase === 'recording') {
            if (text !== livePreview) {
              livePreview = text;
              showLivePreview();
            }
            if (live) await live.update(text);
          }
        } catch {
          // A failed partial pass is not fatal; the final pass reports errors.
        }
      }
      const wait = STREAM_INTERVAL_MS - (Date.now() - started);
      await new Promise((r) => setTimeout(r, Math.max(30, wait)));
    }
  })();
}

function stopStreaming() {
  const loop = streamLoop;
  streamLoop = null;
  if (!loop) return Promise.resolve();
  loop.stopped = true;
  return loop.done;
}

function showLivePreview() {
  updateStatusBar();
  panel?.postLive(livePreview);
  link?.broadcast({ t: 'live', text: livePreview });
}

// Live typing: streaming text goes straight into the focused box instead of a preview.
// While the hotkey is held every key we send arrives as Ctrl+key, so during recording text is only
// ever appended (Ctrl+V is fine; Backspace would become Ctrl+Backspace and delete a word). A word is
// typed once two passes agree on it, since Whisper mostly revises only the last word or two.
// After the key is released, the final text is compared with what was typed and only the
// difference is fixed with Backspace and one paste.
let live = null;

function createLiveTyper() {
  let typed = '';
  let lastText = '';
  let clipboardBefore = null;

  const words = (t) => t.trim().split(/\s+/).filter(Boolean);
  // Text up to the last word both passes agree on, keeping the newer pass's spacing.
  function stablePrefix(prev, cur) {
    const a = words(prev);
    const b = words(cur);
    let n = 0;
    while (n < a.length && n < b.length - 1 && a[n] === b[n]) n++; // never the newest word
    return n ? b.slice(0, n).join(' ') + ' ' : '';
  }

  async function paste(text) {
    if (clipboardBefore === null) clipboardBefore = await vscode.env.clipboard.readText();
    await pasteText(text);
  }

  return {
    update(text) {
      return queueTyping(async () => {
        const target = stablePrefix(lastText, text);
        lastText = text;
        // Shift/Alt/Win held would turn the paste into another shortcut; try again next pass.
        if (keyboard.isModifierHeld()) return;
        if (target.length > typed.length && target.startsWith(typed)) {
          await paste(target.slice(typed.length));
          typed = target;
        }
      });
    },
    finish(finalText) {
      return queueTyping(async () => {
        try {
          await keyboard.waitForModifiersReleased();
          let common = 0;
          while (common < typed.length && common < finalText.length && typed[common] === finalText[common]) common++;
          if (typed.length > common) keyboard.pressBackspace(typed.length - common);
          if (finalText.length > common) await paste(finalText.slice(common));
          typed = finalText;
        } catch (e) {
          clipboardBefore = null;
          await vscode.env.clipboard.writeText(finalText);
          throw new Error(`Couldn't finish typing (${e.message}). The full text is on the clipboard.`);
        }
        if (clipboardBefore !== null) {
          await sleep(400);
          await vscode.env.clipboard.writeText(clipboardBefore);
        }
      });
    },
  };
}

// Single-key hotkey: hold to talk, release to insert.
// The key state is read globally, so only a VS Code window that is in front reacts.
function hotkeyHandler() {
  let starting = null;
  return {
    press() {
      if (!keyboard.vscodeIsForeground()) return;
      // Loading (and the download prompt) waits for a deliberate hold; see release().
      if (!engineReady()) return;
      starting = startRecording().catch((e) => { run(() => { throw e; }); return false; });
    },
    combo() {
      if (starting) {
        starting.then((ok) => ok && cancelRecording());
        starting = null;
      }
    },
    release(heldMs, combo) {
      const s = starting;
      starting = null;
      if (!s) {
        if (keyboard.vscodeIsForeground() && !combo && heldMs >= HOLD_DELAY_MS && phase === 'idle') {
          run(async () => {
            if (await ensureEngine()) {
              notifyAll(`Persian Voice Typer: ready. Hold ${hotkeyLabel()} and speak.`);
            }
          });
        }
        return;
      }
      s.then((ok) => {
        if (!ok) return;
        if (combo || heldMs < HOLD_DELAY_MS) cancelRecording();
        else run(stopAndInsert);
      });
    },
  };
}

async function stopAndInsert() {
  if (phase !== 'recording') return;
  setPhase('transcribing');
  try {
    // Let an in-flight partial pass finish first; the engine runs one pass at a time.
    await stopStreaming();
    const typer = live;
    live = null;
    const pcm = recorder.stop();
    // With live typing, text may already be in the box; finishing with '' removes it if this
    // recording turns out to be silence or too short.
    const done = (finalText) => (typer ? typer.finish(finalText) : undefined);
    if (pcm.length < 16000 * 0.3) return done('');
    // Whisper invents text for silence, so skip recordings with no audible signal.
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
    if (peak < SILENCE_PEAK) {
      notifyAll('$(mic) No speech heard. Check that your microphone is on and not muted.');
      return done('');
    }
    const text = await engine.transcribe(pcm, config().get('language'));
    if (!text) {
      notifyAll('$(mic) No words recognized. Try speaking closer to the microphone.');
      return done('');
    }
    await context.globalState.update(HISTORY_KEY, [{ text, at: Date.now() }, ...history()].slice(0, HISTORY_MAX));
    if (typer) await typer.finish(text + ' ');
    else await insertText(text);
  } finally {
    livePreview = '';
    panel?.postLive('');
    link?.broadcast({ t: 'live', text: '' });
    if (phase === 'transcribing') setPhase('idle');
  }
}

// Text always goes to whatever has keyboard focus (editor, Copilot Chat, terminal, search box…):
// it is put on the clipboard and pasted with Ctrl+V, and the previous clipboard text is put back.
//
// Every keyboard action goes through one queue, so a live-typing paste, a final correction and a
// history insert can never overlap and swap each other's clipboard. vscode.window.state.focused
// is not checked: it lags behind the real foreground window and caused spurious "lost focus"
// errors. The hotkey only fires while VS Code is in front, and if the paste can't happen the
// text is left on the clipboard so nothing is lost.
let typingQueue = Promise.resolve();
const queueTyping = (fn) => {
  const job = typingQueue.then(fn, fn);
  typingQueue = job.catch(() => {});
  return job;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pasteText(text) {
  await vscode.env.clipboard.writeText(text);
  keyboard.pressCtrlV();
  // Give the focused control time to read the clipboard before it changes again. Under load
  // (a transcription running on the GPU) the paste was sometimes read after 150 ms, so the text
  // went missing or the restored clipboard was pasted instead.
  await sleep(300);
}

// Runs fn with the clipboard borrowed, restoring the user's clipboard afterwards. If fn fails,
// fallbackText is left on the clipboard instead, so the dictation can still be pasted by hand.
function withClipboard(fn, fallbackText) {
  return queueTyping(async () => {
    const previous = await vscode.env.clipboard.readText();
    try {
      await fn();
    } catch (e) {
      await vscode.env.clipboard.writeText(fallbackText);
      throw new Error(`Couldn't type the text (${e.message}). It's on the clipboard; press Ctrl+V to paste it.`);
    }
    await sleep(400);
    await vscode.env.clipboard.writeText(previous);
  });
}

// Focus is moved out of the panel before the action reaches here (see panelAction).
async function insertText(text) {
  const full = text + ' ';
  await withClipboard(async () => {
    await keyboard.waitForModifiersReleased();
    await pasteText(full);
  }, full);
}

function modelItem(m) {
  const active = m.id === currentModel().id;
  const status = storage.hasModel(m) ? 'downloaded' : storage.hasPartial(m) ? 'partly downloaded' : 'not downloaded';
  return {
    label: `${active ? '$(check) ' : ''}${m.label}`,
    description: `${fmtMB(m.size)} · ${status}`,
    detail: [m.wer != null ? `Mean WER ${m.wer}%` : '', m.detail].filter(Boolean).join(' · ') || undefined,
    model: m,
  };
}

async function selectModel() {
  const pick = await vscode.window.showQuickPick(MODELS.map(modelItem), {
    title: 'Persian Voice Typer: Select Model',
    placeHolder: 'Models are downloaded on first use',
  });
  if (!pick) return;
  await config().update('model', pick.model.id, vscode.ConfigurationTarget.Global);
  if (!storage.hasModel(pick.model)) await panelAction({ type: 'download', id: pick.model.id }, { fromCommand: true });
}

// Asks in the window the user clicked, then the host does the delete (it may be using the model).
async function confirmDelete(model) {
  const ok = await vscode.window.showWarningMessage(
    `Delete ${model.label} (${fmtMB(model.size)})?`, { modal: true }, 'Delete');
  if (ok === 'Delete') await panelAction({ type: 'deleteModel', id: model.id, confirmed: true }, { fromCommand: true });
}

async function deleteModel(model) {
  storage.cancelDownload(model.id);
  if (engineModelId === model.id) {
    const old = engine;
    unloadEngine();
    await old?.dispose();
  }
  storage.deleteModel(model);
  refresh();
}

async function manageModels() {
  const items = MODELS.filter((m) => storage.hasModel(m) || storage.hasPartial(m)).map(modelItem);
  if (!items.length) {
    vscode.window.showInformationMessage('Persian Voice Typer: no models downloaded yet.');
    return;
  }
  const pick = await vscode.window.showQuickPick(items, { title: 'Persian Voice Typer: Delete a downloaded model' });
  if (pick) await confirmDelete(pick.model);
}

function deactivate() {
  stopStreaming();
  if (phase === 'recording') recorder.cancel();
  return engine?.dispose();
}

module.exports = { activate, deactivate };
