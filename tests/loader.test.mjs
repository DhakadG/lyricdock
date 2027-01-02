// node tests/loader.test.mjs - what the Spicetify loader runs: only a build signed for the version it asked for, and never
// an older one than it has unless someone chose it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ALG = { name: 'ECDSA', namedCurve: 'P-256' },
  SIG = { name: 'ECDSA', hash: 'SHA-256' };
const pair = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
const src = readFileSync(new URL('../extension/lyricdock.js', import.meta.url), 'utf8')
  .replace(/x: '[\w-]{43}'/, `x: '${x}'`)
  .replace(/y: '[\w-]{43}'/, `y: '${y}'`)
  .replace(/await import\(/, 'await ran(');
const sign = async s =>
  Buffer.from(await crypto.subtle.sign(SIG, pair.privateKey, Buffer.from(s))).toString('base64url');

async function start({ version, store = {}, files }) {
  const ls = new Map(Object.entries(store)),
    asked = [];
  let code = null;
  const ctx = {
    crypto,
    Blob,
    TextDecoder,
    Uint8Array,
    atob,
    Promise,
    setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 50)),
    setInterval() {},
    console: { log() {}, error() {} },
    URL: { createObjectURL: b => b },
    ran: async b => (code = await b.text()),
    fetch: async u => {
      asked.push(u);
      if (u.includes('version.json')) return new Response(JSON.stringify(version));
      const f = files[u.replace(/^.*@v/, '').replace('/extension/dock-bridge.js', '')];
      return f == null ? new Response('', { status: 404 }) : new Response(f);
    },
  };
  ctx.window = ctx;
  ctx.localStorage = { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)) };
  await vm.runInNewContext(src, ctx);
  await new Promise(r => setTimeout(r, 120));
  return { code, asked, store: Object.fromEntries(ls) };
}
const old = { '1.8.20': 'old', '1.8.20.sig': await sign('old') };
const good = { '1.9.0': 'new', '1.9.0.sig2': await sign('lyricdock 1.9.0\nnew') };

let r = await start({ version: { version: '1.9.0' }, files: good });
assert.equal(r.code, 'new');
assert.equal(r.store['lyricdock:build-version'], '1.9.0');
const have = r.store;
// an old, properly signed build under a new number
const posed = { '2.0.0': 'old', '2.0.0.sig': await sign('old'), '2.0.0.sig2': await sign('old') };
r = await start({ version: { version: '2.0.0' }, store: have, files: posed });
assert.equal(r.code, 'new'); // the copy it had
assert.equal(r.store['lyricdock:build-version'], '1.9.0');
// the version list goes backwards: stays; picked by hand: goes back; leaving beta: goes back
r = await start({ version: { version: '1.8.20' }, store: have, files: old });
assert.equal(r.code, 'new');
r = await start({ version: { version: '1.9.0' }, store: { ...have, 'lyricdock:pin': '1.8.20' }, files: old });
assert.equal(r.code, 'old');
r = await start({
  version: { version: '1.8.20', beta: '1.9.0' },
  store: { 'lyricdock:channel': 'beta' },
  files: { ...good, ...old },
});
assert.equal(r.code, 'new');
r = await start({
  version: { version: '1.8.20', beta: '1.9.0' },
  store: { ...r.store, 'lyricdock:channel': 'stable' },
  files: { ...good, ...old },
});
assert.equal(r.code, 'old');
// tampered code
r = await start({ version: { version: '1.9.0' }, files: { ...good, '1.9.0': 'evil' } });
assert.equal(r.code, null);
console.log('loader ok');
