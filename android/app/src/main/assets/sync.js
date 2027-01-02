// Account sync: what a LyricDock sign-in carries to every screen signed in with the same Google account (phone, web,
// installed app). Kept in LyricDock's cloud (art.lyricdock.../v1/sync, encrypted at rest), keyed by the account.
// Settings -> Account -> Sync with your LyricDock account:
//   all  (default) settings + keys + Spotify sign-in; never this device's own settings (screen, performance, storage, connection: 'local' in the schema)
//   keys the Spicy Lyrics key, the video key, the Spotify Client ID and the Spotify sign-in only
//   off  nothing leaves this screen
// A screen pulls on start, when it comes back on screen and every 10 min, and pushes 2 s after a
// change. Every push names the version it read: if another screen saved in between, the account answers with that copy, it
// is taken in and the push goes again. A screen pushes only once it has pulled, so a fresh one never overwrites the account with its defaults.
// Spotify turns its refresh token over on each use: every screen pushes the new one, and a screen whose token was
// turned over elsewhere takes the newer one from here instead of signing out (spotify.js -> Sync.rescue).
const Sync = (() => {
  const API = 'https://art.lyricdock.losthusky.qzz.io/v1/sync',
    SEEN = 'dock:syncSeen',
    DIRTY = 'dock:syncDirty';
  const KEYS = ['apiKey', 'videoKey', 'spClientId'];
  // What was seen and what still waits belongs to one account: another one signing in on this screen starts over, or its
  // own settings would look old and the first account's (the Spotify sign-in too) would be pushed over them.
  const WHO = 'dock:syncWho';
  let who = localStorage.getItem(WHO) || '';
  const sameAccount = () => {
    const id = String(Account.user()?.sub || '');
    if (!id || id === who) return;
    if (who) {
      pulled = false;
      dirty.clear();
      setDirty();
      setSeen(0);
    }
    who = id;
    try {
      localStorage.setItem(WHO, id);
    } catch (e) {}
  };
  // The Spotify sign-in changed here (renewed, signed out) and the account doesn't know yet: its copy is the old one.
  let ownToken = false;
  let failed = false, // the last try didn't reach the account
    pulled = false,
    applying = false,
    pushT = 0,
    busy = null;
  const scope = () => Settings.S.syncScope || 'all';
  const seen = () => +(localStorage.getItem(SEEN) || 0);
  const setSeen = v => {
    try {
      localStorage.setItem(SEEN, String(v));
    } catch (e) {}
  };

  // Changes the account hasn't got yet (made offline, or the last push failed), by name: kept across restarts, sent as soon
  // as it can be reached, and never undone by an older copy from there.
  let dirty = new Set(),
    sending = []; // on their way now: as protected as the ones still waiting
  try {
    dirty = new Set(JSON.parse(localStorage.getItem(DIRTY) || '[]'));
  } catch (e) {}
  const setDirty = () => {
    try {
      dirty.size ? localStorage.setItem(DIRTY, JSON.stringify([...dirty])) : localStorage.removeItem(DIRTY);
    } catch (e) {}
  };

  // Which settings travel: every one the schema doesn't mark as this device's own (local: hardware, network).
  const shared = () =>
    Settings.schema()
      .filter(x => x.k && !x.local)
      .map(x => x.k);
  const pack = () => {
    const S = Settings.S,
      sc = scope();
    const keys = sc === 'all' ? shared() : KEYS;
    return {
      scope: sc,
      settings: Object.fromEntries(keys.filter(k => k in S).map(k => [k, S[k]])),
      spotify: Web.syncToken(),
    };
  };

  async function call(method, body) {
    const h = Account.headers();
    if (!h.Authorization) return null;
    const r = await fetch(API, {
      method,
      headers: { ...h, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body && JSON.stringify(body),
      cache: 'no-store',
    }).catch(() => null);
    return r?.ok || r?.status === 409 ? r.json().catch(() => null) : null;
  }

  function apply(remote) {
    const d = remote.data || {};
    applying = true;
    try {
      const allowed = new Set(scope() === 'all' ? shared() : KEYS);
      const s = d.settings || {};
      for (const k of Object.keys(s))
        if (
          allowed.has(k) &&
          !dirty.has(k) &&
          !dirty.has('*') &&
          !sending.includes(k) &&
          !sending.includes('*') &&
          k in Settings.defaults &&
          typeof s[k] === typeof Settings.defaults[k] &&
          Settings.S[k] !== s[k]
        )
          Settings.set(k, s[k], false);
      if (d.spotify?.refresh && !ownToken) Web.adopt(d.spotify);
      Settings.render();
    } finally {
      applying = false;
    }
    setSeen(remote.v);
  }

  async function pull() {
    if (scope() === 'off' || !Account.user()) return false;
    sameAccount();
    const r = await call('GET');
    failed = !r;
    if (!r) return false;
    pulled = true;
    if (r.v > seen() && r.data) apply(r);
    else if (!r.v) push(); // first screen on this account: it seeds the account
    if (dirty.size) push();
    return true;
  }
  function push() {
    clearTimeout(pushT);
    pushT = setTimeout(async () => {
      sameAccount();
      if (!pulled || scope() === 'off') return;
      if (sending.length) return push(); // one at a time
      sending = [...dirty];
      dirty.clear(); // (a change made while this is on its way counts as new)
      // What another screen saved since the last look comes in first: everything goes out below, so it would be undone.
      let at = await call('GET').catch(() => null),
        r = null,
        token = '';
      for (let i = 0; at && i < 4; i++) {
        if (at.data && at.v > seen()) apply(at);
        const data = pack();
        token = data.spotify?.refresh;
        r = await call('PUT', { base: at.v, v: Math.max(Date.now(), at.v + 1), data }).catch(() => null);
        if (!r?.error) break;
        at = r; // another screen was faster: its copy came back
        r = null;
      }
      failed = !r?.v;
      if (r?.v) {
        setSeen(Math.max(seen(), r.v));
        if (token === Web.syncToken()?.refresh) ownToken = false;
      } else sending.forEach(k => dirty.add(k)); // pull() sends them, once the account answers
      sending = [];
      setDirty();
    }, 2000);
  }
  const changed = k => {
    if (applying) return;
    if (!k) ownToken = true;
    if (!pulled && !seen()) return; // (a screen that never synced has nothing the account should take)
    if (k) {
      dirty.add(k);
      setDirty();
    }
    if (pulled) push();
  };

  // Spotify said invalid_grant: another screen used (and so replaced) the refresh token. The newest one is pushed
  // within a few seconds of that, so look twice.
  async function rescue(old) {
    if (scope() === 'off') return null;
    for (const wait of [0, 4000]) {
      await new Promise(r => setTimeout(r, wait));
      const r = await call('GET');
      const t = r?.data?.spotify;
      // (only the sign-in is taken: the settings that came with it still count as unseen, for the next pull)
      if (t?.refresh && t.refresh !== old) return t;
    }
    return null;
  }

  if (!window.LYRICDOCK_MINI) {
    // the miniplayer is this same screen
    Settings.onChange(k => {
      if (k === 'syncScope') {
        window.Web?.share();
        if (Settings.S.syncScope !== 'off') pull().then(push);
      } else changed(k);
    });
    // Signed in a moment after start (web: the cookie buys the app token), so keep trying until the first pull lands.
    const first = setInterval(async () => {
      if (pulled || scope() === 'off') return clearInterval(first);
      if (await pull()) clearInterval(first);
    }, 2000);
    setInterval(pull, 10 * 60000);
    setInterval(() => pulled && dirty.size && pull(), 60000);
    addEventListener('online', () => pulled && dirty.size && pull());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && pulled) pull();
    });
  }
  return {
    pull,
    push: () => changed(),
    rescue,
    status: () =>
      scope() === 'off'
        ? 'Off'
        : !Account.user()
          ? 'Waiting for sign-in'
          : failed
            ? "Can't reach your account right now - changes are sent once it answers"
            : pulled
              ? `Synced${seen() ? ` · ${new Date(seen()).toLocaleString()}` : ''}`
              : 'Connecting…',
  };
})();
window.Sync = Sync;
