const koffi = require('./ffi');

const VK_SHIFT = 0x10;
const VK_CONTROL = 0x11;
const VK_MENU = 0x12;
const VK_LWIN = 0x5b;
const VK_RWIN = 0x5c;
const VK_V = 0x56;
const KEYEVENTF_KEYUP = 2;

let user32;
function api() {
  if (!user32) {
    const lib = koffi.load('user32.dll');
    user32 = {
      keybdEvent: lib.func('void __stdcall keybd_event(uint8 vk, uint8 scan, uint32 flags, uintptr extra)'),
      getAsyncKeyState: lib.func('int16 __stdcall GetAsyncKeyState(int vk)'),
      getForegroundWindow: lib.func('void * __stdcall GetForegroundWindow()'),
      getWindowThreadProcessId: lib.func('uint32 __stdcall GetWindowThreadProcessId(void *hwnd, _Out_ uint32 *pid)'),
    };
  }
  return user32;
}

/**
 * True when a VS Code window is in front, read from Windows directly.
 * vscode.window.state.focused can't be used: it lags behind and was false in about half of the
 * presses while the window was clearly in front, which dropped dictations.
 * The foreground window's executable is compared with VS Code's own (process.execPath of the
 * extension host is Code.exe). Any VS Code window counts; the hotkey is meant for all of them.
 */
const path = require('path');
let ownExe = null;
const exeCache = new Map();

function exeOf(pid) {
  if (exeCache.has(pid)) return exeCache.get(pid);
  let exe = '';
  try {
    const { openProcess, queryImageName, closeHandle } = kernel();
    const h = openProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
    if (h) {
      const buf = Buffer.alloc(1040);
      const len = [520];
      if (queryImageName(h, 0, buf, len)) exe = buf.toString('utf16le', 0, len[0] * 2);
      closeHandle(h);
    }
  } catch { /* leave empty */ }
  exeCache.set(pid, exe);
  return exe;
}

let k32;
function kernel() {
  if (!k32) {
    const lib = koffi.load('kernel32.dll');
    k32 = {
      openProcess: lib.func('void * __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)'),
      queryImageName: lib.func('bool __stdcall QueryFullProcessImageNameW(void *h, uint32 flags, _Out_ uint8_t *buf, _Inout_ uint32 *size)'),
      closeHandle: lib.func('bool __stdcall CloseHandle(void *h)'),
    };
  }
  return k32;
}

function vscodeIsForeground() {
  const { getForegroundWindow, getWindowThreadProcessId } = api();
  const hwnd = getForegroundWindow();
  if (!hwnd) return false;
  const pid = [0];
  getWindowThreadProcessId(hwnd, pid);
  if (pid[0] === process.pid) return true;
  // Precise check: VS Code's windows belong to its main process, which is an ancestor of this
  // extension host. That excludes other VS Code instances (other user data dirs, Insiders),
  // which run their own copy of this extension.
  const ancestors = ancestorPids();
  if (ancestors) return ancestors.has(pid[0]);
  // Fallback if the process list can't be read: any VS Code window of this executable.
  if (!ownExe) ownExe = path.resolve(process.execPath).toLowerCase();
  const exe = exeOf(pid[0]);
  if (!exe) return true;
  return path.resolve(exe).toLowerCase() === ownExe;
}

// Parent chain of this process, read once with a Toolhelp snapshot (a few ms).
let ancestorsCache;
function ancestorPids() {
  if (ancestorsCache !== undefined) return ancestorsCache;
  ancestorsCache = null;
  try {
    const lib = koffi.load('kernel32.dll');
    const PROCESSENTRY32W = koffi.struct('vt_processentry32w', {
      dwSize: 'uint32', cntUsage: 'uint32', th32ProcessID: 'uint32', th32DefaultHeapID: 'uintptr',
      th32ModuleID: 'uint32', cntThreads: 'uint32', th32ParentProcessID: 'uint32',
      pcPriClassBase: 'int32', dwFlags: 'uint32', szExeFile: koffi.array('char16_t', 260, 'String'),
    });
    const snapshot = lib.func('void * __stdcall CreateToolhelp32Snapshot(uint32 flags, uint32 pid)');
    const first = lib.func('bool __stdcall Process32FirstW(void *h, _Inout_ vt_processentry32w *e)');
    const next = lib.func('bool __stdcall Process32NextW(void *h, _Inout_ vt_processentry32w *e)');
    const close = lib.func('bool __stdcall CloseHandle(void *h)');
    const h = snapshot(2 /* TH32CS_SNAPPROCESS */, 0);
    if (!h || koffi.address(h) === 0xffffffffffffffffn) return null;
    const parent = new Map();
    const e = { dwSize: koffi.sizeof(PROCESSENTRY32W) };
    for (let ok = first(h, e); ok; ok = next(h, e)) {
      parent.set(e.th32ProcessID, e.th32ParentProcessID);
      e.dwSize = koffi.sizeof(PROCESSENTRY32W);
    }
    close(h);
    const set = new Set();
    for (let p = process.pid; p && !set.has(p) && set.size < 32; p = parent.get(p)) set.add(p);
    ancestorsCache = set.size > 1 ? set : null;
  } catch {
    ancestorsCache = null;
  }
  return ancestorsCache;
}

function warmUp() {
  try { vscodeIsForeground(); } catch { /* checked again on use */ }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Waits until no modifier is held, so the paste isn't seen as e.g. Ctrl+Alt+V. Gives up after timeoutMs. */
async function waitForModifiersReleased(timeoutMs = 3000) {
  const { getAsyncKeyState } = api();
  const held = () => [VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN].some((vk) => getAsyncKeyState(vk) & 0x8000);
  const deadline = Date.now() + timeoutMs;
  while (held() && Date.now() < deadline) await sleep(20);
}

/** Presses Ctrl+V in whatever control has keyboard focus. Uses left Ctrl, so a Right Ctrl hotkey doesn't see it. */
function pressCtrlV() {
  const { keybdEvent } = api();
  keybdEvent(VK_CONTROL, 0x1d, 0, 0);
  keybdEvent(VK_V, 0x2f, 0, 0);
  keybdEvent(VK_V, 0x2f, KEYEVENTF_KEYUP, 0);
  keybdEvent(VK_CONTROL, 0x1d, KEYEVENTF_KEYUP, 0);
}

const VK_BACK = 0x08;

/** Presses Backspace n times. Must not be called while Ctrl is held, or each press deletes a word. */
function pressBackspace(n) {
  const { keybdEvent } = api();
  for (let i = 0; i < n; i++) {
    keybdEvent(VK_BACK, 0x0e, 0, 0);
    keybdEvent(VK_BACK, 0x0e, KEYEVENTF_KEYUP, 0);
  }
}

const isModifierHeld = () => {
  const { getAsyncKeyState } = api();
  return [VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN].some((vk) => getAsyncKeyState(vk) & 0x8000);
};

module.exports = { waitForModifiersReleased, pressCtrlV, pressBackspace, isModifierHeld, vscodeIsForeground, warmUp };
