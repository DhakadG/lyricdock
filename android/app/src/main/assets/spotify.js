// Standalone source: the phone reads playback straight from the Spotify Web API, for when Spotify is playing
// somewhere without the Spicetify bridge (your phone, a speaker, the web player...). Uses the user's own
// Spotify app (Client ID in settings) with Authorization Code + PKCE - there is no client secret anywhere.
// Emits the same messages as the bridge (track / pos / preload), so everything downstream is shared.
const Web = (() => {
  // Phone: LoginClient.java catches the loopback redirect. Browser: a real page, /callback on the app's own origin.
  const REDIRECT = window.LYRICDOCK_WEB ? `${location.origin}/callback` : 'http://127.0.0.1:8976/callback',
    KEY = 'dock:spotify',
    PENDING = 'dock:spPending';
  const SCOPES =
    'user-read-playback-state user-read-currently-playing user-modify-playback-state user-library-read user-library-modify ' +
    'user-read-recently-played playlist-read-private playlist-read-collaborative';
  // busy: this page load is the return from Spotify's sign-in page (web), so the setup screen waits for the result.
  let tok = {},
    pending = null,
    status = '',
    backoff = 0,
    wait = 5,
    lastDevice = null,
    busy = location.pathname === '/callback',
    wanted = false,
    timer = null,
    cur = null,
    state = {},
    hist = [],
    out = () => {};
  try {
    tok = JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch (e) {}
  // Android: the car (SpotifyApi.java) uses the same sign-in while this page isn't running. Spotify replaces the refresh
  // token on each use, so one refreshed over there comes back here before this copy is used or saved again.
  // Not when this page has since moved to another account (sync.js): that one's sign-in would be lost.
  const takeBack = () => {
    let t = null;
    try {
      t = JSON.parse(window.Dock?.spotifyTake?.() || 'null');
    } catch (e) {}
    if (!t?.refresh || !tok.refresh || t.cid !== tok.cid || (t.uid && tok.uid && t.uid !== tok.uid)) return false;
    tok = { ...tok, refresh: t.refresh, access: t.access, exp: t.exp };
    return true;
  };
  // own: this page just got it from Spotify; otherwise a newer one from the car stays (SpotifyApi.keep).
  const share = own => {
    const { refresh, cid, access, exp, uid } = tok;
    // acct: with the LyricDock sign-in the car can fetch a Spotify sign-in another screen has renewed meanwhile (sync.js rescue)
    const acct = (Settings.S.syncScope !== 'off' && Account.headers().Authorization?.replace('Bearer ', '')) || '';
    try {
      window.Dock?.spotifyKeep?.(JSON.stringify(refresh ? { refresh, cid, access, exp, uid, acct, own: !!own } : {}));
    } catch (e) {}
  };
  const store = own => {
    try {
      localStorage.setItem(KEY, JSON.stringify(tok));
    } catch (e) {}
    share(own);
  };
  const save = own => {
    if (!own) takeBack();
    store(own);
    window.Sync?.push();
  };
  if (tok.refresh) takeBack() ? save() : share(); // a new refresh token goes to the account (sync.js)
  const cid = () => (Settings.S.spClientId || '').trim().toLowerCase();
  const loggedIn = () => !!tok.refresh && tok.cid === cid();
  const b64url = buf =>
    btoa(String.fromCharCode(...new Uint8Array(buf)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  const rand = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  const say = s => {
    status = s;
    Settings.render();
  };

  // ---- auth
  async function login() {
    if (!/^[0-9a-f]{32}$/.test(cid())) return say('Enter your Spotify Client ID first');
    const verifier = rand(48),
      st = rand(12);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    pending = { verifier, state: st };
    try {
      localStorage.setItem(PENDING, JSON.stringify(pending));
    } catch (e) {} // the web sign-in reloads the page
    const q = new URLSearchParams({
      client_id: cid(),
      response_type: 'code',
      redirect_uri: REDIRECT,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      scope: SCOPES,
      state: st,
    });
    say('Signing in…');
    Dock.login('https://accounts.spotify.com/authorize?' + q);
  }

  async function onAuth(m) {
    let p = pending;
    try {
      p ||= JSON.parse(localStorage.getItem(PENDING) || 'null');
      localStorage.removeItem(PENDING);
    } catch (e) {}
    pending = null;
    // Back-navigation (e.g. a trackpad swipe) through Spotify's page lands on /callback again: nothing to do if signed in.
    if (!p && loggedIn()) {
      busy = false;
      return;
    }
    const ok = await finish(m, p);
    if (ok) navigator.storage?.persist?.().catch(() => {}); // Safari would otherwise wipe the sign-in after 7 days unvisited
    busy = false;
    if (ok) {
      window.notice?.(status, 4000);
      kick();
    } else window.Setup?.open('web'); // the error shows where the user signs in, not in a closed settings row
  }
  async function finish(m, p) {
    if (!m.url || !p) return (say('Sign-in cancelled. Try again.'), false);
    const u = new URL(m.url);
    if (u.searchParams.get('state') !== p.state) return (say('Sign-in failed (state mismatch). Try again.'), false);
    const code = u.searchParams.get('code'),
      err = u.searchParams.get('error');
    if (err === 'access_denied') return (say("You cancelled the sign-in on Spotify's page."), false);
    if (!code) return (say(`Sign-in failed: ${err || 'no code'}`), false);
    tok = {}; // a new sign-in may be another account: drop the old one's id and name
    if (
      !(await token({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT,
        client_id: cid(),
        code_verifier: p.verifier,
      }))
    )
      return false;
    // A development-mode Spotify app hands tokens to anyone, then answers 403 for accounts missing from its
    // User Management list. Check now, or the screen would say "Signed in" and never show a song.
    const r = await api('GET', '/me');
    if (r?.status === 403) {
      tok = {};
      save();
      return (
        say(
          "Spotify refused this account for that Client ID. The app's owner must add the email of THIS Spotify account under User Management in the developer dashboard (max 5 people).",
        ),
        false
      );
    }
    if (r?.json?.id) {
      tok.uid = r.json.id;
      tok.name = r.json.display_name || r.json.id;
      save();
    } // uid: account auto-pairing
    say(`Signed in${tok.name ? ` as ${tok.name}` : ''}`);
    return true;
  }

  // A request that never answers would hold up every command after it.
  const timed = (url, o, ms) => {
    const c = new AbortController(); // (AbortSignal.timeout needs Chrome 103)
    setTimeout(() => c.abort(), ms); // the answer's body counts too; once that is read this does nothing
    return fetch(url, { ...o, signal: c.signal }).catch(() => null);
  };

  async function token(params) {
    const r = await timed(
      'https://accounts.spotify.com/api/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params),
      },
      15000,
    );
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) {
      // Another screen on this LyricDock account used the refresh token (Spotify replaces it on each use): take theirs.
      if (j.error === 'invalid_grant' && params.grant_type === 'refresh_token') {
        if (takeBack()) return (save(true), true); // the car did, a moment ago
        const t = await window.Sync?.rescue(params.refresh_token);
        if (t) {
          tok = { ...tok, ...t, access: null, exp: 0 };
          save();
          return token({ ...params, refresh_token: t.refresh });
        }
      }
      if (j.error === 'invalid_grant' || j.error === 'invalid_client') {
        tok = {};
        save();
      }
      say(`Spotify: ${j.error_description || j.error || (r ? r.status : 'offline')}`);
      return false;
    }
    tok = {
      ...tok,
      cid: cid(),
      access: j.access_token,
      refresh: j.refresh_token || tok.refresh,
      exp: Date.now() + (j.expires_in - 60) * 1000,
      scope: j.scope || tok.scope,
    };
    save(true);
    return true;
  }

  // One refresh at a time: parallel calls share it. Two refreshes with the same token race, and the loser's
  // invalid_grant would sign the user out.
  let refreshing = null;
  // The miniplayer (mini.js) is a second copy of this screen: it borrows the main copy's token and never refreshes it,
  // or the two would race each other's refresh token.
  const fresh = async () =>
    window.LYRICDOCK_MINI
      ? (() => {
          try {
            tok = JSON.parse(localStorage.getItem(KEY) || '{}');
          } catch (e) {}
          return !!tok.access && Date.now() < tok.exp;
        })()
      : (tok.access && Date.now() < tok.exp) ||
        (takeBack() && (save(true), Date.now() < tok.exp)) ||
        (loggedIn() &&
          (refreshing ??= token({ grant_type: 'refresh_token', refresh_token: tok.refresh, client_id: cid() }).finally(
            () => {
              refreshing = null;
            },
          )));

  function logout() {
    tok = {};
    save();
    cur = null;
    state = {};
    try {
      localStorage.removeItem('dock:linked');
    } catch (e) {} // signed out = not set up: the setup screen comes back
    window.forgetLists?.(); // the next account must not see this one's playlists
    say('Signed out');
  }

  async function api(method, path, body, again) {
    if (Date.now() < backoff || !(await fresh())) return null;
    const t0 = performance.now();
    const r = await timed(
      'https://api.spotify.com/v1' + path,
      {
        method,
        headers: { Authorization: 'Bearer ' + tok.access, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      },
      8000,
    );
    if (!r) return null;
    const rtt = performance.now() - t0;
    if (r.status === 401) {
      tok.exp = 0; // ended early: a new one, and the same question once more
      return again ? null : api(method, path, body, true);
    }
    // Retry-After may be unreadable cross-origin: then back off 10 s, 20 s ... 5 min while it keeps refusing.
    if (r.status === 429) {
      backoff = Date.now() + (+r.headers.get('Retry-After') || (wait = Math.min(300, wait * 2))) * 1000;
      return null;
    }
    wait = 5;
    if (r.status === 204) return { status: 204, rtt };
    return { status: r.status, json: await r.json().catch(() => null), rtt };
  }

  // ---- playback
  const idOf = it => it.id || it.uri; // files of your own have no id
  const info = it => ({
    id: idOf(it),
    uri: it.uri,
    title: it.name,
    artist: (it.artists || []).map(a => a.name).join(', '),
    a1: it.artists?.[0]?.name,
    album: it.album?.name,
    year: (it.album?.release_date || '').slice(0, 4),
    artistId: it.artists?.[0]?.id,
    art: [...(it.album?.images || [])].sort((a, b) => b.width - a.width)[0]?.url || null,
    dur: it.duration_ms,
  });

  function direction(id) {
    if (hist.length > 1 && hist[hist.length - 2] === id) {
      hist.pop();
      return -1;
    }
    if (hist[hist.length - 1] !== id) hist = [...hist, id].slice(-50);
    return 1;
  }

  // Poll every second while playing (3s paused, 5-10s idle). Position = progress + half the round trip.
  let pollGen = 0,
    unanswered = 0,
    dueAt = 0,
    askAt = 0, // until then this phone's own player says where the song is
    told = null; // the last answer's device, volume, shuffle...
  async function poll() {
    clearTimeout(timer);
    if (!wanted || !loggedIn()) return;
    const my = ++pollGen; // a kick() while this one waits starts a newer poll: only the newest re-arms the timer
    // The account plays what Spotify on this very phone plays: its player knows the position better than the network, and for
    // nothing. Spotify is then asked for the rest four times a minute instead of sixty.
    const here = cur && state.playing && Date.now() < askAt && window.phoneSong?.();
    if (here && here.id === cur.id) {
      Object.assign(state, { pos: here.pos, posAt: performance.now() });
      out({ type: 'pos', ...told, pos: here.pos, playing: true, dur: cur.dur, liked: cur.liked });
      const ms = document.hidden ? 3000 : 1000;
      timer = setTimeout(poll, ms);
      dueAt = Date.now() + ms;
      return;
    }
    dueAt = Date.now() + 10000; // in flight
    const r = await api('GET', '/me/player');
    // No answer: a blink of the network is over in a second or two, a longer one is asked about less and less often.
    unanswered = r ? 0 : unanswered + 1;
    let delay = Math.min(10000, Math.max(backoff - Date.now(), 1000 * 2 ** unanswered));
    const s = r?.json,
      it = s?.item;
    if (r?.status === 200 && it?.type === 'track') {
      // iPhones (and some speakers) set their own volume: supports_volume false = no slider (Spotify refuses the change).
      const vol = s.device?.supports_volume === false ? undefined : s.device?.volume_percent;
      if (s.device?.id) lastDevice = s.device.id; // to wake it again when Spotify drops it as the active device
      state = {
        playing: s.is_playing,
        device: s.device?.name,
        dtype: s.device?.type,
        volume: vol,
        pos: s.progress_ms,
        posAt: performance.now(),
        shuffle: s.shuffle_state,
        repeat: { off: 0, context: 1, track: 2 }[s.repeat_state] ?? 0,
      };
      if (idOf(it) !== cur?.id) newTrack(it);
      out({
        type: 'pos',
        pos: s.progress_ms + (s.is_playing ? r.rtt / 2 : 0),
        playing: s.is_playing,
        dur: it.duration_ms,
        liked: cur.liked,
        ...(told = {
          volume: state.volume,
          device: state.device,
          dtype: state.dtype,
          shuffle: state.shuffle,
          repeat: state.repeat,
        }),
      });
      askAt = Date.now() + (document.hidden ? 60000 : 15000);
      delay = s.is_playing ? 1000 : 3000;
      // Nobody looks (another app in front, the screen off): four seconds apart, but on time for the next song. The clock
      // and the lyrics on the lock screen run on their own in between.
      if (document.hidden && s.is_playing) delay = Math.max(1000, Math.min(4000, it.duration_ms - s.progress_ms + 400));
    } else if (r) {
      state = { playing: false };
      delay = 5000;
    }
    if (wanted && my === pollGen) {
      timer = setTimeout(poll, delay);
      dueAt = Date.now() + delay;
    }
  }
  const kick = (ms = 0) => {
    clearTimeout(timer);
    askAt = 0;
    timer = setTimeout(poll, ms);
    dueAt = Date.now() + ms;
  };

  addEventListener('online', () => wanted && kick());
  document.addEventListener('visibilitychange', () => !document.hidden && wanted && kick());

  // Spotify's queue trails a song change by a moment: asked too early it is still the old song's, and its "next" is the
  // song now playing. Only the answer that belongs to t counts.
  async function queueFor(t) {
    for (const wait of [0, 900, 1800]) {
      if (wait) await new Promise(res => setTimeout(res, wait));
      if (cur !== t) return null;
      const j = (await api('GET', '/me/player/queue'))?.json;
      if (j && (!j.currently_playing || idOf(j.currently_playing) === t.id)) return j;
    }
    return null;
  }

  async function newTrack(it) {
    cur = { ...info(it), liked: undefined };
    const t = cur;
    out({ type: 'track', ...t, dir: direction(t.id), lyrics: null });
    out({ type: 'album', id: t.id, album: t.album, year: t.year });
    api('GET', '/me/library/contains?uris=' + encodeURIComponent(t.uri)).then(r => {
      if (Array.isArray(r?.json)) t.liked = !!r.json[0];
    });
    if (t.artistId)
      api('GET', '/artists/' + t.artistId).then(r => {
        // for the 'Artist image' background
        const img = [...(r?.json?.images || [])].sort((a, b) => b.width - a.width)[0]?.url;
        if (img) out({ type: 'artist', id: t.id, img });
      });
    // Lyrics (the Spicy API if a key is set, else LRCLIB) and the next song, side by side: a slow lyrics site must not
    // hold up the preload. The next song's lyrics are fetched now too, so a skip shows them at once.
    const lyrics = async s => (Api.enabled() ? await Api.get(s.id) : null) ?? (await Lrclib.get(s));
    lyrics(t)
      .then(l => l && cur === t && out({ type: 'track', ...t, lyrics: l }))
      .catch(() => {});
    const q = await queueFor(t);
    const n = q?.queue?.find(x => x?.type === 'track');
    if (!n || cur !== t) return;
    const ni = info(n);
    out({ type: 'preload', ...ni, after: t.uri, lyrics: null });
    const nl = await lyrics(ni);
    if (nl && cur === t) out({ type: 'preload', ...ni, after: t.uri, lyrics: nl });
  }

  // ---- controls (Premium). Poll right after so the screen follows immediately.
  // Spotify's refusals used to vanish: a Free account (403 PREMIUM_REQUIRED) or an iPhone's volume looked like dead buttons.
  // They're shown now, and logged anonymously (command + status + reason, nothing else) for the dashboard.
  const refusal = r => {
    const e = r.json?.error || {},
      reason = e.reason || '';
    return reason === 'PREMIUM_REQUIRED'
      ? 'Spotify only lets Premium accounts be controlled from other apps - this account can be followed, not controlled'
      : reason === 'NO_ACTIVE_DEVICE' || r.status === 404
        ? 'No active Spotify device - press play in Spotify first'
        : reason === 'VOLUME_CONTROL_DISALLOW'
          ? 'This device sets its own volume (iPhones do) - change it there'
          : // An iPhone / iPad whose Spotify lost the sound to another app (a call, a video) won't start again from the background.
            r.status === 403 && /^(Smartphone|Tablet)$/.test(state.dtype || '')
            ? `${state.device || 'That device'} won't start playing from the background - press play in Spotify there once`
            : `Spotify refused that (${r.status}${e.message ? `: ${e.message}` : ''})`;
  };
  // Spotify runs player requests in no particular order when they overlap: these wait for the one before to be answered.
  const ORDERED = new Set(['next', 'prev', 'seek', 'toggle']);
  let line = Promise.resolve(),
    inLine = 0,
    askName = 0,
    refused = 0; // a refused command calls off the skips already waiting behind it: they would land anywhere
  const control = (cmd, arg) => {
    if (!ORDERED.has(cmd)) return run(cmd, arg);
    inLine++;
    const was = refused,
      skip = cmd === 'next' || cmd === 'prev';
    return (line = line
      .then(() => (skip && was !== refused ? null : run(cmd, arg)))
      .catch(() => {})
      .finally(() => {
        if (!--inLine) kick(250); // one look once the whole burst is through, not at every song it passes
      }));
  };
  // How far into the song Spotify is, by the last poll.
  const played = () => (state.pos ?? 0) + (state.playing ? performance.now() - (state.posAt ?? 0) : 0);
  async function run(cmd, arg, retried) {
    if (!loggedIn()) return window.notice?.('Not signed in to Spotify - Settings → Music');
    let r = null;
    // toggle / shuffle / like flip the known state before the request: two quick taps used to both read the last poll
    // and send the same request twice (pause, pause). A failure or the next poll puts the real state back.
    if (cmd === 'toggle')
      r = await api('PUT', (state.playing = !state.playing) ? '/me/player/play' : '/me/player/pause');
    else if (cmd === 'next') r = await api('POST', '/me/player/next');
    else if (cmd === 'prev') {
      // Late in a song "previous" means its start; a swipe back (hard) means the song before. Rewound first, so it is that
      // whether or not the device restarts a song it is well into.
      const late = played() > 3000;
      if (late) r = await api('PUT', '/me/player/seek?position_ms=0');
      if (late && r?.status < 300) state = { ...state, pos: 0, posAt: performance.now() };
      if (!late || (arg?.hard && r?.status < 300)) r = await api('POST', '/me/player/previous');
    } else if (cmd === 'seek') r = await api('PUT', `/me/player/seek?position_ms=${Math.max(0, Math.round(arg))}`);
    else if (cmd === 'volume')
      r = await api('PUT', `/me/player/volume?volume_percent=${Math.max(0, Math.min(100, Math.round(arg)))}`);
    else if (cmd === 'shuffle') r = await api('PUT', `/me/player/shuffle?state=${(state.shuffle = !state.shuffle)}`);
    else if (cmd === 'repeat')
      r = await api(
        'PUT',
        `/me/player/repeat?state=${['off', 'context', 'track'][Number.isFinite(arg) ? arg % 3 : ((state.repeat || 0) + 1) % 3]}`,
      );
    else if (cmd === 'play' && arg?.uri) {
      if (arg.shuffle) await api('PUT', '/me/player/shuffle?state=true');
      r = await api(
        'PUT',
        '/me/player/play' + (/^[\w-]{1,64}$/.test(arg.device || '') ? `?device_id=${arg.device}` : ''),
        /^spotify:(playlist|album|artist|show|collection)/.test(arg.uri)
          ? { context_uri: arg.uri }
          : arg.ctx && !/^spotify:collection/.test(arg.ctx)
            ? { context_uri: arg.ctx, offset: { uri: arg.uri } }
            : { uris: [arg.uri] },
      );
    } else if (cmd === 'device' && /^[\w-]{1,64}$/.test(arg?.id || ''))
      r = await api('PUT', '/me/player', { device_ids: [arg.id], play: true });
    else if (cmd === 'devVolume' && /^[\w-]{1,64}$/.test(arg?.id || '') && Number.isFinite(arg?.vol))
      r = await api(
        'PUT',
        `/me/player/volume?volume_percent=${Math.max(0, Math.min(100, Math.round(arg.vol)))}&device_id=${arg.id}`,
      );
    else if (cmd === 'heart' && cur) {
      const t = cur,
        like = (t.liked = !t.liked);
      r = await api(like ? 'PUT' : 'DELETE', '/me/library?uris=' + encodeURIComponent(t.uri));
      if (!r || r.status >= 300) t.liked = !like;
    }
    // Playing a song (search, library) with no device active: the one playing, else a phone / any one Spotify lists; with
    // none at all, this phone's Spotify app is opened on the song (Dock.openSpotify) and used once it shows up.
    if (cmd === 'play' && arg?.uri && r?.status === 404 && !retried) {
      const pick = async () => {
        const ds = ((await api('GET', '/me/player/devices'))?.json?.devices || []).filter(d => !d.is_restricted);
        return ds.find(d => d.is_active) || ds.find(d => d.type === 'Smartphone') || ds[0];
      };
      let dev = await pick();
      if (!dev && window.Dock?.openSpotify?.(arg.uri)) {
        window.notice?.('Opening Spotify…', 4000);
        for (let i = 0; i < 10 && !dev; i++) {
          await new Promise(res => setTimeout(res, 1000));
          dev = await pick();
        }
        window.Dock?.toFront?.();
      }
      if (dev) return run(cmd, { ...arg, device: dev.id }, true);
    }
    // An idle iPhone stops being Spotify's active device (404): hand playback back to it once, then try again.
    if (r?.status === 404 && lastDevice && !retried && cmd !== 'heart' && cmd !== 'device' && cmd !== 'devVolume') {
      const t = await api('PUT', '/me/player', { device_ids: [lastDevice] });
      if (t && t.status < 300) {
        if (cmd === 'toggle') state.playing = !state.playing;
        else if (cmd === 'shuffle') state.shuffle = !state.shuffle; // the retry flips it again
        await new Promise(res => setTimeout(res, 400));
        return run(cmd, arg, true);
      }
    }
    const failed = (r && r.status >= 400) || (!r && Date.now() < backoff);
    if (r && r.status >= 400) {
      window.notice?.(refusal(r), 6000);
      window.cloudPing?.('control-fail', `${cmd} ${r.status} ${r.json?.error?.reason || ''}`);
    } else if (failed)
      window.notice?.(`Spotify is rate-limiting this app - try again in ${Math.ceil((backoff - Date.now()) / 1000)} s`);
    if (failed) refused++;
    if (failed) window.controlFailed?.(); // the screen already showed the change: undo it
    if (failed || !ORDERED.has(cmd)) kick(failed ? 0 : 250);
  }

  function setWanted(w) {
    if (window.LYRICDOCK_MINI) return; // the miniplayer is fed by the main copy (mini.js)
    if (w === wanted) return;
    wanted = w;
    if (w) kick();
    else clearTimeout(timer);
  }

  // Lists for the phone's slide-over panel (friend activity isn't in the public Web API).
  const small = im =>
    [...(im || [])].sort((a, b) => (a.width || 0) - (b.width || 0)).find(i => (i.width || 300) >= 64)?.url ||
    im?.[0]?.url ||
    '';
  const trk = (t, art) =>
    t && {
      uri: t.uri,
      title: t.name,
      sub: (t.artists || []).map(a => a.name).join(', '),
      art: art ?? small(t.album?.images),
      dur: t.duration_ms,
    };
  const box = (uri, title, sub, art, round) => ({ uri, title, sub, art, box: true, round });
  async function liked(items) {
    const uris = items
      .filter(x => /^spotify:track:/.test(x.uri))
      .map(x => x.uri)
      .slice(0, 40);
    if (!uris.length) return items;
    const r = await api('GET', '/me/library/contains?uris=' + encodeURIComponent(uris.join(',')));
    if (!Array.isArray(r?.json)) return items;
    const set = new Set(uris.filter((u, i) => r.json[i]));
    return items.map(x => ({ ...x, liked: set.has(x.uri) || x.liked }));
  }
  // Browse a playlist / album / artist / Liked Songs (Web API). Since December 2026 Spotify
  // opens other people's playlists to small developer apps again; some of its own still refuse.
  const NO_ANSWER = "Spotify didn't answer. Check the connection and try again.";
  // Sign-ins from before a permission was asked for don't have it: only signing in again gets it.
  const AGAIN =
    'Your Spotify sign-in is from before LyricDock asked for this. Sign out and in again in Settings → Music.';
  const why = (r, ...scopes) =>
    r?.status === 403 || (r?.status === 401 && scopes.length)
      ? scopes.length && !scopes.every(s => (tok.scope || '').split(' ').includes(s))
        ? AGAIN
        : "Spotify doesn't let this account see that."
      : r?.status === 404
        ? "Spotify can't find that any more."
        : NO_ANSWER;
  // Every page of a list, up to `max` rows (Spotify gives 50 at a time).
  async function pages(path, max) {
    const at = o => `${path}${path.includes('?') ? '&' : '?'}limit=50&offset=${o}`;
    const first = await api('GET', at(0));
    if (!first?.json?.items) return { r: first, items: [] };
    const total = Math.min(max, first.json.total ?? 0),
      items = [...first.json.items];
    for (let o = 50; o < total; o += 50) {
      const r = await api('GET', at(o));
      if (!r?.json?.items?.length) break;
      items.push(...r.json.items);
    }
    return { r: first, items, total: first.json.total };
  }
  async function browse(uri) {
    const [, type, id] = uri.split(':');
    if (type === 'collection') {
      const { r, items: all } = await pages('/me/tracks', 200);
      if (!r?.json?.items) return { items: [], error: why(r, 'user-library-read') };
      const items = all.filter(x => x?.track).map(x => ({ ...trk(x.track), liked: true }));
      return {
        head: { uri, title: 'Liked Songs', sub: `${r.json.total ?? items.length} songs`, art: 'liked' },
        ctx: uri,
        items,
      };
    }
    if (type === 'playlist') {
      const [m, r] = await Promise.all([
        api('GET', `/playlists/${id}?fields=name,images,owner(display_name)`),
        pages(`/playlists/${id}/items`, 300), // (was /tracks until Spotify's February 2026 change)
      ]);
      if (!r.r?.json?.items) return { items: [], error: why(r.r, 'playlist-read-private') };
      return {
        head: {
          uri,
          title: m?.json?.name,
          sub: [m?.json?.owner?.display_name, `${r.total ?? r.items.length} songs`].filter(Boolean).join(' · '),
          art: small(m?.json?.images),
        },
        ctx: uri,
        items: await liked(r.items.map(x => trk(x?.item || x?.track)).filter(x => x?.uri)),
      };
    }
    if (type === 'album') {
      const a = (await api('GET', `/albums/${id}`))?.json,
        art = small(a?.images);
      if (!a?.name) return { items: [], error: NO_ANSWER };
      return {
        head: {
          uri,
          title: a?.name,
          sub: [(a?.artists || []).map(x => x.name).join(', '), (a?.release_date || '').slice(0, 4)]
            .filter(Boolean)
            .join(' · '),
          art,
        },
        ctx: uri,
        items: await liked((a?.tracks?.items || []).map(t => trk(t, art))),
      };
    }
    if (type === 'artist') {
      const [a, al] = await Promise.all([api('GET', `/artists/${id}`), api('GET', `/artists/${id}/albums`)]);
      if (!a?.json?.name) return { items: [], error: why(a) };
      // (Spotify took an artist's top tracks away in February 2026: the best matches for the name are close to them.)
      const t = await api(
        'GET',
        `/search?type=track&limit=10&q=${encodeURIComponent(`artist:"${a.json.name.replace(/"/g, '')}"`)}`,
      );
      return {
        head: { uri, title: a?.json?.name, sub: 'Artist', art: small(a?.json?.images), round: true },
        ctx: uri,
        items: await liked([
          ...(t?.json?.tracks?.items || [])
            .filter(x => x?.artists?.some(y => y.id === id))
            .map(x => ({ ...trk(x), section: 'Popular' })),
          ...(al?.json?.items || []).map(x => ({
            ...box(x.uri, x.name, [x.album_type, (x.release_date || '').slice(0, 4)].join(' · '), small(x.images)),
            section: 'Releases',
          })),
        ]),
      };
    }
    return { items: [], error: 'Not browsable' };
  }
  async function search(q) {
    const r = (await api('GET', `/search?q=${encodeURIComponent(q)}&type=track,artist,album,playlist&limit=8`))?.json;
    if (!r) return { items: [], error: NO_ANSWER };
    return {
      items: await liked([
        ...(r.tracks?.items || []).map(t => ({ ...trk(t), section: 'Songs' })),
        ...(r.artists?.items || []).map(a => ({
          ...box(a.uri, a.name, 'Artist', small(a.images), true),
          section: 'Artists',
        })),
        ...(r.albums?.items || []).map(a => ({
          ...box(a.uri, a.name, `Album · ${a.artists.map(x => x.name).join(', ')}`, small(a.images)),
          section: 'Albums',
        })),
        ...(r.playlists?.items || []).filter(Boolean).map(p => ({
          ...box(p.uri, p.name, `Playlist · ${p.owner?.display_name || ''}`, small(p.images)),
          section: 'Playlists',
        })),
      ]),
    };
  }
  // Row actions. The Web API can add to the queue but not remove or reorder it.
  async function act(cmd, uri) {
    if (!loggedIn()) return { ok: false, error: 'not signed in' };
    let r = null;
    if (cmd === 'queueAdd') r = await api('POST', `/me/player/queue?uri=${encodeURIComponent(uri)}`);
    else if (cmd === 'like' || cmd === 'unlike')
      r = await api(cmd === 'like' ? 'PUT' : 'DELETE', '/me/library?uris=' + encodeURIComponent(uri));
    else return { ok: false, error: 'the Spotify Web API cannot change the queue order' };
    return r && r.status < 300 ? { ok: true } : { ok: false, error: r ? `HTTP ${r.status}` : 'offline' };
  }

  // Spotify Connect devices (the Devices tab): tap one to play there. Restricted ones can't be controlled, so they're left out.
  const deviceRows = ds =>
    (ds || [])
      .filter(d => d?.id && !d.is_restricted)
      .map(d => ({
        uri: `device:${d.id}`,
        device: d.id,
        title: d.name,
        sub: d.is_active ? `${d.type} · playing here` : d.type,
        kind: d.type,
        dtype: d.type,
        live: d.is_active,
        vol: d.supports_volume === false || !Number.isFinite(d.volume_percent) ? null : d.volume_percent,
      }))
      .sort((a, b) => b.live - a.live);
  async function list(which, arg) {
    if (!loggedIn()) return { items: [], error: 'Sign in to your Spotify account first (Settings → Music).' };
    if (which === 'friends')
      return { items: [], error: 'Friend activity is only available through Spotify on your computer (desktop mode).' };
    if (which === 'devices') {
      const r = await api('GET', '/me/player/devices');
      return r?.json ? { items: deviceRows(r.json.devices) } : { items: [], error: NO_ANSWER };
    }
    if (which === 'tracks') return arg ? browse(arg) : { items: [] };
    if (which === 'search') return arg ? search(arg) : { items: [] };
    if (which === 'queue') {
      const big = im => [...(im || [])].sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || ''; // full size for the cover swipe
      const r = await api('GET', '/me/player/queue'),
        m = x => ({
          uri: x.uri,
          title: x.name,
          sub: (x.artists || [x.show])
            .filter(Boolean)
            .map(a => a.name)
            .join(', '),
          art: small(x.album?.images || x.images),
          big: big(x.album?.images || x.images),
          dur: x.duration_ms,
        });
      if (!r) return { items: [], error: NO_ANSWER };
      return {
        now: r?.json?.currently_playing ? m(r.json.currently_playing) : null,
        items: (r?.json?.queue || []).filter(Boolean).map(m),
      };
    }
    if (which === 'recent') {
      const r = await api('GET', '/me/player/recently-played?limit=50');
      if (!r?.json?.items) return { items: [], error: why(r, 'user-read-recently-played') };
      return {
        items: r.json.items
          .filter(x => x?.track)
          .map(x => ({
            uri: x.track.uri,
            ctx: x.context?.uri,
            title: x.track.name,
            sub: (x.track.artists || []).map(a => a.name).join(', '),
            art: small(x.track.album?.images),
            time: Date.parse(x.played_at),
          })),
      };
    }
    const [pl, al] = await Promise.all([pages('/me/playlists', 200), pages('/me/albums', 200)]);
    if (!pl.r?.json?.items && !al.r?.json?.items) return { items: [], error: why(pl.r) };
    return {
      items: [
        box('spotify:collection:tracks', 'Liked Songs', 'Playlist', 'liked'),
        ...pl.items
          .filter(Boolean)
          .map(p => box(p.uri, p.name, `Playlist · ${p.owner?.display_name || ''}`, small(p.images))),
        ...al.items
          .filter(a => a?.album)
          .map(a =>
            box(
              a.album.uri,
              a.album.name,
              `Album · ${a.album.artists.map(x => x.name).join(', ')}`,
              small(a.album.images),
            ),
          ),
      ],
    };
  }

  return {
    share, // the LyricDock sign-in changed (account.js, sync.js)
    // Account sync (sync.js): the sign-in without the short-lived access token, and taking one from another screen.
    syncToken: () =>
      tok.refresh ? { refresh: tok.refresh, cid: tok.cid, uid: tok.uid, name: tok.name, scope: tok.scope } : null,
    adopt: t => {
      if (t.refresh === tok.refresh) return;
      tok = { ...t, access: null, exp: 0 };
      store();
      kick();
    },
    // A hidden tab's timers can be held back to one a minute; the open miniplayer pokes once a second (mini.js).
    playingOn: () => ({ name: state.device, type: state.dtype }), // Spotify's device type: Computer, Smartphone, Speaker...
    poke: () => {
      if (wanted && Date.now() > dueAt + 300) kick();
    },
    login,
    logout,
    onAuth,
    // Spotify's catalogue for a song known only by name (phone.js Match): [{id, title, artist, dur}], or null signed out.
    search: async q => {
      if (!loggedIn()) return null;
      const r = await api('GET', '/search?type=track&limit=10&q=' + encodeURIComponent(q));
      if (!r?.json?.tracks) return null; // no answer isn't "no such song": the caller may ask elsewhere, or again
      return (r.json.tracks.items ?? []).filter(Boolean).map(it => ({
        id: it.id,
        title: it.name,
        artist: (it.artists || []).map(a => a.name).join(', '),
        dur: it.duration_ms,
        art: [...(it.album?.images || [])].sort((a, b) => b.width - a.width)[0]?.url || null,
      }));
    },
    control,
    setWanted,
    loggedIn,
    list,
    act,
    redirect: REDIRECT,
    busy: () => busy || !!pending,
    userId: () => (loggedIn() ? (tok.uid ?? null) : null),
    refreshUserId: async () => {
      if (loggedIn() && !tok.name && Date.now() > askName) {
        askName = Date.now() + 60000; // (called every few seconds: an account Spotify won't name is not asked each time)
        const r = await api('GET', '/me');
        if (r?.json?.id) {
          tok.uid = r.json.id;
          tok.name = r.json.display_name || r.json.id;
          save();
        }
      }
    },
    onMessage: f => {
      out = f;
    },
    // Signed in: who, and where it plays. Otherwise the last sign-in message.
    status: () =>
      loggedIn()
        ? `Signed in${tok.name ? ` as ${tok.name}` : ''}${state.device ? ` · playing on ${state.device}` : ''}`
        : status || 'Not signed in',
  };
})();
window.Web = Web; // a top-level const is not a window property: settings.js reads window.Web

// LRCLIB fallback on the phone (same search strategy as the bridge: artist spellings differ between catalogues).
const Lrclib = (() => {
  const withEnds = lines => lines.map((l, i) => ({ ...l, e: lines[i + 1]?.t ?? l.t + 5000 }));
  // Spotify titles carry suffixes LRCLIB's don't: "Song - Remastered 2011", "Song (feat. X)", "Song [Live]".
  const bare = s =>
    String(s || '')
      .replace(/\s*[([][^)\]]*[)\]]/g, '')
      .replace(/\s+-\s+.*$/, '')
      .trim() || String(s || '');
  async function get(t) {
    // a1: the first artist as Spotify lists it ("Tyler, The Creator" has a comma of its own)
    const dur = (t.dur || 0) / 1000,
      first = t.a1 || (t.artist || '').split(',')[0].trim();
    const json = (u, none) => {
      const c = new AbortController(),
        k = setTimeout(() => c.abort(), 6000); // a stuck request gives up
      return fetch(u, { signal: c.signal })
        .then(x => (x.ok ? x.json() : none))
        .catch(() => none)
        .finally(() => clearTimeout(k));
    };
    const search = q =>
      json(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, []).then(h => (Array.isArray(h) ? h : []));
    // Exact match first (title + artist + album + length, LRCLIB's own lookup), then searches from strict to loose.
    const look = artist =>
      json(
        `https://lrclib.net/api/get?${new URLSearchParams({ track_name: t.title || '', artist_name: artist, album_name: t.album || '', duration: Math.round(dur) })}`,
        null,
      );
    // (other players give one text for all artists: "Tyler, The Creator" is one name, so the whole of it is tried too)
    const exact = dur ? ((await look(first)) ?? (t.artist && t.artist !== first ? await look(t.artist) : null)) : null;
    // A search finds the words anywhere - a cover, another song of the artist, somebody else's song of that name - so its
    // hits must be this song by name too, not only by length. Synced lyrics must match the length closely; plain text can
    // be a little further off (another edit of the song).
    const fits = h =>
      Match.same(t, { title: h.trackName, artist: h.artistName }) &&
      (!dur || Math.abs(h.duration - dur) < (h.syncedLyrics ? 5 : 8));
    let hits = exact?.id ? [exact] : [];
    // (an exact entry with plain text only: somebody may have added the timing under another album)
    const done = () => hits.some(h => h.syncedLyrics || h.instrumental);
    for (const q of new Set([`${t.title} ${first}`, `${bare(t.title)} ${first}`, bare(t.title)])) {
      if (done() || (exact?.id && q === bare(t.title))) break;
      hits = [...hits, ...(await search(q)).filter(fits)];
    }
    const r = hits.sort(
      (a, b) => !!b.syncedLyrics - !!a.syncedLyrics || Math.abs(a.duration - dur) - Math.abs(b.duration - dur),
    )[0];
    if (r?.instrumental) return { kind: 'static', lines: [{ s: '♪ Instrumental' }], writers: [], source: 'LRCLIB' };
    if (r?.syncedLyrics) {
      // A repeated line can carry several times: "[00:12.00][01:30.00]text" is one line at each time.
      const lines = r.syncedLyrics
        .split('\n')
        .flatMap(s => {
          const m = /^\s*((?:\[\d+:\d+(?:[.:]\d+)?\])+)\s*(.*)/.exec(s); // (some write [mm:ss:hh])
          return m
            ? [...m[1].matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)].map(([, mm, ss]) => ({
                t: Math.round((+mm * 60 + +ss.replace(':', '.')) * 1000),
                s: m[2],
              }))
            : [];
        })
        .sort((a, b) => a.t - b.t);
      return { kind: 'line', lines: withEnds(lines), writers: [], source: 'LRCLIB' };
    }
    if (r?.plainLyrics)
      return { kind: 'static', lines: r.plainLyrics.split('\n').map(s => ({ s })), writers: [], source: 'LRCLIB' };
    return null;
  }
  return { get };
})();
