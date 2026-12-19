const koffi = require('./ffi');

// VS Code keybindings can't bind a modifier key on its own, so single-key hotkeys are polled
// with GetAsyncKeyState. The key is not swallowed: Right Ctrl+C etc. keep working, and pressing
// any other key or mouse button while the hotkey is down marks the press as a combo.
const KEYS = {
  rightCtrl: { vk: 0xa3, label: 'Right Ctrl', same: [0x11] },
  rightAlt: { vk: 0xa5, label: 'Right Alt', same: [0x12, 0xa2, 0x11] }, // AltGr also sends Ctrl
  rightShift: { vk: 0xa1, label: 'Right Shift', same: [0x10] },
  menu: { vk: 0x5d, label: 'Menu key', same: [] },
  scrollLock: { vk: 0x91, label: 'Scroll Lock', same: [] },
  pause: { vk: 0x13, label: 'Pause', same: [] },
  insert: { vk: 0x2d, label: 'Insert', same: [] },
};

const POLL_MS = 20;
const OTHER_KEYS = [1, 2, 4, 5, 6, ...Array.from({ length: 254 - 8 }, (_, i) => i + 8)];

let getAsyncKeyState;

/**
 * Calls handler.press() when the key goes down and handler.release(heldMs, combo) when it goes up.
 * handler.combo() fires once if another key is pressed while it is held.
 * getKeyId() is read on every poll so setting changes apply immediately.
 */
function watch(getKeyId, handler) {
  if (!getAsyncKeyState) {
    getAsyncKeyState = koffi.load('user32.dll').func('int16 __stdcall GetAsyncKeyState(int vk)');
  }
  const down = (vk) => (getAsyncKeyState(vk) & 0x8000) !== 0;
  let held = null; // { key, t0, combo }

  const timer = setInterval(() => {
    const key = KEYS[getKeyId()];
    if (held && held.key !== key) held = null;
    if (!key) return;
    const isDown = down(key.vk);
    if (isDown && !held) {
      held = { key, t0: Date.now(), last: Date.now(), combo: false };
      handler.press();
      return;
    }
    // Hold time runs to the last poll that saw the key down, so a release seen late (press()
    // briefly blocks the event loop while the mic opens) doesn't turn a quick tap into a hold.
    // If no poll ran at all while the key was down, the loop was stalled for the whole hold; then
    // the wall-clock time since the press is used, so a long hold is never mistaken for a tap.
    if (isDown) held.last = Date.now();
    else if (held && held.last === held.t0) held.last = Date.now();
    if (isDown && !held.combo) {
      const ignore = new Set([key.vk, ...key.same]);
      if (OTHER_KEYS.some((vk) => !ignore.has(vk) && down(vk))) {
        held.combo = true;
        handler.combo();
      }
    } else if (!isDown && held) {
      const { t0, last, combo } = held;
      held = null;
      handler.release(last - t0, combo);
    }
  }, POLL_MS);
  return { dispose: () => clearInterval(timer) };
}

module.exports = { KEYS, watch };
