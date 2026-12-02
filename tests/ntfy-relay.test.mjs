// ntfy/src/log.js: the relay keeps ntfy's contract for what LyricDock reads - routes, ?since= replay (app.js resumes
// the update ping from the last id it saw), the 12 h / 50-message log, and the SSE / JSON / raw framing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { KEEP_S, MAX_KEPT, frame, keep, prune, record, route, since } from '../ntfy/src/log.js';

test('keep: only the owner fills storage, and never with "Cache: no"', () => {
  assert.equal(keep(true, null), true);
  assert.equal(keep(true, 'NO'), false);
  assert.equal(keep(false, null), false); // an anonymous publish to an open pairing topic
  assert.equal(keep(false, 'no'), false);
});

test('routes: publish and the four subscribe flavours; ntfy API paths and junk are not topics', () => {
  assert.deepEqual(route('/ld0123456789abcdef01234567'), { topic: 'ld0123456789abcdef01234567', kind: null });
  assert.deepEqual(route('/lyricdock-update-ping-v1/sse'), { topic: 'lyricdock-update-ping-v1', kind: 'sse' });
  for (const k of ['ws', 'json', 'raw']) assert.equal(route(`/t/${k}`).kind, k);
  for (const p of ['/', '/v1/health', '/v1', '/t/x', '/a/b/c', '/bad topic', `/${'a'.repeat(65)}`])
    assert.equal(route(p), null, p);
});

test('since: none = only new, all, unix time inclusive, after an id, an aged-out id = everything kept', () => {
  const list = [100, 200, 300].map(t => ({ ...record('t', 'message', String(t), t * 1000) }));
  assert.deepEqual(since(list, null), []);
  assert.deepEqual(since(list, ''), []);
  assert.equal(since(list, 'all').length, 3);
  assert.deepEqual(
    since(list, '200').map(m => m.message),
    ['200', '300'],
  );
  assert.deepEqual(
    since(list, list[0].id).map(m => m.message),
    ['200', '300'],
  );
  assert.deepEqual(since(list, list[2].id), []);
  assert.equal(since(list, 'gone').length, 3);
});

test('prune: drops messages older than 12 h and keeps the newest 50', () => {
  const now = 1e6;
  const old = record('t', 'message', 'old', (now - KEEP_S - 1) * 1000);
  const fresh = Array.from({ length: MAX_KEPT + 5 }, (_, i) => record('t', 'message', String(i), (now - 10) * 1000));
  const kept = prune([old, ...fresh], now);
  assert.equal(kept.length, MAX_KEPT);
  assert.ok(!kept.includes(old));
  assert.equal(kept.at(-1).message, String(MAX_KEPT + 4));
});

test('frames: SSE messages are plain data events (EventSource.onmessage), others are named; json and raw lines', () => {
  const m = record('t', 'message', 'update');
  assert.equal(frame('sse', m), `data: ${JSON.stringify(m)}\n\n`);
  assert.match(frame('sse', record('t', 'keepalive')), /^event: keepalive\ndata: \{.*\}\n\n$/);
  assert.equal(frame('json', m), `${JSON.stringify(m)}\n`);
  assert.equal(frame('raw', m), 'update\n');
  assert.deepEqual(Object.keys(m).sort(), ['event', 'expires', 'id', 'message', 'time', 'topic']);
  assert.equal(record('t', 'open').message, undefined);
});
