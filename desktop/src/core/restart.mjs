// GPT-Niang v1.4.0-beta.4 restart guards, adapted for the independent DSH
// companion. Reuse its running supervisor instead of creating a Windows task.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { assertCompanionProgram, assertCompanionData, inside, readJson, resolveNodeHost, samePath, writeJson } from './storage.mjs';
import { claimProgramChange, ownerAlive, terminalPhases } from './update-transaction.mjs';
import { processIdentity, sameProcess } from '../../runtime/process-identity.mjs';

const requestFile = dataDir => inside(dataDir, 'restart-request.json');
const stopNames = ['stop.flag', 'supervisor-stop.flag', 'supervisor-disabled.flag', 'supervisor-pause.json'];
const busyStates = new Set(['checking', 'downloading', 'preparing', 'installing']);
const requestMs = 6000;
const restartMs = 24000;
const stopped = dataDir => stopNames.some(name => fs.existsSync(inside(dataDir, name)));
const fresh = (at, now, duration) => Number.isFinite(at) && at <= now && now - at <= duration;
const sidPattern = /^S-\d-(?:\d+-)+\d+$/;
const commandOptions = { windowsHide: true, encoding: 'utf8', timeout: 2500, maxBuffer: 128 * 1024 };

// Read the live binding only; do not run, stop, register or rewrite the task.
export function readRestartBinding({ root, taskName }, execute = spawnSync) {
  if (!path.isAbsolute(process.env.SystemRoot ?? '')) throw Error('无法确认当前 Windows 用户。');
  const user = execute(path.join(process.env.SystemRoot, 'System32', 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], commandOptions);
  const sid = user.status === 0 && !user.error ? user.stdout.match(/"(S-\d-(?:\d+-)+\d+)"\s*$/)?.[1] : null;
  if (!sid) throw Error('无法确认当前 Windows 用户。');
  const task = execute(inside(root, 'native/DSHDragon.Setup.exe'), ['task-info', taskName], commandOptions);
  if (task.error || task.status !== 0) throw Error('无法核对独立龙娘的守护任务。');
  return { sid, task: JSON.parse(task.stdout.replace(/^\uFEFF/, '')) };
}

function assertWindowsBinding(config, readBinding) {
  const { sid, task } = readBinding(config);
  if (sid !== config.sid) throw Error('重启请求不属于当前 Windows 用户。');
  if (task?.ok !== true || task.exists !== true || ![2, 3, 4].includes(task.state) ||
      (task.sid ?? task.user) !== sid || task.logon !== 3 || task.level !== 0 || task.actions !== 1 ||
      !samePath(task.command, config.launcherPath) || task.arguments !== '--supervise' ||
      !samePath(task.directory, path.dirname(config.launcherPath))) {
    throw Error('独立龙娘的守护任务绑定已改变，未执行重启。');
  }
}

export function restartBlocker(dataDir) {
  if (stopped(dataDir)) return '停止或暂停状态已改变，未执行重启。';
  for (const name of ['javascript-install-journal.json', 'javascript-update-journal.json']) {
    const file = inside(dataDir, name);
    if (fs.existsSync(file) && !terminalPhases.has(readJson(file)?.phase)) return '安装或更新尚未完成，请稍后重启。';
  }
  const updater = readJson(inside(dataDir, 'javascript-update-state.json'));
  if (busyStates.has(updater?.status) || updater?.recoveryPending) return '独立龙娘正在更新，请稍后重启。';
  return null;
}

function installation(root, dataDir) {
  const { pkg, binding } = assertCompanionProgram(root, { dataDir });
  if (binding.candidate || binding.architecture !== 'javascript-electron' || binding.version !== pkg.version ||
      !sidPattern.test(binding.sid ?? '') || binding.taskName !== 'DSH GPT Companion - ' + binding.sid) {
    throw Error('重启仅适用于当前用户的已安装独立龙娘。');
  }
  const data = assertCompanionData(binding.dataDir, { programRoot: root });
  const a = path.relative(root, data), b = path.relative(data, root);
  const outside = rel => rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel);
  if (!outside(a) || !outside(b)) throw Error('程序与个人数据目录不能重叠。');
  const electronPath = inside(root, 'node_modules/electron/dist/electron.exe');
  const launcherPath = inside(data, 'launcher/DSHDragon.Start.exe');
  const launcher = readJson(inside(data, 'launcher/launcher.json'));
  if (!samePath(binding.electronPath, electronPath) || !samePath(binding.launcherPath, launcherPath) ||
      !fs.statSync(electronPath, { throwIfNoEntry: false })?.isFile() || !fs.statSync(launcherPath, { throwIfNoEntry: false })?.isFile() ||
      !samePath(launcher?.appDir, root) || !samePath(launcher?.dataDir, data) || launcher?.sid !== binding.sid) {
    throw Error('独立运行时或启动器绑定不匹配。');
  }
  return { root: path.resolve(root), dataDir: data, version: pkg.version, electronPath, launcherPath,
    nodePath: resolveNodeHost(root, binding.nodePath, electronPath), sid: binding.sid, taskName: binding.taskName };
}

function readRequest(root, dataDir) {
  const file = requestFile(dataDir);
  if (!fs.existsSync(file)) return null;
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > 8192) throw Error('重启请求文件不是有界普通文件。');
  const r = readJson(file);
  if (r?.schema !== 1 || !samePath(r.root, root) || !samePath(r.dataDir, dataDir) ||
      typeof r.version !== 'string' || !/^[a-f0-9-]{36}$/.test(r.nonce ?? '') ||
      !Number.isSafeInteger(r.pid) || r.pid <= 0 || !/^\d+$/.test(r.processStartedTicks ?? '') ||
      !Number.isFinite(r.at) || !['requested', 'accepted', 'done', 'rejected', 'cancelled'].includes(r.phase)) {
    throw Error('重启请求的独立安装身份不匹配。');
  }
  return r;
}

function writeRequest(dataDir, value) {
  writeJson(requestFile(dataDir), value, { backup: false });
  return value;
}

function liveRecord(config, record, inspect, executable = config.electronPath) {
  const identity = inspect(record?.pid);
  return samePath(record?.appDir, config.root) && record.version === config.version &&
    samePath(identity?.path, executable) && sameProcess(record, identity);
}

function readyWidget(config, runtime, inspect, now) {
  return runtime?.architecture === 'javascript-electron' && runtime.candidate !== true &&
    runtime.rendererReady === true && runtime.widget > 0 && fresh(runtime.at, now, 6000) && liveRecord(config, runtime, inspect);
}

function assertSupervisor(config, inspect, now) {
  const record = readJson(inside(config.dataDir, 'supervisor-status.json'));
  if (!fresh(Date.parse(record?.at), now, 10000) || record?.paused !== false || record.taskName !== config.taskName ||
      ![config.electronPath, config.nodePath].some(exe => samePath(record.nodePath, exe) && liveRecord(config, record, inspect, exe))) {
    throw Error('找不到运行中的独立龙娘守护进程，请先正常打开桌宠。');
  }
}

function withChangeLock(dataDir, lock, fn) {
  const release = lock(dataDir);
  if (!release) throw Error('另一个安装、更新或重启正在进行。');
  try { return fn(); } finally { release(); }
}

export function requestRestart(root, { dataDir, now = Date.now(), inspect = processIdentity, lock = claimProgramChange, readBinding = readRestartBinding } = {}) {
  const config = installation(root, dataDir);
  return withChangeLock(config.dataDir, lock, () => {
    const blocker = restartBlocker(config.dataDir);
    if (blocker) throw Error(blocker);
    assertWindowsBinding(config, readBinding);
    const previous = readRequest(root, config.dataDir);
    if (previous?.version === config.version && (
      (previous.phase === 'requested' && fresh(previous.at, now, requestMs)) ||
      (previous.phase === 'accepted' && fresh(previous.acceptedAt, now, restartMs))
    )) return previous;
    assertSupervisor(config, inspect, now);
    const runtime = readJson(inside(config.dataDir, 'runtime.json'));
    if (!readyWidget(config, runtime, inspect, now)) throw Error('找不到已就绪的独立龙娘，请先正常打开桌宠。');
    return writeRequest(config.dataDir, {
      schema: 1, root: config.root, dataDir: config.dataDir, version: config.version, nonce: randomUUID(),
      pid: runtime.pid, processStartedTicks: String(runtime.processStartedTicks), at: now, phase: 'requested',
    });
  });
}

// Called only by the installed widget. A request never kills a PID or stops the supervisor.
export function acceptRestart(root, dataDir, { pid, refusal, now = Date.now(), inspect = processIdentity, lock = claimProgramChange, readBinding = readRestartBinding }) {
  const posted = readRequest(root, dataDir);
  if (posted?.phase !== 'requested' || posted.pid !== pid || !fresh(posted.at, now, requestMs)) return false;
  const config = installation(root, dataDir), identity = inspect(pid);
  if (posted.version !== config.version || !samePath(identity?.path, config.electronPath) || !sameProcess(posted, identity)) return false;
  return withChangeLock(dataDir, lock, () => {
    const current = readRequest(root, dataDir);
    if (current?.nonce !== posted.nonce || current.phase !== 'requested') return false;
    let error = restartBlocker(dataDir) || refusal();
    try {
      if (!error) {
        assertSupervisor(config, inspect, now);
        assertWindowsBinding(config, readBinding);
        error = restartBlocker(dataDir); // Recheck intent after the OS probe.
      }
    } catch (cause) { error = cause.message; }
    if (error) { writeRequest(dataDir, { ...posted, phase: 'rejected', error }); return false; }
    writeRequest(dataDir, { ...posted, phase: 'accepted', acceptedAt: now });
    return true;
  });
}

// The existing supervisor still owns the actual launch and its normal host/desktop rules.
export function restartAllowsLaunch(root, dataDir, { now = Date.now(), inspect = processIdentity, alive = ownerAlive, lock = claimProgramChange } = {}) {
  let posted;
  try { posted = readRequest(root, dataDir); }
  catch { return true; } // No actionable request; do not change ordinary startup.
  if (posted?.phase === 'cancelled') return !stopped(dataDir);
  if (posted?.phase !== 'accepted') return true;
  const config = installation(root, dataDir);
  if (config.version !== posted.version) return true;
  const release = lock(dataDir);
  if (!release) return false; // Another program transaction owns this tick.
  try {
    const r = readRequest(root, dataDir);
    if (r?.nonce !== posted.nonce || r.phase !== 'accepted') return false;
    if (stopped(dataDir)) {
      writeRequest(dataDir, { ...r, phase: 'cancelled', error: '你已停止或暂停独立龙娘，重启已取消。' });
      return false;
    }
    if (restartBlocker(dataDir)) return false;
    if (!fresh(r.acceptedAt, now, restartMs)) {
      writeRequest(dataDir, { ...r, phase: 'rejected', error: '未在时限内确认桌宠重新就绪，请检查跟随窗口状态。' });
      return true; // The original supervisor still owns all normal starts.
    }
    if (alive(r.pid, r.processStartedTicks)) return false;
    const runtime = readJson(inside(dataDir, 'runtime.json'));
    if (runtime?.at >= r.acceptedAt && !sameProcess(r, inspect(runtime.pid)) && readyWidget(config, runtime, inspect, now)) {
      writeRequest(dataDir, { ...r, phase: 'done', completedAt: now });
    }
    return true;
  } finally { release(); }
}

export async function waitForRestart(request, { timeoutMs = requestMs + restartMs + 3000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const current = readRequest(request.root, request.dataDir);
    if (current?.nonce !== request.nonce) throw Error('重启请求已变化，请检查独立龙娘状态。');
    if (current.phase === 'done') return current;
    if (['rejected', 'cancelled'].includes(current.phase)) throw Error(current.error);
    if (stopped(request.dataDir)) throw Error('你已停止或暂停独立龙娘，重启已取消。');
    if (current.phase === 'requested' && !fresh(current.at, Date.now(), requestMs)) break;
    await wait(100);
  }
  throw Error('重启未能在时限内得到确认；没有强制结束任何进程。');
}
