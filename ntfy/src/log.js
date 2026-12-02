// The relay's pure parts - routes, message records, the 12 h replay log - with no Workers APIs, so node can test them
// (tests/ntfy-relay.test.mjs). The Durable Object and the Worker in index.js only move these around.

export const KEEP_S = 12 * 3600; // like ntfy's --cache-duration 12h: a client reconnecting with ?since= gets what it missed
export const MAX_KEPT = 50; // per topic. ponytail: only the update ping is kept (one message a release); raise if a topic needs more
export const MAX_BODY = 64 * 1024; // a sealed WebRTC offer is a few KB; anything far bigger is not LyricDock's

// "/topic" (publish) or "/topic/ws|json|sse|raw" (subscribe) -> { topic, kind }; anything else -> null
export function route(path) {
  const m = /^\/([A-Za-z0-9_-]{1,64})(?:\/(ws|json|sse|raw))?$/.exec(path);
  return m && m[1] !== 'v1' ? { topic: m[1], kind: m[2] || null } : null;
}

const ALPHA = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => ALPHA[b % ALPHA.length]).join('');

// ntfy's JSON message shape: clients read `event`, `message` and `id` (app.js resumes from the last id it saw).
export function record(topic, event, message, now = Date.now()) {
  const time = Math.floor(now / 1000);
  return event === 'message'
    ? { id: rid(), time, expires: time + KEEP_S, event, topic, message }
    : { id: rid(), time, event, topic };
}

// Stored for ?since= replay: only the owner's publishes without "Cache: no" (the update ping). Pairing topics are open
// to anyone, so anything else they could store would be storage a stranger makes us pay for.
export const keep = (isOwner, cache) => isOwner && (cache || '').toLowerCase() !== 'no';

export const prune = (list, nowS) => list.filter(m => m.time > nowS - KEEP_S).slice(-MAX_KEPT);

// ntfy's ?since=: nothing (only new messages), "all", a unix time (seconds), or a message id (the ones after it).
// An id that has aged out returns everything kept, as ntfy does: a missed ping is worth more than a repeated one.
export function since(list, s) {
  if (s == null || s === '') return [];
  if (s === 'all') return list;
  if (/^\d+$/.test(s)) return list.filter(m => m.time >= Number(s));
  const i = list.findIndex(m => m.id === s);
  return i < 0 ? list : list.slice(i + 1);
}

// One record as each subscribe flavour frames it.
export function frame(kind, m) {
  if (kind === 'sse')
    return m.event === 'message'
      ? `data: ${JSON.stringify(m)}\n\n`
      : `event: ${m.event}\ndata: ${JSON.stringify(m)}\n\n`;
  if (kind === 'raw') return m.event === 'message' ? `${m.message}\n` : '\n';
  return `${JSON.stringify(m)}\n`; // json
}
