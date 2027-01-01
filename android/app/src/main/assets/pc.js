// Playback source "Apps on my PC": the LyricDock Helper reads Windows' media sessions (Apple Music, YouTube Music in a
// browser, VLC... - helper/src-tauri/src/media.rs) and streams them over its relay port. The phone finds the helper the
// way rtc.js does (Spotify's hello, or Settings -> Connection); the web app on that PC uses 127.0.0.1, and only when this
// source is picked (the browser asks before a site may reach this PC).
const Pc = (() => {
  const n = Named(),
    PORT = 8977;
  let ws = null,
    base = null,
    fails = 0,
    next = 0,
    opened = 0;
  // The helper tells what plays only to screens that know its code: a paired phone got it from Spotify (rtc.js), or it was
  // typed after the address. The web app on that PC asks the helper itself, which answers LyricDock's own site only.
  let code = '';
  const where = () => {
    if (window.LYRICDOCK_WEB) return Settings.S.source === 'pc' ? `http://127.0.0.1:${PORT}` : null;
    if (!['auto', 'pc'].includes(Settings.S.source)) return null;
    const a = Rtc.helperAt(
      (Settings.S.relay === 'helper' && Settings.S.relayUrl) || localStorage.getItem('dock:helper'),
    );
    if (!a) return null;
    code = a.code || Rtc.helperAt(localStorage.getItem('dock:helper'))?.code || '';
    return `http://${a.ip}:${PORT}`;
  };
  const q = () => (code ? `?k=${code}` : '');
  async function tick() {
    const b = where();
    if (b !== base && ws) ws.close();
    base = b;
    if (!b || ws || Date.now() < next) return;
    if (window.LYRICDOCK_WEB && !code) {
      next = Date.now() + 5000;
      const j = await fetch(`${b}/`, { cache: 'no-store' })
        .then(r => r.json())
        .catch(() => null);
      code = /^\w+$/.test(j?.key || '') ? j.key : '';
      next = Date.now() + (j ? 0 : Math.min(60000, 2000 * 2 ** fails++));
      if (!j || ws) return;
    }
    const was = ++opened;
    ws = new WebSocket(`${b.replace(/^http/, 'ws')}/media/ws${q()}`);
    ws.onopen = () => (fails = 0);
    ws.onmessage = e => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch (x) {
        return;
      }
      if (m.type === 'track' && m.art) m.art = `${base}${m.art}${q()}`; // served by the helper, next to the stream
      if (m.type === 'track' || m.type === 'pos') n.msg(m);
    };
    ws.onclose = () => {
      if (was !== opened) return;
      ws = null;
      if (window.LYRICDOCK_WEB) code = ''; // (a helper set up anew has another one)
      next = Date.now() + Math.min(60000, 2000 * 2 ** fails++); // helper closed or not running: try again, less often
    };
  }
  setInterval(tick, 2000);
  return {
    control: (cmd, ms) =>
      base &&
      fetch(`${base}/media/cmd${q()}`, { method: 'POST', body: JSON.stringify({ cmd, ms: +ms || 0 }) }).catch(() => {}),
    app: n.app,
    onMessage: f => {
      n.onMessage(f);
      tick();
    },
  };
})();
window.Pc = Pc;
