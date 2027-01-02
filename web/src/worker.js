// app.lyricdock.losthusky.qzz.io: the web app's files, only for someone signed in with the shared Google sign-in
// (auth.lyricdock.losthusky.qzz.io, ../../auth/sso.js). The manifest and icons stay public: browsers fetch them without cookies.
// sw.js stays public too: an installed app keeps running from its cache after the 14-day session ends, and its update
// check must still work (the page itself goes to sign-in when /turn answers 401, see rtc.js).
import { session, signIn, appUser } from '../../auth/sso.js';
import { icon } from '../../auth/brand.js';
import { find, norm } from './cnlyrics.js';

// Short-lived TURN credentials (Cloudflare Realtime) for rtc.js: signed-in users only, so nobody else relays through
// our quota. Secrets: TURN_KEY_ID, TURN_KEY_TOKEN (Cloudflare dashboard -> Realtime -> TURN).
async function turn(req, env) {
  const no = (status, e) =>
    new Response(JSON.stringify({ error: e }), {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  const me = await session(req, env);
  if (!me) return no(401, 'sign in');
  if (!env.TURN_KEY_ID || !env.TURN_KEY_TOKEN) return no(503, 'TURN not configured');
  // Any Google account can sign in: cap how often one account mints credentials (rtc.js asks every 4 h).
  if (env.TURN_LIMIT && !(await env.TURN_LIMIT.limit({ key: me.email })).success) return no(429, 'slow down');
  const r = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${env.TURN_KEY_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ttl: 6 * 3600 }),
    },
  ).catch(() => null);
  if (!r) return no(502, 'TURN unreachable');
  if (!r.ok) return no(502, `TURN ${r.status}`);
  const { iceServers } = await r.json();
  // Port 53 is blocked by browsers; drop those URLs (Cloudflare's own advice).
  const clean = []
    .concat(iceServers || [])
    .map(s => ({ ...s, urls: [].concat(s.urls).filter(u => !/:53(\?|$)/.test(u)) }))
    .filter(s => s.urls.length);
  return new Response(JSON.stringify({ iceServers: clean }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
  });
}

// Word / syllable-synced lyrics for the web app, so nobody needs their own key: the Spicy Lyrics developer API with
// LyricDock's secret key, kept here (its terms: "running your own server that calls the API and serves results to your
// own users is expected and fine"). Signed-in users only - never a public endpoint (that would be redistribution) - with a
// per-account limit, and an edge cache of 7 days (the terms cap stored data at 30). Secret: SPICY_KEY (sl_sk_...,
// developers.spicylyrics.org -> your application -> secret key). The page credits the source under the lyrics (lyrics.js).
// The phone app calls it too, from its file:// page with its LyricDock app token (account.js): hence CORS, with no
// cookies involved (Bearer only), the same as the cloud's /v1/cover.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, accept',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-max-age': '86400',
};
async function lyrics(req, env, ctx, id) {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const json = (body, status, cache = 'private, no-store') =>
    new Response(body, { status, headers: { 'content-type': 'application/json', 'cache-control': cache, ...CORS } });
  const no = (status, e) => json(JSON.stringify({ error: e }), status);
  if (!/^[A-Za-z0-9]{22}$/.test(id)) return no(400, 'bad id');
  const me = await appUser(req, env); // the phone's Bearer app token, or the web page's session cookie
  if (!me) return no(401, 'sign in');
  if (!env.SPICY_KEY) return no(503, 'lyrics not configured');
  const key = new Request(`https://lyrics.cache.invalid/v1/${id}`),
    hit = await caches.default.match(key);
  if (hit) return json(hit.body, hit.status);
  // by: whose limit it was - the app says "Spicy Lyrics is rate-limiting" only when it is (api.js refused)
  const stop = (status, error, by, retry) => json(JSON.stringify({ error, by, retry }), status);
  if (env.LYRICS_LIMIT && !(await env.LYRICS_LIMIT.limit({ key: me.email || me.sub })).success)
    return stop(429, 'slow down', 'lyricdock', 60);
  // Spicy refused a moment ago: nobody asks again until the time it gave.
  const pause = new Request('https://lyrics.cache.invalid/pause'),
    held = await caches.default.match(pause);
  if (held) {
    const h = await held.json();
    return stop(h.status, h.error, 'spicy', Math.max(1, Math.ceil((h.until - Date.now()) / 1000)));
  }
  const r = await fetch(`https://api.spicylyrics.org/v1/lyrics/${id}`, {
    headers: { authorization: `Bearer ${env.SPICY_KEY}`, accept: 'application/json' },
  }).catch(() => null);
  if (!r) return no(502, 'lyrics unreachable');
  const body = await r.text();
  if ([401, 403, 429, 503].includes(r.status)) {
    let b = {};
    try {
      b = JSON.parse(body)?.Body ?? {};
    } catch {}
    const error = String(b.error ?? 'refused').slice(0, 60),
      asked = +(r.headers.get('retry-after') || r.headers.get('ratelimit-reset')) || 0,
      retry = Math.min(Math.max(asked, 60), 3600),
      status = r.status === 401 ? 403 : r.status; // 401 would read as "sign in to LyricDock"
    // Which limit it was: dashboard -> Workers -> lyricdock-app -> Logs. No song, no account.
    console.warn(
      'spicy refused',
      r.status,
      error,
      String(b.message ?? '').slice(0, 200),
      `limit=${r.headers.get('ratelimit-limit')} retry=${asked}`,
    );
    ctx.waitUntil(
      caches.default.put(
        pause,
        new Response(JSON.stringify({ status, error, until: Date.now() + retry * 1000 }), {
          headers: { 'content-type': 'application/json', 'cache-control': `max-age=${retry}` },
        }),
      ),
    );
    return stop(status, error, 'spicy', retry);
  }
  // Found (7 days) and "no lyrics" (1 day: a sync may get uploaded) are kept; errors and rate limits never are.
  if (r.ok || r.status === 404)
    ctx.waitUntil(
      caches.default.put(
        key,
        new Response(body, {
          status: r.status,
          headers: { 'content-type': 'application/json', 'cache-control': `max-age=${r.ok ? 7 * 86400 : 86400}` },
        }),
      ),
    );
  return json(body, r.status);
}

// /lyrics/find?t=&a=&d=: the song by name from NetEase, QQ Music and Kugou (cnlyrics.js), for the same signed-in users
// and limit as above. Kept 7 days by song (a day when nothing matched).
async function findLyrics(req, env, ctx) {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const out = (body, status = 200) =>
    new Response(body, {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store', ...CORS },
    });
  const q = new URL(req.url).searchParams,
    want = { title: (q.get('t') || '').slice(0, 200), artist: (q.get('a') || '').slice(0, 200), dur: +q.get('d') || 0 };
  if (!norm(want.title) || !norm(want.artist)) return out('{"error":"bad song"}', 400);
  const me = await appUser(req, env);
  if (!me) return out('{"error":"sign in"}', 401);
  const key = new Request(
    `https://lyrics.cache.invalid/find/${encodeURIComponent(`${norm(want.title)}|${norm(want.artist)}|${Math.round(want.dur / 2000)}`)}`,
  );
  const hit = await caches.default.match(key);
  if (hit) return out(hit.body);
  // its own count: these searches used to eat the allowance of /lyrics
  if (env.LYRICS_LIMIT && !(await env.LYRICS_LIMIT.limit({ key: `find:${me.email || me.sub}` })).success)
    return out('{"error":"slow down"}', 429);
  const { found, complete } = await find(want),
    body = JSON.stringify(found);
  // a catalogue that didn't answer: kept 10 minutes only, so its lyrics aren't missed for a week
  const age = !complete ? 600 : found.length ? 7 * 86400 : 86400;
  ctx.waitUntil(caches.default.put(key, new Response(body, { headers: { 'cache-control': `max-age=${age}` } })));
  return out(body);
}

// /lyrics/spotify?q=: Spotify's catalogue search for a song known only by name (phone.js Match picks from the results),
// for screens not signed in to Spotify. Spotify's app-only token (client credentials) - no user involved, no 5-user cap.
// Secrets: SPOTIFY_ID, SPOTIFY_SECRET (developer.spotify.com -> your app -> Settings). Results kept a day.
let spToken = { v: '', exp: 0 };
async function spotifySearch(req, env, ctx) {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const out = (body, status = 200) =>
    new Response(body, {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store', ...CORS },
    });
  const q = (new URL(req.url).searchParams.get('q') || '').slice(0, 300).trim();
  if (!q) return out('{"error":"no query"}', 400);
  const me = await appUser(req, env);
  if (!me) return out('{"error":"sign in"}', 401);
  if (!env.SPOTIFY_ID || !env.SPOTIFY_SECRET) return out('{"error":"search not configured"}', 503);
  const key = new Request(`https://lyrics.cache.invalid/spotify/${encodeURIComponent(q.toLowerCase())}`),
    hit = await caches.default.match(key);
  if (hit) return out(hit.body);
  if (env.LYRICS_LIMIT && !(await env.LYRICS_LIMIT.limit({ key: me.email || me.sub })).success)
    return out('{"error":"slow down"}', 429);
  if (Date.now() > spToken.exp) {
    const t = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        authorization: 'Basic ' + btoa(`${env.SPOTIFY_ID}:${env.SPOTIFY_SECRET}`),
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    })
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!t?.access_token) return out('{"error":"spotify token"}', 502);
    spToken = { v: t.access_token, exp: Date.now() + (t.expires_in - 60) * 1000 };
  }
  const r = await fetch(`https://api.spotify.com/v1/search?type=track&limit=10&q=${encodeURIComponent(q)}`, {
    headers: { authorization: `Bearer ${spToken.v}` },
  }).catch(() => null);
  if (r?.status === 401) spToken.exp = 0; // withdrawn early: the next search asks for a new one
  if (!r?.ok) return out(`{"error":"spotify ${r?.status ?? 'unreachable'}"}`, 502);
  const body = JSON.stringify(
    ((await r.json()).tracks?.items ?? []).map(it => ({
      id: it.id,
      title: it.name,
      artist: (it.artists || []).map(a => a.name).join(', '),
      dur: it.duration_ms,
      art: [...(it.album?.images || [])].sort((a, b) => b.width - a.width)[0]?.url || null,
    })),
  );
  ctx.waitUntil(caches.default.put(key, new Response(body, { headers: { 'cache-control': 'max-age=86400' } })));
  return out(body);
}

// /lyrics/shazam: recognition by sound (listen.js). The page makes the fingerprint (shazam.js) and posts it here; Shazam
// answers no browser, so it goes on from here. (The phone app asks Shazam itself first, ShazamFetch.java; this is its second
// way.) Unofficial: Shazam's own apps' endpoint, no key - it can change or refuse without notice, and it counts requests by
// address, which Cloudflare's customers share: 429 comes back with how long to wait. Only the song comes back, and where in
// it the sample started (offset, seconds). Failures are logged (Workers Logs: "shazam"), without who asked or the sound.
async function shazam(req, env) {
  if (req.method === 'OPTIONS')
    return new Response(null, {
      headers: {
        ...CORS,
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'authorization, content-type',
      },
    });
  const out = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store', ...CORS },
    });
  if (req.method !== 'POST') return out({ error: 'post' }, 405);
  const me = await appUser(req, env);
  if (!me) return out({ error: 'sign in' }, 401);
  const sig = await req.json().catch(() => null);
  if (!/^data:audio\/vnd\.shazam\.sig;base64,[A-Za-z0-9+/=]{100,40000}$/.test(sig?.uri || '') || !(sig.samplems > 0))
    return out({ error: 'bad signature' }, 400);
  // (its own limit: Listen asks all the time, and used up the one the lyrics lookups need)
  const fail = (error, status, wait = 0) => {
    console.warn(
      JSON.stringify({
        at: 'shazam',
        error,
        wait,
        samplems: sig.samplems,
        colo: req.cf?.colo,
        ua: req.headers.get('user-agent'),
      }),
    );
    return out({ error, wait }, status);
  };
  if (env.SHAZAM_LIMIT && !(await env.SHAZAM_LIMIT.limit({ key: me.email || me.sub })).success)
    return fail('slow down', 429, 20);
  let r = await tag(sig);
  if (!r || r.status >= 500) r = await tag(sig); // a hiccup: once more
  if (!r) return fail('shazam unreachable', 502);
  if (r.status === 429) return fail('shazam 429', 429, retryAfter(r));
  if (!r.ok) return fail(`shazam ${r.status}`, 502);
  if (r.status === 204) return out({ found: false });
  const j = await r.json().catch(() => null);
  if (!j) return fail('shazam answered no JSON', 502);
  const t = j.track;
  if (!t) return out({ found: false, retryms: j.retryms ?? null });
  const meta = k => t.sections?.find(s => s.type === 'SONG')?.metadata?.find(m => m.title === k)?.text;
  return out({
    found: true,
    key: t.key,
    title: t.title,
    artist: t.subtitle,
    album: meta('Album') ?? '',
    isrc: t.isrc ?? null,
    art: t.images?.coverarthq || t.images?.coverart || null,
    offset: j.matches?.[0]?.offset ?? 0,
    skew: j.matches?.[0]?.timeskew ?? 0,
  });
}
// Retry-After in seconds: a number, or a date
function retryAfter(r) {
  const h = r.headers.get('retry-after') || '';
  return /^\d+$/.test(h) ? +h : Math.max(0, Math.ceil((Date.parse(h) - Date.now()) / 1000) || 0);
}
// one question to Shazam; null = no answer within 7 s
function tag(sig) {
  const now = Date.now();
  return fetch(
    `https://amp.shazam.com/discovery/v5/en/US/android/-/tag/${crypto.randomUUID().toUpperCase()}/${crypto.randomUUID()}?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&video=v3`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Dalvik/2.1.0 (Linux; U; Android 13; Pixel 7 Build/TQ3A.230805.001)',
        'content-language': 'en_US',
      },
      body: JSON.stringify({
        geolocation: { altitude: 300, latitude: 45, longitude: 2 },
        signature: { samplems: Math.round(sig.samplems), timestamp: now, uri: sig.uri },
        timestamp: now,
        timezone: 'Europe/Paris',
      }),
      signal: AbortSignal.timeout(7000),
    },
  ).catch(() => null);
}

export default {
  async fetch(req, env, ctx) {
    const { pathname } = new URL(req.url);
    const ic = icon(pathname); // /favicon.ico etc. -> /icons/ (public)
    if (ic) return ic;
    if (pathname === '/turn') return turn(req, env);
    if (pathname === '/lyrics/find') return findLyrics(req, env, ctx);
    if (pathname === '/lyrics/spotify') return spotifySearch(req, env, ctx);
    if (pathname === '/lyrics/shazam') return shazam(req, env);
    if (pathname.startsWith('/lyrics/')) return lyrics(req, env, ctx, pathname.slice(8));
    if (
      pathname === '/manifest.webmanifest' ||
      pathname === '/sw.js' ||
      /^\/icons\/[\w.-]+\.(png|svg|ico|webp)$/.test(pathname) ||
      (await session(req, env))
    )
      return env.ASSETS.fetch(req);
    return signIn(req);
  },
};
