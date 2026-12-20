import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBridgeSnapshot } from './companion-bridge.mjs';
import { atomicJson } from './usage.mjs';

const CATCH_UP_MS = 30_000;
const RECENT_LIMIT = 32;
const TURN_KEY = /^[a-f0-9]{64}:\d{1,16}$/;

export class CompanionCompletionMonitor {
  constructor({ config = {}, stateFile = null, intervalMs = 1000, onNotification = () => {}, now = Date.now } = {}) {
    Object.assign(this, { config, stateFile, intervalMs, onNotification, now });
    this.cursor = null; this.timer = null;
    try {
      if (stateFile && fs.statSync(stateFile).size <= 4096) {
        const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
        const age = this.now() - saved.at;
        if (/^[0-9a-f-]{36}$/i.test(saved.epoch) && /^[0-9a-f-]{36}$/i.test(saved.instanceId) &&
            Number.isSafeInteger(saved.seq) && saved.seq >= 0 && Number.isSafeInteger(saved.at) && age >= 0 && age < 300000) {
          const recent = Array.isArray(saved.recent) ? saved.recent.filter(key => typeof key === 'string' && TURN_KEY.test(key)).slice(-RECENT_LIMIT) : [];
          this.cursor = { epoch: saved.epoch, instanceId: saved.instanceId, seq: saved.seq, at: saved.at, recent };
        }
      }
    } catch {}
  }
  scan() {
    const now = this.now();
    let snapshot;
    try { ({snapshot} = readBridgeSnapshot(this.config, 'completion', now)); }
    catch { return; } // Keep the last valid cursor through a disconnect or a concurrent snapshot write.

    const old = this.cursor;
    const same = old && old.epoch === snapshot.epoch && old.instanceId === snapshot.instanceId;
    if (same && snapshot.seq < old.seq) return;
    const event = snapshot.completion;
    const key = event ? `${event.sessionKey}:${event.turn}` : null;
    const recent = old?.recent ?? [];
    // A new producer/epoch can catch up only on a completion strictly after
    // the last valid poll. At equality we cannot distinguish a baseline event.
    const next = old && event && (same ? event.seq > old.seq : event.completedAt > old.at);
    const fresh = event && event.completedAt <= now + 5000 && now - event.completedAt <= CATCH_UP_MS;
    const notify = next && fresh && !recent.includes(key);
    this.cursor = { epoch: snapshot.epoch, instanceId: snapshot.instanceId, seq: snapshot.seq, at: now,
      recent: key && !recent.includes(key) ? [...recent, key].slice(-RECENT_LIMIT) : recent };
    if (this.stateFile) { try { atomicJson(this.stateFile, this.cursor); } catch {} }
    if (notify) this.onNotification({ type: 'completion', source: 'dsh', sessionId: event.sessionKey,
      turnId: String(event.turn), endedAt: event.completedAt });
  }
  start() { if (this.timer) return; this.scan(); this.timer = setInterval(() => this.scan(), this.intervalMs); this.timer.unref?.(); }
  stop() { clearInterval(this.timer); this.timer = null; }
}
function run() {
  let config = {};
  try { config = JSON.parse(fs.readFileSync(process.argv[3], 'utf8')); } catch {}
  const monitor = new CompanionCompletionMonitor({ config, stateFile: process.argv[2] || null,
    onNotification: event => process.stdout.write(JSON.stringify(event) + '\n') });
  monitor.start(); process.stdin.resume();
  process.stdin.on('end', () => { monitor.stop(); process.exit(0); });
  process.on('SIGTERM', () => { monitor.stop(); process.exit(0); });
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) run();
