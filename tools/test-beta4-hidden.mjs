// Runs only a verified, unpacked candidate payload in ordinary private TEMP.
// Does not invoke the installer, attach to the running widget or open a visible window.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { inside } from '../desktop/src/core/storage.mjs';
const project = fileURLToPath(new URL('../', import.meta.url));
const name = process.argv[2];
if (process.argv.length !== 3 || !/^beta4-candidate-[a-z0-9-]+$/.test(name ?? '')) throw Error('Supply a Beta.4 candidate directory name under dist');
const shipped = inside(path.join(project, 'dist'), `${name}/dsh-gpt-companion`);
const pins = JSON.parse(fs.readFileSync(inside(shipped, 'integrity.json'))).files;
const temp = path.resolve(os.tmpdir());
const stage = fs.mkdtempSync(path.join(temp, 'beta4-candidate-'));
const data = fs.mkdtempSync(path.join(temp, 'dsh-companion-beta4-hidden-'));
const root = path.join(stage, 'dsh-gpt-companion');
for (const [rel, digest] of Object.entries(pins)) {
  if (/(?:^|\/)(?:installation|settings|auth|runtime|presence)\.json$/i.test(rel)) throw Error('Unexpected personal data in candidate');
  const bytes = fs.readFileSync(inside(shipped, rel));
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw Error('Candidate drift: ' + rel);
  const target = inside(root, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes, { flag: 'wx' });
}
const fixtures = path.join(project, 'desktop/tests/fixtures');
for (const rel of ['beta4-hidden-real.cjs', 'test-safety.cjs']) fs.copyFileSync(path.join(fixtures, rel), path.join(stage, rel), fs.constants.COPYFILE_EXCL);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:OPENAI|ANTHROPIC|DEEPSEEK|DSH|CODEX|GPT_NIANG|ELECTRON|NODE_OPTIONS)|(?:SECRET|PASSWORD|API_KEY|TOKEN|COOKIE|CREDENTIAL)|PROXY$/i.test(key)));
for (const [key, directory] of Object.entries({ HOME: 'profile', USERPROFILE: 'profile', APPDATA: 'appdata', LOCALAPPDATA: 'localappdata', CODEX_HOME: 'codex', DSH_HOME: 'dsh' })) {
  env[key] = path.join(stage, 'fixture-home', directory);
  fs.mkdirSync(env[key], { recursive: true });
}
env.HOMEDRIVE = path.parse(env.USERPROFILE).root.replace(/[\\/]$/, '');
env.HOMEPATH = env.USERPROFILE.slice(env.HOMEDRIVE.length);
env.DSH_COMPANION_HIDDEN_TESTS = '1';
const run = spawnSync(path.join(root, 'node_modules/electron/dist/electron.exe'), [path.join(stage, 'beta4-hidden-real.cjs'), root, data], { env, cwd: root, windowsHide: true, encoding: 'utf8', timeout: 20000 });
if (run.stdout) process.stdout.write(run.stdout);
if (run.stderr) process.stderr.write(run.stderr);
if (run.error) console.error(run.error.message);
let result;
try { result = JSON.parse(run.stdout.trim().split(/\r?\n/).at(-1)); } catch {}
const passed = run.status === 0 && result?.ok === true && result.windows === 5 && result.nativeVisible?.length === 0;
if (passed) {
  for (const [dir, prefix] of [[stage, 'beta4-candidate-'], [data, 'dsh-companion-beta4-hidden-']]) {
    if (path.dirname(dir) !== temp || !path.basename(dir).startsWith(prefix)) throw Error('Unsafe temporary cleanup path');
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
  }
} else console.error(JSON.stringify({ isolatedApp: stage, isolatedData: data, status: run.status }));
process.exitCode = passed ? 0 : (run.status || 1);
