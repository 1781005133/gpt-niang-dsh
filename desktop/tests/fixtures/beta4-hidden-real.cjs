// Hidden Windows UI acceptance for an isolated, unpacked candidate only.
const { app, BrowserWindow, session } = require('electron');
const { createRequire } = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
require('./test-safety.cjs');

const root = path.resolve(process.argv[2] || ''), dataDir = path.resolve(process.argv[3] || '');
assert.match(path.basename(path.dirname(root)), /^beta4-candidate-/);
assert.match(path.basename(dataDir), /^dsh-companion-beta4-hidden-/);
assert.equal(path.dirname(dataDir).toLowerCase(), path.resolve(os.tmpdir()).toLowerCase());
assert.equal(fs.existsSync(path.join(root, 'installation.json')), false);
assert.equal(fs.readdirSync(dataDir).length, 0, 'candidate test data directory must be empty');
const owned = [];
const samples = new Set();
const koffi = createRequire(path.join(root, 'package.json'))('koffi');
const user32 = koffi.load('user32.dll');
const isVisible = user32.func('bool __stdcall IsWindowVisible(intptr_t h)');
const windowId = window => window.getNativeWindowHandle().readBigUInt64LE();
const record = { minimized: false, restored: false, tested: [], nativeVisible: [] };
let sampleTimer;
function sample() {
  for (const window of owned) {
    if (window.isDestroyed()) continue;
    const title = window.getTitle();
    samples.add(title);
    if (isVisible(windowId(window))) record.nativeVisible.push(title);
  }
}
app.on('browser-window-created', (_event, window) => {
  owned.push(window);
  window.on('show', () => sample());
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const readyFor = async fn => {
  for (let i = 0; i < 120; i++) { const r = await fn(); if (r) return r; await sleep(50); }
  throw Error('The isolated test surface did not become ready');
};
const windowFor = suffix => owned.find(w => !w.isDestroyed() && w.webContents.getURL().includes(suffix));
const limit = setTimeout(() => { console.error('Hidden window acceptance timed out'); app.exit(1); }, 14000);
app.setAppPath(root);
app.setPath('userData', path.join(dataDir, 'electron-profile'));
process.argv = [process.execPath, __filename, '--candidate', '--bench', '--data-dir', dataDir];
fs.writeFileSync(path.join(dataDir, 'companion-data-owner.json'), JSON.stringify({ schema: 1, appId: 'DSHGPTCompanion', dataDir }));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ layoutVersion: 2, followHost: true, soundOn: false, taskCompletionBubble: false, voiceNotifyEnabled: false, colorMode: 'original' }));
(async () => {
  try {
    await app.whenReady();
    // Keep Chromium's local fixture resources; the UI probe is offline.
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_request, callback) => callback({ cancel: true }));
    // Use a verified test environment, never invoke capture on the physical sound device.
    const { WindowsBridge } = await import(pathToFileURL(path.join(root, 'src/windows/bridge.mjs')));
    WindowsBridge.prototype.capture = () => {};
    sampleTimer = setInterval(sample, 15);
    await import(pathToFileURL(path.join(root, 'src/main.mjs')));
    const bench = await readyFor(() => windowFor('/ui/bench.html'));
    const widget = await readyFor(async () => {
      const w = windowFor('/ui/index.html');
      return w && await w.webContents.executeJavaScript('window.widgetVerification?.().ok === true') && w;
    });
    const invoke = (window, command, value) => window.webContents.executeJavaScript(`window.gpt.command(${JSON.stringify(command)},${JSON.stringify(value ?? null)})`);
    const verify = await invoke(bench, 'bench-minimize');
    assert.equal(verify.ok, true);
    record.minimized = bench.isMinimized(); sample();
    await sleep(750);
    record.restored = !bench.isMinimized(); sample();
    assert.ok(record.minimized && record.restored);
    // Pass through the production window factories for menu and editor too.
    assert.equal((await invoke(widget, 'menu')).ok, true);
    const menu = await readyFor(() => windowFor('/ui/panel.html?kind=menu'));
    sample();
    // Opening the editor destroys the menu's frame by design. Invoke from the
    // stable widget instead of awaiting a reply in the disappearing frame.
    assert.equal((await invoke(widget, 'audio')).ok, true);
    const editor = await readyFor(() => windowFor('/ui/panel.html?kind=audio'));
    assert.equal(menu.isDestroyed(), true);
    editor.minimize(); sample(); editor.restore(); sample();
    await sleep(100); sample();
    record.tested = [...samples];
    assert.equal(owned.length, 5, 'bench, widget, lamp, menu and audio editor must all be created');
    assert.deepEqual(record.nativeVisible, []);
    console.log(JSON.stringify({ ok: true, ...record, windows: owned.length }));
    editor.close();
    app.quit();
  } catch (error) {
    console.error(error.stack, JSON.stringify(record));
    process.exitCode = 1;
    app.quit();
  } finally {
    clearTimeout(limit);
    clearInterval(sampleTimer);
  }
})();
