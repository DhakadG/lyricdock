// Song changes on the real page against a pretend Spotify account in a headless browser: does the screen end on the song
// Spotify plays, and is it the one swiped to? Needs Playwright.   node scripts/sync-test.cjs [repo root]
const { chromium } = require('playwright');
const path = require('path');
const root = process.argv[2] || path.join(__dirname, '..');
let failed = 0;
(async () => {
  const b = await chromium.launch({ args: ['--allow-file-access-from-files', '--disable-web-security'] });
  async function scenario(name, opt, act) {
    const ctx = await b.newContext({ viewport: { width: 900, height: 420 }, hasTouch: true });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    const id = i => String.fromCharCode(65 + i).repeat(22);
    const T = i => ({
      id: id(i),
      uri: 'spotify:track:' + id(i),
      type: 'track',
      name: 'Song ' + String.fromCharCode(65 + i),
      artists: [{ id: 'x', name: 'Artist' }],
      album: { name: 'Al', images: [] },
      duration_ms: 200000,
    });
    const s = {
      cur: 5,
      seen: 5,
      pos: opt.pos ?? 1000,
      at: Date.now(),
      calls: [],
      drops: opt.drops || 0,
      order: [...Array(26).keys()],
      busy: 0,
      overlap: 0,
      muted: 0,
    };
    const lag = opt.lag ?? 700;
    const move = k => {
      s.cur += k;
      s.pos = 0;
      s.at = Date.now();
      const c = s.cur;
      setTimeout(() => {
        s.seen = c;
      }, lag);
    };
    await p.route(/^https?:/, async r => {
      const u = new URL(r.request().url()),
        m = r.request().method();
      const j = (o, st = 200) =>
        r.fulfill({
          status: st,
          contentType: 'application/json',
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*',
            'Access-Control-Allow-Methods': '*',
          },
          body: o === null ? '' : JSON.stringify(o),
        });
      if (m === 'OPTIONS') return j({});
      if (u.host !== 'api.spotify.com')
        return u.host === 'lrclib.net'
          ? j(
              u.pathname.includes('search')
                ? []
                : {
                    id: 1,
                    duration: 200,
                    syncedLyrics: '[00:00.50]first line\n[00:03.00]second line\n[00:06.00]third line',
                  },
            )
          : r.abort();
      const pth = u.pathname.replace('/v1', '');
      if (m !== 'GET') {
        s.calls.push(pth.split('/').pop() + (u.searchParams.get('position_ms') ?? ''));
        s.busy++;
        if (s.busy > 1) s.overlap++;
        await new Promise(q => setTimeout(q, 120));
        s.busy--;
        if (pth.endsWith('/next')) {
          if (s.drops > 0) {
            s.drops--;
          } else move(1);
        }
        if (pth.endsWith('/previous')) {
          const late = s.pos + Date.now() - s.at > 3000;
          if (opt.restarts && late) {
            s.pos = 0;
            s.at = Date.now();
          } else move(-1);
        }
        if (pth.endsWith('/seek')) {
          s.pos = +u.searchParams.get('position_ms');
          s.at = Date.now();
        }
        return j(null, 204);
      }
      // mute: it names the first song on the way, then says nothing for a while (a tunnel)
      if (opt.mute && pth === '/me/player') {
        if (s.quiet && Date.now() < s.quiet) return (s.muted++, r.abort());
        if (s.seen === 6 && !s.quiet) s.quiet = Date.now() + opt.mute;
      }
      if (pth === '/me/player')
        return j({
          is_playing: true,
          progress_ms: s.pos + Date.now() - s.at,
          item: T(s.order[s.seen]),
          device: { id: 'd', name: 'Phone', type: 'Smartphone', volume_percent: 50 },
          shuffle_state: false,
          repeat_state: 'off',
        });
      if (pth === '/me/player/queue')
        return j({ currently_playing: T(s.order[s.seen]), queue: s.order.slice(s.seen + 1, s.seen + 9).map(T) });
      if (pth.includes('contains')) return j([false]);
      return j({});
    });
    await p.addInitScript(
      o => {
        window.__media = [];
        window.__lyr = [];
        window.Dock = new Proxy(
          {},
          {
            get: (_, k) =>
              k === 'mediaSong'
                ? o.native
                  ? x => window.__media.push(JSON.parse(x))
                  : undefined
                : k === 'songLyrics'
                  ? (i, l) => window.__lyr.push([i, JSON.parse(l)])
                  : k === 'version'
                    ? () => '1.8.35'
                    : k === 'insets'
                      ? () => '{}'
                      : k === 'audioRoute'
                        ? () => 'speaker'
                        : () => '',
          },
        );
        localStorage.setItem(
          'dock:spotify',
          JSON.stringify({
            refresh: 'r',
            access: 'a',
            exp: Date.now() + 3e6,
            cid: '0'.repeat(32),
            name: 'x',
            uid: 'x',
          }),
        );
        const S = { source: 'web', spClientId: '0'.repeat(32), mediaNotif: true };
        for (const k of ['dock:settings', 'dock:S', 'dockSettings']) localStorage.setItem(k, JSON.stringify(S));
      },
      { native: opt.native ?? true },
    );
    await p.goto('file://' + path.join(root, 'android/app/src/main/assets/index.html'));
    await p.evaluate(() => {
      Settings.S.spClientId = '0'.repeat(32);
      Settings.S.source = 'web';
    });
    await p.waitForFunction(() => P.id && P.shown, null, { timeout: 20000 }).catch(() => {});
    await p.waitForTimeout(2600);
    s.calls.length = 0;
    await act(p, s);
    await p.waitForTimeout(opt.settle ?? 7500);
    const r = await p.evaluate(() => ({
      shown: document.getElementById('title').textContent,
      next: window.neighbours().next.map(x => x.title),
      media: window.__media.at(-1),
      lyr: window.__lyr.at(-1),
    }));
    const sp = 'Song ' + String.fromCharCode(65 + s.order[s.cur]);
    const good =
      r.shown === opt.want &&
      sp === opt.want &&
      (!opt.mute || s.muted > 0) && // the outage did happen
      (!opt.next || r.next[0] === opt.next) &&
      (!opt.calls || s.calls.join(',') === opt.calls);
    if (!good) failed++;
    console.log(
      good ? 'ok  ' : 'FAIL',
      JSON.stringify({
        name,
        want: opt.want,
        screen: r.shown,
        spotify: sp,
        next: r.next[0],
        calls: s.calls.join(','),
        overlap: s.overlap,
        errs: errs.slice(0, 2),
      }),
    );
    await ctx.close();
  }
  const jobs = [];
  const sw = k => p =>
    p.evaluate(k => {
      const t = swipeTo(k);
      if (t) swipeLand(t);
    }, k);
  jobs.push(() => scenario('swipe +3', { want: 'Song I', next: 'Song J' }, sw(3)));
  jobs.push(() => scenario('swipe +3, one skip dropped', { want: 'Song I', drops: 1, settle: 9500 }, sw(3)));
  jobs.push(() =>
    scenario('swipe back at 60 s, player skips always', { want: 'Song F', pos: 1000 }, async (p, s) => {
      await sw(1)(p);
      await p.waitForTimeout(6500);
      s.pos = 60000;
      s.at = Date.now();
      await p.waitForTimeout(1500);
      s.calls.length = 0;
      await sw(-1)(p);
    }),
  );
  jobs.push(() =>
    scenario('same, player restarts when late', { want: 'Song F', pos: 1000, restarts: 1 }, async (p, s) => {
      await sw(1)(p);
      await p.waitForTimeout(6500);
      s.pos = 60000;
      s.at = Date.now();
      await p.waitForTimeout(1500);
      s.calls.length = 0;
      await sw(-1)(p);
    }),
  );
  jobs.push(() =>
    scenario('3 quick Next taps', { want: 'Song I' }, async p => {
      for (let i = 0; i < 3; i++) {
        await p.evaluate(() => document.getElementById('next').onclick());
        await p.waitForTimeout(180);
      }
    }),
  );
  jobs.push(() =>
    scenario('queue changed in Spotify, then swipe', { want: 'Song Z' }, async (p, s) => {
      s.order.splice(s.cur + 1, 0, 25);
      await p.waitForTimeout(21500);
      const t = await p.evaluate(() => window.neighbours().next[0].title);
      if (t !== 'Song Z') {
        failed++;
        console.log('FAIL card shows', t);
      }
      await sw(1)(p);
    }),
  );
  jobs.push(() =>
    scenario('swipe +2, both dropped: back to what plays', { want: 'Song F', drops: 2, settle: 14000 }, sw(2)),
  );
  jobs.push(() => scenario('swipe +3, slow Spotify', { want: 'Song I', lag: 1500, settle: 9000 }, sw(3)));
  jobs.push(() =>
    scenario(
      'swipe +3, then no signal: no extra skip',
      { want: 'Song I', mute: 3000, settle: 12000, calls: 'next,next,next' },
      sw(3),
    ),
  );
  await Promise.all(jobs.map(j => j()));
  await b.close();
  process.exit(failed ? 1 : 0);
})();
