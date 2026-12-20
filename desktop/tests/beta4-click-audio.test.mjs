import test from 'node:test';
import assert from 'node:assert/strict';
import { ClickSequence } from '../ui/click-audio.mjs';
import { ClipPlayer } from '../ui/clip-player.mjs';

function clock() {
  let now = 0, id = 0;
  const timers = new Map();
  return {
    timers,
    now: () => now,
    schedule(fn, delay) { timers.set(++id, { fn, at: now + delay }); return id; },
    cancel(id) { timers.delete(id); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].filter(([, task]) => task.at <= end)
          .sort(([, a], [, b]) => a.at - b.at)[0];
        if (!next) break;
        const [key, { fn, at }] = next;
        now = at;
        timers.delete(key);
        fn();
      }
      now = end;
    },
  };
}

function webAudio(clock) {
  const sources = [], gains = [];
  const context = {
    sources, gains, state: 'running', destination: {}, resumes: 0, closes: 0,
    get currentTime() { return clock.now() / 1000; },
    resume() { this.resumes++; return Promise.resolve(); },
    close() { this.closes++; return Promise.resolve(); },
    async decodeAudioData(bytes) { return { duration: 0.1, id: new Uint8Array(bytes)[0] }; },
    createBufferSource() {
      const source = {
        stops: [], starts: [], disconnected: false,
        connect(target) { this.target = target; return target; },
        start(...args) { this.starts.push(args); },
        stop(...args) { this.stops.push(args); },
        disconnect() { this.disconnected = true; },
        end() { this.onended?.(); },
      };
      sources.push(source);
      return source;
    },
    createGain() {
      const automation = [], node = {
        automation, disconnected: false,
        connect(target) { this.target = target; },
        disconnect() { this.disconnected = true; },
        gain: {
          cancelScheduledValues(...args) { automation.push(['cancel', ...args]); },
          setValueAtTime(...args) { automation.push(['set', ...args]); },
          linearRampToValueAtTime(...args) { automation.push(['linear', ...args]); },
        },
      };
      gains.push(node);
      return node;
    },
  };
  return context;
}

function setup() {
  const time = clock(), context = webAudio(time);
  const player = new ClipPlayer({ context: () => context, ...time });
  const buffers = { press: { duration: 0.1 }, release: {}, 'preview-press': {} };
  const sequence = new ClickSequence({ ...time,
    play: slot => player.play(buffers[slot], 0.5),
    stop: options => player.stop(options),
    available: slot => !!buffers[slot], duration: slot => buffers[slot]?.duration ?? 0,
    enabled: () => true,
  });
  return { time, context, player, sequence, buffers };
}

function assertReleased(source, gain = source.target) {
  assert.equal(source.onended, null);
  assert.equal(source.disconnected, true);
  assert.equal(gain.disconnected, true);
}

test('new clips start synchronously at full gain; tails ramp over 8 ms and cap at two', () => {
  const { time, context, player, sequence } = setup();
  sequence.press();
  time.tick(1);
  sequence.press();
  const [first, second] = context.sources;
  const at = 0.001, end = at + 0.008;
  assert.deepEqual(first.target.automation, [['cancel', at], ['set', 0.5, at], ['linear', 0, end]]);
  assert.deepEqual(first.stops, [[end]]);
  assert.deepEqual(second.starts, [[]]);
  assert.equal(second.target.gain.value, 0.5);
  assert.deepEqual(second.target.automation, []);
  const staleEnded = first.onended;
  for (let i = 0; i < 20; i++) {
    sequence.preview('press');
    assert.equal(player.tails.size, 2);
    assert.equal(time.timers.size, 2);
    assert.deepEqual(context.sources.at(-1).starts, [[]]);
  }
  assert.equal(context.sources.length, 22);
  assertReleased(first);
  assert.deepEqual(first.stops, [[end], []]);
  const active = player.active;
  staleEnded();
  assert.equal(player.active, active);
  assert.deepEqual(first.stops, [[end], []]);
});

test('release keeps press duration plus 60 ms; retrigger cancels rather than queues it', () => {
  const { time, context, sequence, buffers } = setup();
  sequence.press();
  sequence.release();
  time.tick(159);
  assert.equal(context.sources.length, 1);
  time.tick(1);
  assert.equal(context.sources[1].buffer, buffers.release);
  sequence.press();
  sequence.release();
  time.tick(30);
  sequence.press();
  time.tick(200);
  assert.equal(context.sources.length, 4);
  sequence.release(); // held past clip length + 60 ms
  assert.equal(context.sources[4].buffer, buffers.release);
  delete buffers.press;
  sequence.press();
  sequence.release();
  assert.equal(context.sources[5].buffer, buffers.release);
});

test('natural end and fallback both release tails; suspended retrigger drops the old clip', () => {
  const { time, context, player, sequence } = setup();
  sequence.press();
  sequence.press();
  context.sources[0].end();
  assertReleased(context.sources[0]);
  assert.equal(time.timers.size, 0);
  sequence.press();
  context.state = 'suspended';
  sequence.press();
  assertReleased(context.sources[2]);
  assert.equal(context.resumes, 1);
  time.tick(87);
  assert.equal(context.sources[1].disconnected, false);
  time.tick(1);
  assertReleased(context.sources[1]);
  assert.equal(player.tails.size, 0);
  context.sources[3].end();
  assertReleased(context.sources[3]);
  assert.equal(player.active, null);
});

test('immediate stop clears active, tails and pending release; close cannot restart', () => {
  const { time, context, player, sequence, buffers } = setup();
  sequence.press();
  sequence.press();
  sequence.press();
  sequence.release();
  assert.equal(time.timers.size, 3);
  sequence.stop({ immediate: true });
  for (const source of context.sources) assertReleased(source);
  assert.equal(player.active, null);
  assert.equal(player.tails.size, 0);
  assert.equal(time.timers.size, 0);
  time.tick(500);
  assert.equal(context.sources.length, 3);
  sequence.preview('press');
  player.close();
  assertReleased(context.sources[3]);
  player.play(buffers.press, 0.5);
  assert.equal(context.sources.length, 4);
});

test('individual source allocation is cleaned up if gain creation fails', () => {
  const { context, player, buffers } = setup();
  context.createGain = () => { throw new Error('mock allocation failure'); };
  player.play(buffers.press, 0.5);
  assert.equal(context.sources[0].disconnected, true);
  assert.equal(player.active, null);
});

test('widget force-stops only click audio during settings and window changes', async t => {
  const time = clock(), context = webAudio(time);
  const node = () => ({
    style: {}, dataset: {}, classList: { add() {}, toggle() {}, contains: () => false },
    getContext: () => ({ clearRect() {}, drawImage() {}, getImageData: () => ({
      width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 0, 255]),
    }) }),
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 1, bottom: 1, width: 1, height: 1 }),
    clientWidth: 1, clientHeight: 1, naturalWidth: 1, naturalHeight: 1,
    setPointerCapture() {}, setAttribute() {}, removeAttribute() {},
    querySelector: () => node(), querySelectorAll: () => [], unpauseAnimations() {},
  });
  function events(properties) {
    const listeners = new Map();
    return { ...properties,
      addEventListener(name, listener) { listeners.set(name, [...listeners.get(name) ?? [], listener]); },
      emit(name, event) { for (const listener of listeners.get(name) ?? []) listener(event); },
    };
  }
  const nodes = new Map(), handlers = {}, getNode = id => {
    if (!nodes.has(id)) nodes.set(id, node());
    return nodes.get(id);
  };
  const document = events({ getElementById: getNode, body: node(), createElement: node,
    querySelector: () => node(), querySelectorAll: () => [], hidden: false });
  const clips = (data = 'AQ==') => ({ slots: { press: `data:audio/wav;base64,${data}`, release: 'data:audio/wav;base64,Ag==' },
    previewSlots: { press: `data:audio/wav;base64,${data}` } });
  let state = { settings: { soundOn: true, soundVolume: 0.5 }, image: { url: 'test-image' },
    audio: clips(), layout: { girl: {}, tail: {}, tailNear: {}, menu: {}, bubble: {}, mirror: 1 },
    colors: { palette: ['#ffffff'] }, scene: { collapsed: true, preview: false, revision: 0, mode: 'quota' }, quota: { rows: [] },
    visible: true, temporary: false, blocked: false, music: false };
  const window = events({ innerWidth: 378, gpt: {
    onState: fn => { handlers.state = fn; }, onGeometry() {},
    onAudio: fn => { handlers.audio = fn; }, onVoice: fn => { handlers.voice = fn; },
    ready: async () => state, drag() {}, hit() {}, command: async () => {},
  } });
  const globals = { document, window, Path2D: class {}, AudioContext: function () { return context; },
    performance: { now: time.now }, setTimeout: time.schedule, clearTimeout: time.cancel, requestAnimationFrame() {} };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (previous) Object.defineProperty(globalThis, key, previous); else delete globalThis[key]; });
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  await import('../ui/widget.mjs');
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  await flush();
  getNode('girl').onload();
  handlers.voice({ audio: 'data:audio/wav;base64,CQ==' });
  await flush();
  const voice = context.sources[0];
  assert.equal(voice.buffer.id, 9);
  const preview = () => handlers.audio({ preview: 'press' });
  const render = patch => { state = { ...state, ...patch }; handlers.state(state); };
  const verifyStop = action => {
    preview(); preview();
    const clicks = context.sources.slice(-2);
    assert.equal(clicks.every(x => !x.disconnected), true);
    action();
    for (const click of clicks) assertReleased(click);
    assert.equal(time.timers.size, 0);
  };
  verifyStop(() => render({ settings: { soundOn: true, soundVolume: 0.2 } }));
  verifyStop(() => render({ settings: { soundOn: false, soundVolume: 0.2 } }));
  const mutedCount = context.sources.length;
  preview();
  assert.equal(context.sources.length, mutedCount);
  render({ settings: { soundOn: true, soundVolume: 0.2 } });
  verifyStop(() => render({ audio: clips('Aw==') }));
  await flush();
  verifyStop(() => render({ blocked: true }));
  render({ blocked: false });
  verifyStop(() => render({ temporary: true }));
  render({ temporary: false });
  verifyStop(() => render({ visible: false }));
  render({ visible: true });
  verifyStop(() => window.emit('blur'));
  verifyStop(() => { document.hidden = true; document.emit('visibilitychange'); document.hidden = false; });
  const pointer = { pointerId: 1, clientX: 0, clientY: 0, target: getNode('girl'), button: 0 };
  document.emit('pointerdown', pointer);
  document.emit('pointerup', pointer); // Pointer is already gone when the window blurs.
  const press = context.sources.at(-1);
  assert.equal(press.buffer.id, 3);
  assert.equal(time.timers.size, 1);
  window.emit('blur');
  assertReleased(press);
  time.tick(200);
  assert.equal(context.sources.at(-1), press);
  verifyStop(() => window.emit('pagehide', { persisted: true }));
  verifyStop(() => window.emit('pagehide', { persisted: false }));
  const unloadedCount = context.sources.length;
  preview();
  assert.equal(context.sources.length, unloadedCount);
  assert.deepEqual(voice.stops, []);
  assert.equal(voice.disconnected, false);
  assert.equal(context.closes, 0);
});
