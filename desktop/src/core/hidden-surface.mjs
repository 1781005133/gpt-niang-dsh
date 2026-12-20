// Adapted from T7moris/GPT-Niang v1.4.0-beta.4 (MIT); see desktop/LICENSE.
// Offscreen alone does not prevent Electron's restore() from showing an HWND.
const states = new WeakMap();

export function keepTestWindowHidden(window) {
  if (states.has(window)) return window;
  const state = { minimized: false, maximized: false, fullscreen: false, blocked: 0 };
  states.set(window, state);
  for (const name of ['show', 'showInactive', 'focus', 'flashFrame', 'moveTop', 'setKiosk']) {
    window[name] = () => { state.blocked++; };
  }
  window.minimize = () => { state.blocked++; state.minimized = true; state.maximized = false; };
  window.restore = () => { state.blocked++; state.minimized = state.maximized = false; };
  window.maximize = () => { state.blocked++; state.minimized = false; state.maximized = true; };
  window.unmaximize = () => { state.blocked++; state.maximized = false; };
  window.isMinimized = () => state.minimized;
  window.isMaximized = () => state.maximized;
  window.setFullScreen = value => { state.blocked++; state.fullscreen = Boolean(value); };
  window.isFullScreen = () => state.fullscreen;
  return window;
}

export const hiddenSurfaceState = window => states.has(window) ? { ...states.get(window) } : null;

export function createCompanionWindow(Window, options, hiddenTest) {
  if (!hiddenTest) return new Window(options);
  const window = new Window({ ...options, show: false, webPreferences: { ...options.webPreferences, offscreen: true } });
  return keepTestWindowHidden(window);
}
