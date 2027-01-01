// node tests/sync-server.test.mjs - /v1/sync: an older copy never replaces a newer one, also with two screens at once.
import assert from 'node:assert/strict';
import { load, mint, objects } from './keyed.mjs';

const { default: cloud, SyncBox } = await load('cloud/src/index.js');
const kv = new Map();
const env = {
  SYNC_KEY: Buffer.alloc(32, 7).toString('base64'),
  SYNC_BOX: objects(SyncBox),
  KV: {
    get: async k => kv.get(k) ?? null,
    put: async (k, v) => void kv.set(k, v),
    delete: async k => void kv.delete(k),
  },
};
const authorization = `Bearer ${await mint({ sub: 'a' })}`;
const call = async (body, auth = authorization) => {
  const r = await cloud.fetch(
    new Request('https://art.lyricdock.losthusky.qzz.io/v1/sync', {
      method: body ? 'PUT' : 'GET',
      headers: { authorization: auth },
      body: body && JSON.stringify(body),
    }),
    env,
    {},
  );
  return { status: r.status, ...(await r.json()) };
};
assert.deepEqual(await call(), { status: 200, v: 0, data: null });
const a = await call({ base: 0, v: 5, data: { settings: { size: 1 } } });
assert.deepEqual(a, { status: 200, v: 5 });
assert.deepEqual(await call(), { status: 200, v: 5, data: { settings: { size: 1 } } });
// written from an older look: refused, with the newer copy to take in
const late = await call({ base: 0, v: 9, data: { settings: { size: 2 } } });
assert.equal(late.status, 409);
assert.deepEqual([late.v, late.data.settings.size], [5, 1]);
// two at the same moment: one is written, the other is told
const two = await Promise.all([1, 2].map(size => call({ base: 5, v: 100 + size, data: { settings: { size } } })));
assert.deepEqual(two.map(r => r.status).sort(), [200, 409]);
const won = (await call()).v;
assert.equal(won, two.find(r => r.status === 200).v);
// a clock that runs behind still moves the version on; an older app without base still saves
assert.equal((await call({ base: won, v: 1, data: {} })).v, won + 1);
assert.equal((await call({ v: 1, data: {} })).v, won + 2);
// encrypted at rest, and another account sees nothing of it
const raw = [...env.SYNC_BOX.all.keys()];
assert.deepEqual(raw, ['sync:a']);
assert.equal((await call(null, `Bearer ${await mint({ sub: 'b' })}`)).v, 0);
assert.equal((await call(null, 'Bearer x.y.z')).status, 401);
assert.equal((await call({ v: 1, data: [] })).status, 400);

// saved before the box existed (KV): read from there, moved with the next save
const key = new TextEncoder().encode('sync:c'),
  iv = new Uint8Array(12).fill(3);
const k = await crypto.subtle.importKey('raw', Buffer.alloc(32, 7), 'AES-GCM', false, ['encrypt']);
const enc = await crypto.subtle.encrypt(
  { name: 'AES-GCM', iv, additionalData: key },
  k,
  new TextEncoder().encode(JSON.stringify({ v: 40, data: { settings: { size: 3 } } })),
);
kv.set('sync:c', new Uint8Array([...iv, ...new Uint8Array(enc)]).buffer);
const c = `Bearer ${await mint({ sub: 'c' })}`;
assert.deepEqual(await call(null, c), { status: 200, v: 40, data: { settings: { size: 3 } } });
assert.equal((await call({ base: 40, v: 41, data: {} }, c)).v, 41);
assert.ok(!kv.has('sync:c'));
assert.deepEqual(await call(null, c), { status: 200, v: 41, data: {} });
console.log('sync-server ok');
