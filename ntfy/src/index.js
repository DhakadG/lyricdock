// ntfy.losthusky.qzz.io: a small ntfy-compatible relay on a Durable Object - the part of ntfy (https://ntfy.sh) that
// LyricDock uses: publish, WebSocket / SSE / JSON / raw subscribe, ?since= replay, /v1/health. It replaced the official
// ntfy server in a Cloudflare Container, which ran around the clock (docks keep a subscription open) and was the
// account's only bill above the Workers plan. Docs: docs/ntfy.md
//
// Cost shape: one Durable Object per topic. Subscribers' WebSockets are hibernatable, so an idle topic is billed
// nothing; it wakes for a publish and sleeps again. SSE / JSON / raw streams are held by the Worker (billed CPU, not
// wall time), which listens to the topic over the same hibernatable WebSocket.
import { DurableObject } from 'cloudflare:workers';
import { same } from '../../auth/sso.js';
import { MAX_BODY, frame, keep, prune, record, route, since } from './log.js';

const KEEPALIVE_MS = 50e3;

export class Topic extends DurableObject {
  // Subscribe: the socket is handed to the runtime (acceptWebSocket), so it stays open while this object sleeps.
  async fetch(req) {
    const topic = new URL(req.url).pathname.split('/')[1];
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [topic]);
    server.send(JSON.stringify(record(topic, 'open')));
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + KEEPALIVE_MS);
    return new Response(null, { status: 101, webSocket: client });
  }
  // Cloudflare (and phone carriers, home routers) drop a WebSocket that carries nothing for a while; ntfy sent a
  // keepalive every 45 s. The alarm runs only while sockets are open, and the object sleeps again between ticks.
  async alarm() {
    const socks = this.ctx.getWebSockets();
    if (!socks.length) return;
    const ka = JSON.stringify(record(this.ctx.getTags(socks[0])[0] || '', 'keepalive'));
    for (const ws of socks)
      try {
        ws.send(ka);
      } catch (e) {}
    await this.ctx.storage.setAlarm(Date.now() + KEEPALIVE_MS);
  }
  // keep: only the owner's publishes without "Cache: no" (the update ping). Pairing signals are live only, and an
  // anonymous publisher can't fill storage.
  async publish(topic, text, keep) {
    const m = record(topic, 'message', text);
    const out = JSON.stringify(m);
    for (const ws of this.ctx.getWebSockets())
      try {
        ws.send(out);
      } catch (e) {} // closing: its client reconnects on its own
    if (keep) await this.ctx.storage.put('kept', prune([...((await this.ctx.storage.get('kept')) || []), m], m.time));
    return m;
  }
  async kept(s) {
    return since(prune((await this.ctx.storage.get('kept')) || [], Math.floor(Date.now() / 1000)), s);
  }
  webSocketMessage() {} // subscribers only listen, as in ntfy
}

// Who may use what. Not a public ntfy: anything that isn't LyricDock's own traffic needs the owner token (secret
// PUBLISH_TOKEN): "Authorization: Bearer <token>" from scripts, or in a browser the password prompt (any user name,
// the token as password). ntfy sits on the apex domain, so it doesn't use LyricDock's sign-in (auth.lyricdock...).
//  - Pairing / lobby topics (ld, ldn, lda + 24 hex: hashes of a pairing code / network / account, see rtc.js): open,
//    because Spotify and the phone must reach them before anyone signs in. Unguessable, and every message is
//    AES-GCM sealed with a key from the pairing code, so the server only relays noise.
//  - The update ping: anyone may listen (every LyricDock does); only the owner / release script may publish.
const APP_TOPIC = /^\/(ld[an]?[0-9a-f]{24})(\/(ws|json|sse|raw))?$/;
const PING = /^\/lyricdock-update-ping-v1(\/(ws|json|sse|raw))?$/;
const subscribing = (req, sub) => !!sub && req.method === 'GET';
const publishing = (req, sub) => !sub && (req.method === 'POST' || req.method === 'PUT');
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT',
  'Access-Control-Allow-Headers': '*',
};
const TYPES = { sse: 'text/event-stream', json: 'application/x-ndjson', raw: 'text/plain' };
const reply = (body, type, status = 200) =>
  new Response(body, { status, headers: { ...CORS, 'content-type': type, 'cache-control': 'no-store' } });

function owner(req, env) {
  const [kind, value = ''] = (req.headers.get('authorization') || '').split(' ');
  let tok = kind === 'Bearer' ? value : '';
  if (kind === 'Basic')
    try {
      tok = atob(value).split(':').slice(1).join(':');
    } catch (e) {} // user:token, the user name ignored
  return !!env.PUBLISH_TOKEN && !!tok && same(tok, env.PUBLISH_TOKEN);
}
function allowed(req, env, path) {
  let m = APP_TOPIC.exec(path);
  if (m) return subscribing(req, m[2]) || publishing(req, m[2]);
  m = PING.exec(path);
  if (m && subscribing(req, m[1])) return true;
  return owner(req, env);
}

// A streamed subscription (sse / json / raw): the open event, what was kept since ?since=, then live messages relayed
// from the topic's WebSocket - including the topic's keepalive ticks, so no proxy drops a quiet stream.
function stream(stub, topic, kind, s) {
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter(),
    enc = new TextEncoder();
  let ws = null;
  const end = () => {
    try {
      ws?.close();
    } catch (e) {}
    w.close().catch(() => {});
  };
  const out = m => w.write(enc.encode(frame(kind, m))).catch(end); // a failed write = the client went away
  w.closed.then(end, end);
  (async () => {
    try {
      ws = (await stub.fetch(`https://topic/${topic}/ws`, { headers: { Upgrade: 'websocket' } })).webSocket;
      ws.accept();
      ws.addEventListener('message', e => out(JSON.parse(e.data))); // open, message, keepalive
      ws.addEventListener('close', end);
      for (const m of await stub.kept(s)) out(m);
    } catch (e) {
      end();
    }
  })();
  return reply(readable, TYPES[kind]);
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(req.url),
      path = url.pathname;
    if (path === '/v1/health') return reply('{"healthy":true}\n', 'application/json');
    if (!allowed(req, env, path))
      return new Response('Owner only', {
        status: 401,
        headers: { 'WWW-Authenticate': 'Basic realm="ntfy owner", charset="UTF-8"', 'cache-control': 'no-store' },
      });
    const r = route(path);
    if (!r)
      return reply(
        'ntfy-compatible relay. POST /<topic> to publish; GET /<topic>/ws|sse|json|raw to subscribe.\n',
        'text/plain',
        path === '/' ? 200 : 404,
      );
    const stub = env.TOPIC.getByName(r.topic);

    if (!r.kind && (req.method === 'POST' || req.method === 'PUT')) {
      if (+req.headers.get('content-length') > MAX_BODY * 4)
        return reply('{"error":"message too large"}\n', 'application/json', 413); // not worth reading
      // Pairing needs a few dozen messages a minute at most. The owner has no limit.
      const own = owner(req, env);
      if (!own && env.PUBLISH_LIMIT) {
        const key = req.headers.get('cf-connecting-ip') || '';
        if (!(await env.PUBLISH_LIMIT.limit({ key })).success)
          return reply('{"error":"slow down"}\n', 'application/json', 429);
      }
      const text = await req.text();
      if (text.length > MAX_BODY) return reply('{"error":"message too large"}\n', 'application/json', 413);
      const m = await stub.publish(r.topic, text, keep(own, req.headers.get('cache')));
      return reply(`${JSON.stringify(m)}\n`, 'application/json');
    }
    if (r.kind === 'ws' && req.method === 'GET') {
      if (req.headers.get('upgrade') !== 'websocket') return reply('Expected a WebSocket\n', 'text/plain', 426);
      return stub.fetch(req);
    }
    if (r.kind && req.method === 'GET') {
      const poll = /^(1|true|yes)$/.test(url.searchParams.get('poll') || '');
      const s = url.searchParams.get('since') ?? (poll ? 'all' : null); // ntfy: a poll without since = everything kept
      if (poll) return reply((await stub.kept(s)).map(m => frame(r.kind, m)).join(''), TYPES[r.kind] || TYPES.json);
      return stream(stub, r.topic, r.kind, s);
    }
    return reply('Method not allowed\n', 'text/plain', 405);
  },
};
