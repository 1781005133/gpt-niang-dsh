import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { acceptRestart, requestRestart, restartAllowsLaunch, waitForRestart } from '../src/core/restart.mjs';
import { installedFixture } from './fixtures/independent-install.mjs';

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-companion-beta4-restart-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'app'), data = path.join(base, 'user'), version = '0.1.0-beta.10';
  const sid = 'S-1-5-21-101-102-103-1001';
  const exe = path.join(root, 'node_modules/electron/dist/electron.exe');
  const launcherPath = path.join(data, 'launcher/DSHDragon.Start.exe');
  installedFixture(root, data, { version, config: { sid, taskName: 'DSH GPT Companion - ' + sid, electronPath: exe, launcherPath } });
  fs.mkdirSync(path.dirname(launcherPath));
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, 'not an executable; identity is injected');
  fs.writeFileSync(launcherPath, 'not an executable; binding is injected');
  const json = (dir, name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
  const write = (name, value) => json(data, name, value);
  const read = name => JSON.parse(fs.readFileSync(path.join(data, name), 'utf8'));
  write('launcher/launcher.json', { sid, appDir: root, dataDir: data });
  const now = Date.now(), running = new Map();
  const child = pid => ({ pid, path: exe, startedTicks: String(pid * 100) });
  for (const id of [101, 102]) running.set(id, child(id));
  const runtime = pid => ({ appDir: root, version, pid, at: now, processStartedTicks: child(pid).startedTicks, architecture: 'javascript-electron', rendererReady: true, widget: pid });
  write('runtime.json', runtime(101));
  const supervisor = (paused = false) => write('supervisor-status.json', {
    ...runtime(102), at: new Date(now).toISOString(), paused, taskName: 'DSH GPT Companion - ' + sid, nodePath: exe,
  });
  supervisor();
  const inspect = pid => running.get(pid);
  const goodTask = { ok: true, exists: true, state: 4, sid, logon: 3, level: 0, actions: 1, command: launcherPath, arguments: '--supervise', directory: path.dirname(launcherPath) };
  const opt = { now, inspect, readBinding: () => ({ sid, task: { ...goodTask } }) };
  const launch = extra => restartAllowsLaunch(root, data, { ...opt, ...extra, alive: (pid, ticks) => inspect(pid)?.startedTicks === ticks });
  const accept = extra => acceptRestart(root, data, { pid: 101, refusal: () => null, ...opt, ...extra });
  const get = () => read('restart-request.json');
  return { root, data, now, opt, write, read, json, request: (extra = {}) => requestRestart(root, { ...opt, ...extra }), get, accept, launch, runtime, running, child, supervisor };
}

test('one cooperative restart: double requests coalesce, existing GUI exits before the supervisor may relaunch', async t => {
  const f = fixture(t), request = f.request();
  assert.deepEqual(f.request(), request);
  assert.equal(f.accept({ pid: 912 }), false);
  assert.equal(f.accept(), true);
  assert.equal(f.get().phase, 'accepted');
  assert.equal(f.accept(), false);
  assert.equal(f.launch(), false);
  f.running.delete(101);
  assert.equal(f.launch(), true);
  // A new PID whose renderer is not ready is not a successful restart.
  f.running.set(103, f.child(103));
  f.write('runtime.json', { ...f.runtime(103), rendererReady: false });
  assert.equal(f.launch(), true);
  assert.equal(f.get().phase, 'accepted');
  f.write('runtime.json', f.runtime(103));
  assert.equal(f.launch(), true);
  assert.equal((await waitForRestart(request)).phase, 'done');
});

test('unfinished user editing or an update refuses before self-exit', async t => {
  const f = fixture(t), first = f.request();
  assert.equal(f.accept({ refusal: () => '编辑尚未保存' }), false);
  await assert.rejects(waitForRestart(first), /编辑尚未保存/);
  const second = f.request();
  assert.notEqual(first.nonce, second.nonce);
  f.write('javascript-update-journal.json', { phase: 'staging' });
  assert.equal(f.accept(), false);
  await assert.rejects(waitForRestart(second), /安装或更新/);
  assert.throws(f.request, /安装或更新/);
});

test('a later explicit pause or stop is preserved and prevents the restart', async t => {
  for (const reason of ['supervisor-pause.json', 'stop.flag']) {
    const f = fixture(t), request = f.request();
    assert.equal(f.accept(), true);
    f.write(reason, { user: true });
    const location = path.join(f.data, reason), before = fs.readFileSync(location);
    f.running.delete(101);
    assert.equal(f.launch(), false);
    assert.equal(f.launch(), false);
    await assert.rejects(waitForRestart(request), /已取消/);
    assert.deepEqual(fs.readFileSync(location), before);
  }
});

test('foreign installations, reused PIDs, and a paused or absent guardian cannot request restart', t => {
  const f = fixture(t);
  f.supervisor(true);
  assert.throws(f.request, /守护进程/);
  f.supervisor();
  f.running.set(101, { ...f.child(101), startedTicks: '700' });
  assert.throws(f.request, /未|找不到/);
  f.running.set(101, f.child(101));
  const r = f.request();
  f.running.set(101, { ...f.child(101), path: path.join(f.data, 'unknown-electron.exe') });
  assert.equal(f.accept(), false);
  assert.equal(f.get().nonce, r.nonce);
  const installed = JSON.parse(fs.readFileSync(path.join(f.root, 'installation.json'), 'utf8'));
  f.json(f.root, 'installation.json', { ...installed, candidate: true });
  assert.throws(f.request, /已安装/);
});

test('Windows user mismatch and changed or disabled tasks are refused before quitting', async t => {
  const f = fixture(t), good = f.opt.readBinding();
  assert.throws(() => f.request({ readBinding: () => ({ ...good, sid: 'S-1-5-21-1' }) }), /当前 Windows 用户/);
  assert.throws(() => f.request({ readBinding: () => ({ ...good, task: { ...good.task, state: 1 } }) }), /任务绑定/);
  const posted = f.request();
  assert.equal(f.accept({ readBinding: () => ({ ...good, task: { ...good.task, arguments: '--other' } }) }), false);
  await assert.rejects(waitForRestart(posted), /任务绑定/);
});

test('restart respects an existing program-change lock both before and after acceptance', t => {
  const f = fixture(t), locked = { lock: () => null };
  assert.throws(() => f.request(locked), /另一个安装/);
  f.request();
  assert.throws(() => f.accept(locked), /另一个安装/);
  assert.equal(f.get().phase, 'requested');
  assert.equal(f.accept(), true);
  f.running.delete(101);
  assert.equal(f.launch(locked), false);
  assert.equal(f.get().phase, 'accepted');
  assert.equal(f.launch(), true);
});

test('the standalone command refuses mixed arguments and delegates to the same installed coordinator', { skip: process.platform !== 'win32' }, t => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-companion-beta4-cli-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const base = path.join(profile, '.dsh-gpt-companion'), root = path.join(base, 'app'), data = path.join(base, 'state');
  installedFixture(root, data);
  const dir = path.join(root, 'src/core');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'restart.mjs'), `import fs from 'node:fs';
    export function requestRestart(root, {dataDir}) { return {root,dataDir}; }
    export async function waitForRestart(request) { fs.writeFileSync(${JSON.stringify(path.join(data, 'proof.json'))}, JSON.stringify(request)); }
  `);
  const setup = fileURLToPath(new URL('../src/setup-entry.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [setup, ...args], { env: { ...process.env, HOME: profile, USERPROFILE: profile }, encoding: 'utf8', windowsHide: true, timeout: 4000 });
  const invalid = run('--restart', '--check');
  assert.equal(invalid.status, 1, invalid.stdout + invalid.stderr);
  assert.equal(fs.existsSync(path.join(data, 'proof.json')), false);
  const result = run('--restart');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'proof.json'))), { root, dataDir: data });
});

test('expired request never quits, and incomplete startup never reports success', async t => {
  const f = fixture(t), request = f.request();
  assert.equal(f.accept({ now: f.now + 7000 }), false);
  assert.equal(f.get().phase, 'requested');
  assert.equal(f.accept(), true);
  f.running.delete(101);
  assert.equal(f.launch({ now: f.now + 26000 }), true);
  await assert.rejects(waitForRestart(request), /未在时限内/);
});
