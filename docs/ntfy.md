# LyricDock's relay (ntfy.losthusky.qzz.io)

A small **ntfy-compatible** relay on Cloudflare Durable Objects: the part of [ntfy](https://ntfy.sh) that LyricDock
uses, on our own domain. Clients talk to it exactly as they talked to ntfy:

- LyricDock uses it for pairing signals: WebRTC offer/answer between Spotify and the screens, always AES-GCM
  encrypted, and for the update ping;
- scripts can publish and subscribe with `curl` (owner token for anything that isn't a LyricDock topic).

**Why ntfy-compatible:** ntfy.sh's free tier has a **daily message quota per IP**. A home with Spotify, a few docks
and a browser display hit it ("limit reached: daily message quota reached"), so pairing codes were accepted but
nothing connected. A self-hosted ntfy fixed that.

**Why not the real ntfy server any more:** from 2026-10-01 to 2026-12 the official ntfy server ran in a Cloudflare
Container. Docks keep a subscription open, so it never slept and billed memory, disk and CPU around the clock -
the account's only charge above the $5 Workers plan (about $1.20-1.85 a month before tax and rising). The relay does
the same job on Durable Objects, inside the plan's included usage.

## How it works

| File                  | What                                                                                                |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| `ntfy/wrangler.jsonc` | Worker `ntfy`, custom domain, Durable Object `Topic` (migration v2 deletes the old container class) |
| `ntfy/src/index.js`   | the `Topic` Durable Object, the owner gate, and the Worker's routes                                 |
| `ntfy/src/log.js`     | pure parts: routes, message records, the replay log, framing (`tests/ntfy-relay.test.mjs`)          |

- **One Durable Object per topic.** WebSocket subscribers are accepted with the Hibernation API, so a topic with
  idle sockets is billed nothing; a publish wakes it, it sends to every socket, and it sleeps again.
- **Keepalive:** Cloudflare (and carriers, home routers) close a WebSocket that carries nothing for a while, so while
  a topic has sockets open an alarm sends `{"event":"keepalive"}` every 50 s (ntfy sent one every 45 s). The object
  wakes for a moment and sleeps again; with no sockets left, the alarm stops.
- **SSE / JSON / raw streams** are held by the Worker (Workers bill CPU, not wall time), which listens to the topic
  over the same hibernatable WebSocket and passes its events, keepalives included, to the client.
- **Replay (`?since=`):** the owner's publishes without `Cache: no` are kept 12 h (newest 50 per topic) in the topic's
  storage - in practice only the update ping. Pairing signals are sent with `Cache: no`, and anonymous publishes are
  never stored either, so nobody else can fill storage through the open pairing topics.
  `since` takes nothing (only new), `all`, a unix time, or a message id. `?poll=1` returns what is kept and closes.

| Endpoint                     | Does                                                                   |
| ---------------------------- | ---------------------------------------------------------------------- |
| `POST` / `PUT /<topic>`      | publish (body up to 64 KB); answers ntfy's message JSON                |
| `GET /<topic>/ws`            | WebSocket: an `open` event, then `{"event":"message",...}` per publish |
| `GET /<topic>/sse`           | Server-Sent Events (`app.js`'s update ping)                            |
| `GET /<topic>/json` / `/raw` | newline-delimited JSON / message text                                  |
| `GET /v1/health`             | `{"healthy":true}`, no token needed                                    |

Not implemented, because LyricDock never used them: ntfy's web app, phone-app push (Firebase / UnifiedPush),
attachments, users and ACLs, `/v1/stats`. There are no limits on reading or listening: ntfy's limits were the problem
(HTTP 429 for a home behind one IP, see below). Publishing stops at 240 messages a minute per address (`PUBLISH_LIMIT`),
far above what a home sends; the owner's token isn't counted.

### Why rate limits were removed

ntfy limits per visitor IP. With its defaults (60 burst, then 1 per 5 s) one home behind one IP ran dry (seen
2026-10-15: a screen stuck on "Reconnecting…", its topic sockets failing every 3 s, the update-ping SSE refused too):
Spotify dials every paired screen that isn't connected every 10 s, and each screen keeps 2-3 topic sockets plus the
update ping. `rtc.js` still backs off a refused handshake 3 s, 6 s, 12 s … 2 min with jitter
(`tests/rtc-backoff.test.mjs`), which also covers a relay that is briefly down during a deploy.

## Who may use what

Unchanged from the ntfy days (`allowed()` in `ntfy/src/index.js`):

- **Pairing / lobby topics** (`ld`, `ldn`, `lda` + 24 hex: hashes of a pairing code / network / account, see
  `rtc.js`): open, because Spotify and the phone must reach them before anyone signs in. Unguessable, and every
  message is sealed with a key from the pairing code, so the relay only carries noise.
- **The update ping** (`lyricdock-update-ping-v1`): anyone may listen; only the owner may publish.
- **Anything else:** owner token (secret `PUBLISH_TOKEN`): `Authorization: Bearer <token>`, or Basic auth with any
  user name and the token as password.

## Use it

```
curl -H "Authorization: Bearer $env:LYRICDOCK_PUBLISH_TOKEN" -d "Backup finished" https://ntfy.losthusky.qzz.io/my-topic
curl -s -H "Authorization: Bearer $env:LYRICDOCK_PUBLISH_TOKEN" https://ntfy.losthusky.qzz.io/my-topic/json
```

## LyricDock

- **Who uses it:** `rtc.js` (phone + web app) and `extension/dock-bridge.js` (Spotify) put it first in their relay
  list (`LDR`), then the relay chosen in settings. Not ntfy.sh: a third party there could log topic names, which are
  hashes of pairing codes. `app.js` listens for the update ping over SSE; `scripts/ping-update.ps1` sends it.
- **Listening:** displays subscribe on every relay in the list. **Sending:** Spotify rotates its offers across them.

## Operate

| Task        | Command (in `ntfy/`)                                                |
| ----------- | ------------------------------------------------------------------- |
| Test        | `node --test ../tests/ntfy-relay.test.mjs`                          |
| Run locally | `wrangler dev --var PUBLISH_TOKEN:<any>`                            |
| Deploy      | `npx wrangler deploy`                                               |
| Logs        | `npx wrangler tail`                                                 |
| Health      | `curl https://ntfy.losthusky.qzz.io/v1/health` → `{"healthy":true}` |

- **Cost:** Durable Object requests and brief wake-ups. The keepalive alarm is one request per 50 s per topic with
  open sockets, about 52,000 a month each, so a home with a handful of screens (each listening on 2-3 topics, the
  lobbies shared) stays well inside the Workers plan's included 1M requests and 400,000 GB-s a month. Past that,
  requests are $0.15 a million.
- **Offline screens:** each failed dial from Spotify is a subscribe, a publish and a close. Redialling a screen that
  is off every 10 s cost ~15k requests a day per screen (seen 2026-12-11: three such screens, 46k a day), so after 5
  minutes offline `dock-bridge.js` dials once a minute (`tests/redial.test.mjs`).
- **Deploys:** a deploy drops open WebSockets and streams; clients reconnect on their own. Kept messages survive.
