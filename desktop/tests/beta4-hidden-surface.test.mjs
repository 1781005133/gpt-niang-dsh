import test from 'node:test';
import assert from 'node:assert/strict';
import { createCompanionWindow, hiddenSurfaceState, keepTestWindowHidden } from '../src/core/hidden-surface.mjs';

const nativeCalls = [];
class FakeWindow {
  constructor(options) { this.options = options; }
}
for (const method of ['show', 'showInactive', 'focus', 'flashFrame', 'moveTop', 'setKiosk', 'minimize', 'restore', 'maximize', 'unmaximize', 'setFullScreen']) {
  FakeWindow.prototype[method] = () => nativeCalls.push(method);
}

test('all hidden windows are born hidden; state changes cannot expose an OS placeholder', () => {
  const options = { show: true, webPreferences: { sandbox: true, contextIsolation: true } };
  const windows = Array.from({ length: 5 }, () => createCompanionWindow(FakeWindow, options, true));
  for (const win of windows) {
    assert.deepEqual(win.options, { show: false, webPreferences: { sandbox: true, contextIsolation: true, offscreen: true } });
    win.show(); win.showInactive(); win.focus(); win.moveTop(); win.flashFrame();
    win.minimize(); assert.equal(win.isMinimized(), true);
    win.restore(); assert.equal(win.isMinimized(), false);
    win.maximize(); assert.equal(win.isMaximized(), true);
    win.unmaximize(); assert.equal(win.isMaximized(), false);
    win.setFullScreen(true); assert.equal(win.isFullScreen(), true);
    win.setKiosk(true);
    assert.equal(keepTestWindowHidden(win), win);
    assert.deepEqual(hiddenSurfaceState(win), { minimized: false, maximized: false, fullscreen: true, blocked: 11 });
  }
  assert.equal(options.show, true);
  assert.deepEqual(nativeCalls, []);
});

test('normal windows are not hooked', () => {
  const options = { show: false };
  const win = createCompanionWindow(FakeWindow, options, false);
  assert.equal(win.options, options);
  assert.equal(hiddenSurfaceState(win), null);
  win.show();
  assert.deepEqual(nativeCalls, ['show']);
});
