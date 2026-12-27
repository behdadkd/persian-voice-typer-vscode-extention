(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const send = (type, extra) => vscode.postMessage({ type, ...extra });
  const fmt = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  // Tell the extension when focus is in the panel, so inserted text is sent back to the editor.
  window.addEventListener('focus', () => send('focus', { value: true }));
  window.addEventListener('blur', () => send('focus', { value: false }));

  let state = null;
  let live = '';
  let lastText = '';

  $('power').addEventListener('click', () => send('setEnabled', { value: !state?.enabled }));
  $('record').addEventListener('click', () => send('toggle'));
  $('clearHistory').addEventListener('click', () => send('clearHistory'));
  for (const id of ['device', 'hotkey', 'language']) {
    $(id).addEventListener('change', (e) => send('setting', { key: id, value: e.target.value }));
  }
  $('cpuThreads').addEventListener('change', (e) => send('setting', { key: 'cpuThreads', value: Number(e.target.value) }));
  $('streaming').addEventListener('change', (e) => send('setting', { key: 'streaming', value: e.target.checked }));

  // Remember which sections are open across reloads.
  const saved = vscode.getState() || {};
  for (const id of ['modelFold', 'settingsFold']) {
    if (saved[id]) $(id).open = true;
    $(id).addEventListener('toggle', () => vscode.setState({ ...(vscode.getState() || {}), [id]: $(id).open }));
  }

  function setOptions(select, options) {
    const key = options.map((o) => o.value + '\u0000' + o.label).join('\u0001');
    if (select.dataset.key === key) return;
    select.replaceChildren(...options.map((o) => new Option(o.label, o.value)));
    select.dataset.key = key;
  }

  // ---------- Stage ----------

  function renderStage() {
    const s = state;
    const phase = !s.enabled ? 'off' : s.phase;
    $('stage').dataset.state = phase;
    document.body.classList.toggle('off', !s.enabled);

    const power = $('power');
    power.setAttribute('aria-checked', String(s.enabled));
    power.setAttribute('aria-label', s.enabled ? 'Turn Persian Voice Typer off' : 'Turn Persian Voice Typer on');
    $('powerText').textContent = s.enabled ? 'On' : 'Off';

    $('statusText').textContent = {
      off: 'Off',
      idle: s.engine ? 'Ready' : 'Not loaded',
      loading: 'Loading model',
      recording: 'Listening',
      transcribing: 'Transcribing',
      error: 'Something went wrong',
    }[phase] || phase;
    $('statusDevice').textContent = s.engine && phase !== 'off' ? s.engine.device : '';

    const rec = $('record');
    rec.disabled = !s.enabled || phase === 'loading' || phase === 'transcribing';
    $('recordText').textContent = phase === 'recording' ? 'Stop and insert'
      : phase === 'loading' ? 'Loading model…'
      : phase === 'transcribing' ? 'Transcribing…'
      : 'Start dictation';

    $('hint').textContent = !s.enabled ? 'Turn on to dictate.'
      : phase === 'recording' ? 'Text goes where your cursor is.'
      : s.shortcut;

    renderTranscript();
  }

  function renderTranscript() {
    const s = state;
    const t = $('transcript');
    t.className = 'transcript';
    t.replaceChildren();
    if (!s.enabled) {
      t.classList.add('placeholder');
      t.textContent = 'Voice typing is off. The model is unloaded and the hotkey does nothing.';
      return;
    }
    if (s.phase === 'error') {
      t.classList.add('error');
      t.textContent = s.error;
      return;
    }
    if (s.phase === 'recording') {
      if (live) t.append(live);
      else {
        t.classList.add('placeholder');
        t.append(s.streaming ? 'Listening… start speaking.' : 'Listening… release the key or press Stop when you’re done.');
      }
      if (s.streaming) t.append(el('span', 'caret'));
      t.scrollTop = t.scrollHeight;
      return;
    }
    if (lastText) {
      t.textContent = lastText;
      return;
    }
    t.classList.add('placeholder');
    t.textContent = s.engine
      ? 'Click where you want to type, then hold the hotkey and speak.'
      : 'Hold the hotkey once to load the model. After that, hold it and speak.';
  }

  // ---------- Recent ----------

  function renderRecent() {
    const list = $('recent');
    list.replaceChildren();
    $('clearHistory').hidden = !state.history.length;
    if (!state.history.length) {
      list.append(el('li', 'empty', 'Your dictations will appear here. Click one to type it again.'));
      return;
    }
    state.history.slice(0, 6).forEach((h, i) => {
      const li = el('li');
      const b = el('button');
      b.title = 'Type this again where your cursor is. Right-click to copy.';
      const text = el('span', 'r-text', h.text);
      text.dir = 'auto';
      const meta = el('span', 'r-meta', h.time);
      b.append(text, meta);
      b.addEventListener('click', () => send('insertHistory', { index: i }));
      b.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        send('copyHistory', { index: i });
        meta.replaceChildren(h.time + ' · ', el('span', 'copied', 'Copied'));
        setTimeout(() => (meta.textContent = h.time), 1500);
      });
      li.append(b);
      list.append(li);
    });
  }

  // ---------- Models ----------

  function renderModels() {
    const s = state;
    const box = $('models');
    box.replaceChildren();
    const active = s.models.find((m) => m.active);
    $('modelSummary').textContent = active ? `${active.label}${active.downloaded ? '' : ', not downloaded'}` : '';

    for (const m of s.models) {
      const row = el('div', 'model');
      row.setAttribute('role', 'radio');
      row.setAttribute('aria-checked', String(m.active));
      row.tabIndex = m.active ? 0 : -1;
      const pick = () => !m.active && send('selectModel', { id: m.id });
      row.addEventListener('click', pick);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const rows = [...box.children];
          const next = rows[(rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length];
          next.focus();
        }
      });

      const body = el('div', 'm-body');
      const name = el('div', 'm-name', m.label);
      if (m.recommended) name.append(el('span', 'm-tag', 'Recommended'));
      body.append(name);

      if (m.download) {
        const pct = m.download.total ? Math.floor((m.download.got / m.download.total) * 100) : 0;
        body.append(el('div', 'm-meta', `Downloading ${fmt(m.download.got)} of ${fmt(m.download.total)}`));
        const bar = el('div', 'bar');
        const fill = el('span');
        fill.style.width = pct + '%';
        bar.append(fill);
        body.append(bar);
      } else {
        const parts = [fmt(m.size)];
        if (m.wer != null) parts.push(`${m.wer}% errors`);
        if (m.note) parts.push(m.note);
        if (m.downloaded) parts.push('downloaded');
        else if (m.partial) parts.push('paused');
        body.append(el('div', 'm-meta' + (m.downloaded ? ' ready' : ''), parts.join(', ')));
      }

      const action = (label, type, quiet) => {
        const b = el('button', 'm-action' + (quiet ? ' quiet' : ''), label);
        b.setAttribute('aria-label', `${label} ${m.label}`);
        b.title = type === 'download' ? `Download ${fmt(m.size)}` : '';
        b.addEventListener('click', (e) => { e.stopPropagation(); send(type, { id: m.id }); });
        return b;
      };
      row.append(el('span', 'radio'), body);
      if (m.download) row.append(action('Pause', 'cancelDownload'));
      else if (!m.downloaded) row.append(action(m.partial ? 'Resume' : 'Download', 'download'));
      else if (!m.active) row.append(action('Delete', 'deleteModel', true));
      box.append(row);
    }

    const rt = s.runtime;
    $('engineFoot').textContent = rt.download
      ? `Downloading the speech engine, ${fmt(rt.download.got)} of ${fmt(rt.download.total)}.`
      : rt.installed ? `Using ${fmt(s.diskUsed)} of disk. Models are shared by all your VS Code windows.`
      : `The speech engine (${fmt(rt.size)}) downloads with your first model.`;
  }

  // ---------- Settings ----------

  function renderSettings() {
    const s = state;
    setOptions($('device'), s.devices.map((d) => ({ value: d.id, label: d.label })));
    if (![...$('device').options].some((o) => o.value === s.settings.device)) {
      $('device').append(new Option('Saved processor not found', s.settings.device));
    }
    $('device').value = s.settings.device;

    const threads = [{ value: '0', label: 'Automatic' }];
    for (let n = 1; n <= s.maxThreads; n++) threads.push({ value: String(n), label: n === 1 ? '1 (single core)' : String(n) });
    setOptions($('cpuThreads'), threads);
    $('cpuThreads').value = String(Math.min(s.settings.cpuThreads, s.maxThreads));
    const cpuOnly = s.models.some((m) => m.active && m.cpuOnly);
    $('deviceRow').hidden = cpuOnly;
    $('threadsRow').hidden = s.settings.device !== 'cpu' && !cpuOnly;

    setOptions($('hotkey'), [...s.hotkeys.map((k) => ({ value: k.id, label: k.label })), { value: 'none', label: 'None (Ctrl+Alt+V only)' }]);
    $('hotkey').value = s.settings.hotkey;
    $('language').value = s.settings.language;
    $('streaming').checked = s.settings.streaming;
  }

  // ---------- Messages ----------

  window.addEventListener('message', (e) => {
    const msg = e.data;
    if (msg.type === 'live') {
      live = msg.text || '';
      if (state) renderTranscript();
      return;
    }
    if (msg.type === 'level') {
      // Speech RMS is roughly 0.01–0.2; map it to a visible bar width.
      const pct = Math.min(100, Math.round(Math.sqrt(msg.level / 0.2) * 100));
      $('meter').style.setProperty('--level', pct + '%');
      return;
    }
    if (msg.type !== 'state') return;
    const prev = state;
    state = { ...msg.state, streaming: msg.state.settings.streaming };
    if (state.phase === 'recording' && prev?.phase !== 'recording') live = state.livePreview || '';
    if (state.history[0]) lastText = state.history[0].text;
    renderStage();
    renderRecent();
    renderModels();
    renderSettings();
  });

  send('ready');
})();
