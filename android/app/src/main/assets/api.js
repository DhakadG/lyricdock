// Optional Spicy Lyrics developer API (https://developers.spicylyrics.org). Used only when the user has entered
// their own *publishable* key (sl_pk_, "No origin header" enabled) in settings. The request is made natively by
// the app (Dock.fetchLyrics) and answered through dock({type:'api'}). Responses are cached on the phone for 7
// days; an older one is only shown when Spicy can't answer, and dropped after 28 - the API terms require refetch/discard
// within 30. When Spicy refuses a request (its limits, a key it no longer takes) nothing is asked until it said to come
// back, or for a pause that grows with each refusal.
const Api = (() => {
  const KEY = 'dock:apicache',
    TTL = 7 * 864e5,
    KEEP = 28 * 864e5,
    MAX = 60;
  const waiting = new Map(); // id -> [resolve]
  const none = new Map(); // id -> when the server said it has no lyrics: not asked again for 10 minutes
  const REST = 'dock:apirest', // {until, step}: kept, so a restart doesn't start asking again
    PAUSES = [1, 2, 5, 15, 30].map(m => m * 60000);
  let rest = { until: 0, step: 0 };
  try {
    rest = { ...rest, ...JSON.parse(localStorage.getItem(REST) || '{}') };
  } catch (e) {}
  const told = new Map(); // notice -> last shown: once an hour, not at every song
  let cache = {};
  try {
    cache = JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch (e) {}
  const now = Date.now();
  for (const [id, v] of Object.entries(cache)) if (!v || now - v.at > KEEP) delete cache[id];
  const save = () => {
    const ids = Object.keys(cache).sort((a, b) => cache[b].at - cache[a].at);
    for (const id of ids.slice(MAX)) delete cache[id];
    try {
      localStorage.setItem(KEY, JSON.stringify(cache));
    } catch (e) {
      cache = {};
    }
  };

  const own = () => /^sl_pk_[\w-]+$/.test(Settings.S.apiKey || '');
  // Built in: LyricDock's server (web/src/worker.js /lyrics) for the web app (its session cookie, shim.js) and for a
  // signed-in phone (its app token); a publishable key of the user's own goes straight to Spicy instead.
  const enabled = () => own() || !!window.LYRICDOCK_WEB || !!window.Account?.user();
  const SERVER = 'https://app.lyricdock.losthusky.qzz.io/lyrics/';

  const tell = text => {
    if (performance.now() - (told.get(text) ?? -1e9) < 3600000) return;
    told.set(text, performance.now());
    notice(text);
  };
  const resting = () => Math.max(0, Math.min(rest.until - Date.now(), 864e5)); // ms; a changed clock can't hold it for days
  function setRest(ms, step = rest.step) {
    rest = { until: Date.now() + ms, step };
    try {
      localStorage.setItem(REST, JSON.stringify(rest));
    } catch (e) {}
  }
  // A song kept longer than 7 days: better than nothing while Spicy can't be asked.
  const old = id => (cache[id] && Date.now() - cache[id].at < KEEP ? cache[id].lyr : null);

  // Resolves to normalized lyrics or null. Never rejects; de-duplicates concurrent requests per track.
  function get(id) {
    if (!enabled() || !/^[A-Za-z0-9]{22}$/.test(id || '')) return Promise.resolve(null);
    const hit = cache[id];
    if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.lyr);
    if (performance.now() - (none.get(id) ?? -1e9) < 600000) return Promise.resolve(null);
    if (resting()) return Promise.resolve(old(id));
    if (waiting.has(id)) return new Promise(r => waiting.get(id).push(r));
    return new Promise(r => {
      waiting.set(id, [r]);
      if (own() || window.LYRICDOCK_WEB)
        try {
          Dock.fetchLyrics(id, Settings.S.apiKey);
        } catch (e) {
          done(id, null);
        }
      else
        fetch(SERVER + id, { headers: { Accept: 'application/json', ...(window.Account?.headers() ?? {}) } }).then(
          async r => onResponse({ id, status: r.status, text: await r.text() }),
          () => done(id, null),
        );
      setTimeout(() => done(id, null), 8000); // no answer in 8s: give up quietly
    });
  }

  function done(id, lyr) {
    const rs = waiting.get(id);
    if (!rs) return;
    waiting.delete(id);
    if (!lyr && !none.has(id)) lyr = old(id);
    rs.forEach(r => r(lyr));
  }

  // Anything but lyrics, "none" or a sign-in problem. by: 'lyricdock' = our own server's per-account limit, not Spicy's.
  function refused(m) {
    let b = {};
    try {
      b = JSON.parse(m.text) ?? {};
    } catch (e) {}
    const code = b.Body?.error ?? b.error,
      wait = (+m.retry || +b.retry || 0) * 1000;
    if (b.by === 'lyricdock') return setRest(wait || 60000);
    if (m.status === 401 || m.status === 403) {
      if (!own() && b.by !== 'spicy') return; // signed out of LyricDock: not Spicy's answer
      setRest(Math.max(wait, 3600000));
      return tell(
        !own() || code === 'approved_only' || code === 'sdk_only'
          ? 'Spicy Lyrics is not taking requests from this app now - using other lyrics sources'
          : 'Spicy Lyrics API key was refused - check it in Settings → Lyrics sources',
      );
    }
    const step = Math.min(rest.step, PAUSES.length - 1);
    setRest(Math.max(wait, PAUSES[step]), step + 1);
    if (m.status === 429) tell('Spicy Lyrics API is rate-limiting - using other lyrics sources for now');
  }

  // dock({type:'api', id, status, text, retry}) from the native fetch; retry: seconds, when the answer named them.
  function onResponse(m) {
    let lyr = null;
    if (m.status === 200) {
      try {
        lyr = Lyrics.fromSpicy(JSON.parse(m.text)?.Body);
      } catch (e) {}
      if (rest.step) setRest(0, 0);
      none.delete(m.id);
      if (lyr) {
        cache[m.id] = { at: Date.now(), lyr };
        save();
      }
    }
    Api.lastStatus = m.status;
    if (m.status === 404) {
      none.set(m.id, performance.now());
      if (none.size > 100) none.delete(none.keys().next().value);
    }
    if ([401, 403, 429, 503].includes(m.status)) refused(m);
    done(m.id, lyr);
  }

  // NetEase / QQ Music / Kugou by name (web/src/cnlyrics.js on LyricDock's server): every version found, in the shape
  // collect() takes (the first, with the rest as alts). Once per song; never rejects.
  const found = new Map(); // title|artist|length -> Promise
  const query = t => new URLSearchParams({ t: t.title, a: t.artist, d: Math.round(t.dur || 0) });
  // "Try again" on a song without lyrics: what was said about it before doesn't count.
  function forget(t) {
    none.delete(t.id);
    found.delete(query(t).toString());
  }
  function find(t) {
    if (!(window.LYRICDOCK_WEB || window.Account?.user()) || !t?.title || !t?.artist) return Promise.resolve(null);
    const q = query(t),
      k = q.toString();
    if (!found.has(k)) {
      const c = new AbortController(),
        stop = setTimeout(() => c.abort(), 12000);
      found.set(
        k,
        fetch(SERVER + 'find?' + q, {
          headers: { Accept: 'application/json', ...(window.Account?.headers() ?? {}) },
          signal: c.signal,
        })
          .then(r => (r.ok ? r.json() : []))
          .then(all => (Array.isArray(all) && all.length ? { ...all[0], alts: all.slice(1) } : null))
          .catch(() => (found.delete(k), null)) // the network: ask again next time
          .finally(() => clearTimeout(stop)),
      );
      if (found.size > 30) found.delete(found.keys().next().value);
    }
    return found.get(k);
  }

  // A new key starts clean: the pause belonged to the old one.
  Settings.onChange(k => k === 'apiKey' && setRest(0, 0));

  return { get, find, forget, onResponse, enabled, resting, lastStatus: null };
})();
