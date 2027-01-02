// api.js + worker.js /lyrics: what happens when Spicy Lyrics refuses a request, offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { load, mint } from './keyed.mjs';

const src = fs.readFileSync(new URL('../android/app/src/main/assets/api.js', import.meta.url), 'utf8');
const id = n => String(n).padStart(22, 'a');
function page({ store = {}, apiKey = 'sl_pk_test1234' } = {}) {
  const asked = [],
    notices = [];
  let clock = 1e12;
  const ctx = vm.createContext({
    window: {},
    Settings: { S: { apiKey }, onChange: f => (ctx.changed = f) },
    Dock: { fetchLyrics: i => asked.push(i) },
    Lyrics: { fromSpicy: b => b },
    notice: t => notices.push(t),
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => (store[k] = v) },
    performance: { now: () => clock - 1e12 },
    Date: { now: () => clock },
    setTimeout() {},
  });
  vm.runInContext(src + ';this.Api=Api', ctx);
  return { Api: ctx.Api, ctx, asked, notices, store, pass: ms => (clock += ms) };
}
const say = (p, n, status, extra = {}) => p.Api.onResponse({ id: id(n), status, text: '{}', ...extra });

test('a 429 stops every request until the time Spicy gave, over a restart too', async () => {
  const p = page();
  const a = p.Api.get(id(1));
  say(p, 1, 429, { retry: 300 });
  assert.equal(await a, null);
  assert.equal(await p.Api.get(id(2)), null);
  assert.deepEqual(p.asked, [id(1)]);
  assert.equal(p.notices.length, 1);
  assert.equal(await page({ store: p.store }).Api.get(id(3)), null);
  p.pass(301000);
  p.Api.get(id(2));
  assert.deepEqual(p.asked, [id(1), id(2)]);
});

test('without a time the pause grows, and an answer starts it over', () => {
  const p = page();
  for (const min of [1, 2, 5]) {
    p.Api.get(id(1));
    say(p, 1, 429);
    assert.equal(p.Api.resting(), min * 60000);
    p.pass(min * 60000);
  }
  p.Api.get(id(1));
  say(p, 1, 200, { text: '{"Body":{"x":1}}' });
  p.Api.get(id(2));
  say(p, 2, 429);
  assert.equal(p.Api.resting(), 60000);
});

test("LyricDock's own limit is not blamed on Spicy; a refused key pauses and says so; a new key starts clean", () => {
  const p = page();
  p.Api.get(id(1));
  say(p, 1, 429, { text: '{"error":"slow down","by":"lyricdock","retry":60}' });
  assert.equal(p.notices.length, 0);
  assert.equal(p.Api.resting(), 60000);
  p.pass(60000);
  p.Api.get(id(1));
  say(p, 1, 403, { text: '{"Body":{"error":"approved_only"}}' });
  assert.match(p.notices[0], /not taking requests/);
  assert.equal(p.Api.resting(), 3600000);
  p.ctx.changed('apiKey');
  assert.equal(p.Api.resting(), 0);
});

test('a week-old copy is refreshed, and still shown while Spicy refuses; gone after 28 days', async () => {
  const p = page();
  p.Api.get(id(1));
  say(p, 1, 200, { text: '{"Body":{"x":1}}' });
  p.pass(8 * 864e5);
  const again = p.Api.get(id(1));
  assert.equal(p.asked.length, 2);
  say(p, 1, 429, { retry: 60 });
  assert.equal((await again).x, 1);
  assert.equal((await p.Api.get(id(1))).x, 1);
  p.pass(21 * 864e5);
  say(p, 2, 429, { retry: 60 });
  assert.equal(await p.Api.get(id(1)), null);
});

test('the server asks nothing for anyone while Spicy refuses, and says whose limit it was', async () => {
  const { default: worker } = await load('web/src/worker.js');
  const kept = new Map(),
    waits = [],
    real = { fetch: globalThis.fetch, warn: console.warn };
  let asked = 0,
    allowed = true,
    log = '';
  globalThis.caches = {
    default: {
      match: async r => kept.get(r.url)?.clone(),
      put: async (r, x) => void kept.set(r.url, x),
    },
  };
  globalThis.fetch = async () => {
    asked++;
    return new Response('{"Body":{"error":"rate_limited","message":"too many"}}', {
      status: 429,
      headers: { 'retry-after': '120' },
    });
  };
  console.warn = (...a) => (log = a.join(' '));
  const env = { SPICY_KEY: 'k', LYRICS_LIMIT: { limit: async () => ({ success: allowed }) } },
    headers = { authorization: `Bearer ${await mint({})}` },
    get = async n => {
      const r = await worker.fetch(
        new Request(`https://app.lyricdock.losthusky.qzz.io/lyrics/${id(n)}`, { headers }),
        env,
        { waitUntil: p => waits.push(p) },
      );
      await Promise.all(waits);
      return [r.status, await r.json()];
    };
  try {
    assert.deepEqual(await get(1), [429, { error: 'rate_limited', by: 'spicy', retry: 120 }]);
    assert.match(log, /rate_limited too many/);
    assert.ok(!log.includes(id(1)) && !log.includes('me@gmail.com'));
    const [status, b] = await get(2);
    assert.equal(status, 429);
    assert.ok(b.by === 'spicy' && b.retry > 110);
    assert.equal(asked, 1);
    allowed = false;
    assert.equal((await get(3))[1].by, 'lyricdock');
  } finally {
    globalThis.fetch = real.fetch;
    console.warn = real.warn;
  }
});
