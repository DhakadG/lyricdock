// listen.js: asking Shazam (the phone itself, then the server), backing off, following a song. A made-up clock and mic.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = f => fs.readFileSync(new URL(`../android/app/src/main/assets/${f}`, import.meta.url), 'utf8');
const track = (key, title = 'Song ' + key) => ({
  status: 200,
  text: JSON.stringify({ track: { key, title, subtitle: 'Artist' }, matches: [{ offset: 30 }] }),
});

// direct: ShazamFetch's answers in turn (the last one repeats); server: the same for /lyrics/shazam
function world({ direct, server = [], allowed = true, busy = false }) {
  let t = 0;
  const timers = new Set(),
    log = { direct: 0, server: 0, said: [], pings: [], tracks: [], pos: null };
  const next = (list, n) => list[Math.min(n, list.length - 1)];
  const add = (f, ms, every) => {
    const x = { f, at: t + ms, every };
    timers.add(x);
    return x;
  };
  const c = {
    performance: { now: () => t },
    setTimeout: (f, ms = 0) => add(f, ms),
    setInterval: (f, ms) => add(f, ms, ms),
    clearTimeout: x => timers.delete(x),
    clearInterval: x => timers.delete(x),
    addEventListener: (e, f) => (log[e] = f),
    navigator: { mediaDevices: {}, onLine: true },
    document: { visibilityState: 'visible' },
    AbortController,
    atob,
    btoa,
    Settings: { S: { source: 'auto' }, set() {} },
    notice: m => log.said.push(m),
    cloudPing: (e, x) => log.pings.push(x),
    Named: () => ({
      msg: m => (m.type === 'track' ? log.tracks.push(m.title) : (log.pos = m)),
      dur: () => 0,
      app() {},
      onMessage() {},
    }),
    fetch: async () => {
      const [status, body] = next(server, log.server++);
      return { ok: status < 400, status, json: async () => body };
    },
    Dock: {
      earStart: () => allowed && !busy,
      earStop() {},
      micAllowed: () => allowed,
      earLevel: () => JSON.stringify({ rms: 0.1, total: t + 1, age: 0 }),
      earClip: () => '0,' + Buffer.alloc(32000, 7).toString('base64'),
      shazam: id => {
        const a = next(direct, log.direct++);
        if (a) c.setTimeout(() => c.Listen.answer({ id, ...a }), 300);
      },
    },
  };
  c.window = c;
  vm.createContext(c);
  vm.runInContext(src('shazam.js') + src('listen.js'), c);
  const run = async ms => {
    for (const end = t + ms; t < end;) {
      t += 50;
      for (const x of [...timers]) {
        if (!timers.has(x) || x.at > t) continue;
        x.every ? (x.at = t + x.every) : timers.delete(x);
        x.f();
      }
      await new Promise(r => setImmediate(r));
    }
  };
  return { c, log, run, allow: () => (allowed = true), free: () => (busy = false) };
}

test('names the song by asking Shazam from the phone, the server not needed', async () => {
  const w = world({ direct: [track('1')] });
  await w.c.Listen.listen();
  await w.run(6000);
  assert.deepEqual(w.log.tracks, ['Song 1']);
  assert.equal(w.log.server, 0);
  assert.ok(w.log.pos.playing && w.log.pos.pos > 30000);
});

test('the phone gets no answer: the server is asked, and the failure reported once', async () => {
  const w = world({
    direct: [{ status: 403, text: '' }],
    server: [[200, { found: true, key: '2', title: 'Two', artist: 'A', offset: 1 }]],
  });
  await w.c.Listen.listen();
  await w.run(30000);
  assert.deepEqual(w.log.tracks, ['Two']);
  assert.deepEqual(w.log.pings, ['Listen: shazam 403, direct']);
});

test('429: waits as long as asked, the server is not a way around it, then goes on', async () => {
  const w = world({ direct: [{ status: 429, wait: '40', text: '' }, track('3')] });
  await w.c.Listen.listen();
  await w.run(35000);
  assert.equal(w.log.direct, 1);
  assert.equal(w.log.server, 0);
  assert.match(w.log.said.at(-1), /slow down - trying again in 40 s/);
  await w.run(15000);
  assert.deepEqual(w.log.tracks, ['Song 3']);
});

test('an answer that never comes does not stop Listen', async () => {
  const w = world({ direct: [null, track('4')], server: [[502, { error: 'shazam unreachable' }]] });
  await w.c.Listen.listen();
  await w.run(40000);
  assert.deepEqual(w.log.tracks, ['Song 4']);
});

test('another song counts once named twice in a row; one odd answer, or the same song under another key, does not', async () => {
  const w = world({
    direct: [track('5'), track('6'), track('5'), track('6'), track('5'), track('5b', 'Song 5'), track('7'), track('7')],
  });
  await w.c.Listen.listen();
  await w.run(120000);
  assert.deepEqual(w.log.tracks, ['Song 5', 'Song 7']);
});

test('an answer after Stop is dropped', async () => {
  const w = world({ direct: [track('8')] });
  await w.c.Listen.listen();
  await w.run(3750);
  assert.equal(w.log.direct, 1);
  w.c.Listen.stop();
  await w.run(2000);
  assert.deepEqual(w.log.tracks, []);
});

test('starts by itself once the microphone is allowed', async () => {
  const w = world({ direct: [track('9')], allowed: false });
  assert.equal(await w.c.Listen.listen(), false);
  w.allow();
  await w.run(6000);
  assert.deepEqual(w.log.tracks, ['Song 9']);
});

test('a miss between two odd answers: they are not twice in a row', async () => {
  const none = { status: 200, text: '{}' };
  const w = world({ direct: [track('1'), track('2'), none, track('2'), track('1')] });
  await w.c.Listen.listen();
  await w.run(60000);
  assert.deepEqual(w.log.tracks, ['Song 1']);
});

test('the network coming back does not cut a 429 short', async () => {
  const w = world({ direct: [{ status: 429, wait: '40', text: '' }, track('1')] });
  await w.c.Listen.listen();
  await w.run(6000);
  w.log.online();
  await w.run(25000);
  assert.equal(w.log.direct, 1);
});

test('an answer in an unknown shape goes to the server', async () => {
  const w = world({
    direct: [{ status: 200, text: '{"track":{"sections":{}}}' }],
    server: [[200, { found: true, key: '2', title: 'Two', artist: 'A', offset: 1 }]],
  });
  await w.c.Listen.listen();
  await w.run(8000);
  assert.deepEqual(w.log.tracks, ['Two']);
});

test('starts by itself once another app lets go of the microphone, said once', async () => {
  const w = world({ direct: [track('1')], busy: true });
  assert.equal(await w.c.Listen.listen(), false);
  await w.run(5000);
  assert.equal(w.log.said.length, 1);
  w.free();
  await w.run(8000);
  assert.deepEqual(w.log.tracks, ['Song 1']);
});
