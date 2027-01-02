// LyricDock: playback clock, track changes (with preloaded art), background, controls, settings.
const $ = id => document.getElementById(id);
const S = Settings.S;
const P = {
  pos: 0,
  at: 0,
  playing: false,
  dur: 0,
  id: null,
  art: null,
  lyrics: null,
  dir: 1,
  dirAt: 0,
  lockUntil: 0,
  token: 0,
  shown: false,
  liked: false,
  heartLock: 0,
  quality: null,
  gotHello: false,
};
const EASE = 'cubic-bezier(.2,.8,.2,1)';
// Apple-like spring (damping 0.72, response 0.45 s: a 4 % overshoot, settled in 0.7 s) as CSS linear(); browsers without
// linear() (Chrome < 113, Safari < 17.2) get a close cubic-bezier. style.css carries the same curve for --art-h.
const SPRING = (() => {
  const s =
    'linear(0, 0.0323, 0.1128, 0.2211, 0.3415, 0.4629, 0.5776, 0.6808, 0.77, 0.8442, 0.9039, 0.9501, 0.9843, 1.0085, 1.0243, 1.0335, 1.0377, 1.0383, 1.0363, 1.0328, 1.0284, 1.0238, 1.0192, 1.0149, 1.0111, 1.0078, 1.0052, 1.0031, 1.0014, 1.0003, 0.9994, 0.9989, 0.9986, 0.9985, 0.9985, 0.9986, 1)';
  try {
    return CSS.supports('transition-timing-function', s) ? s : 'cubic-bezier(.34,1.3,.64,1)';
  } catch (e) {
    return 'cubic-bezier(.34,1.3,.64,1)';
  }
})();
const PLAY = 'M8 5v14l11-7z',
  PAUSE = 'M6 5h4v14H6zm8 0h4v14h-4z';
const ms = t => t / S.animSpeed;
// The song position. Every bridge beat (~500 ms) re-measures it, and the measurements are a little noisy, so following
// them raw makes the word sweep jump by tens of ms on each beat. Like Spicy Lyrics, keep a predicted clock that advances
// with wall-clock time and is pulled toward the measurement with a frame-rate-independent low-pass (time constant 300 ms);
// a difference over 500 ms is a real jump (seek, new song) and snaps. It never adds lag, it only spreads the noise.
const K = { v: 0, t: 0, id: null, playing: false };
function pos() {
  const t = performance.now(),
    dt = t - K.t;
  if (dt <= 0) return K.v;
  const m = P.pos + (P.playing ? t - P.at : 0),
    fresh = !P.playing || !K.playing || K.id !== P.id;
  K.t = t;
  K.id = P.id;
  K.playing = P.playing;
  if (fresh) return (K.v = m); // paused, just resumed or a new song: trust the measurement
  const err = m - (K.v + dt);
  return (K.v = Math.abs(err) > 500 ? m : K.v + dt + err * (1 - Math.exp(-dt / 300)));
}
// Lyrics run late by the user's sync offset plus the delay kept for where the sound comes out (Settings -> Sync:
// Bluetooth and some speakers play a little behind the player's position); the progress bar uses the real position.
// The output: Spotify's device for the account source, this phone's Bluetooth / wired / speaker, the PC's player.
P.out = '';
const outKey = () =>
  P.source === 'web'
    ? `Spotify: ${SRC.web.pos?.device || 'device'}`
    : P.source === 'phone'
      ? (r => (r.startsWith('bt:') ? `Bluetooth: ${r.slice(3)}` : r === 'wired' ? 'Headphones' : 'Phone speaker'))(
          String(window.Dock?.audioRoute?.() || 'speaker'),
        )
      : P.source === 'pc'
        ? `PC: ${Pc.app() || 'player'}`
        : P.source === 'listen'
          ? 'Listening'
          : 'Spotify on the computer';
// (a native call: not every frame, and less often while nobody looks)
setInterval(() => (document.hidden && Date.now() % 5000 > 1000) || (P.out = outKey()), 1000);
const delay = () => S.offset + ((P.out && S.outDelay?.[P.out]) || 0);
const now = () => pos() - delay();
// To the desktop bridge over whichever link is up: the adb WebSocket (native) and/or the WebRTC channel (rtc.js).
// The miniplayer (web/public/mini.js) is a second copy of this page: what it would send goes through the main copy.
const send = o => {
  if (window.LYRICDOCK_MINI) return window.miniHost?.({ send: o });
  const s = JSON.stringify(o);
  try {
    Dock.send(s);
  } catch (e) {}
  Rtc.send(s);
};
const sleep = t => new Promise(r => setTimeout(r, t));

// ---- art cache: covers are decoded before they're shown, so animations never reveal a half-loaded image
// Covers kept decoded (1.6 MB each): the song's, its neighbours' and a few before.
const COVERS = window.LYRICDOCK_WEB ? 12 : 6;
const arts = new Map(),
  pre = new Map(),
  ready = new Map(); // ready: url -> decoded image, readable synchronously
function art(url) {
  if (!url) return Promise.resolve(null);
  if (!arts.has(url)) {
    const im = new Image();
    im.crossOrigin = 'anonymous'; // i.scdn.co sends ACAO:* - needed for WebGL + colour sampling
    im.src = url;
    arts.set(
      url,
      im.decode().then(
        () => {
          ready.set(url, im);
          if (ready.size > COVERS) ready.delete(ready.keys().next().value);
          return im;
        },
        () => {
          arts.delete(url); // offline for a moment: the next ask tries again
          return null;
        },
      ),
    );
    if (arts.size > COVERS) arts.delete(arts.keys().next().value);
  }
  return arts.get(url);
}

// ---- Settings -> Performance -> Adapt to this device. What costs most on screen is the moving background, and the glass
// that blurs it once more. A screen that can't keep up gets less of both, step by step, and only while that helps (a phone
// saving power holds every page at 30 frames a second). Kept for the next start; a better one is tried again after a week.
const Lite = (() => {
  const KEY = 'dock:lite',
    FPS = [1e3, 30, 24, 15],
    RES = [1, 1, 0.75, 0.6],
    base = window.LYRICDOCK_WEB ? 0 : 1; // on a phone 30 a second from the start: it moves too slowly to tell
  let level = base,
    held = false,
    slow = 0,
    before = 0,
    ds = [];
  try {
    const k = JSON.parse(localStorage.getItem(KEY));
    if (k?.l >= 0 && k.l < FPS.length) level = Math.max(base, Date.now() - k.at > 7 * 864e5 ? k.l - 1 : k.l);
  } catch (e) {}
  const now = () => (S.autoLight ? level : 0);
  const show = () => document.body.classList.toggle('no-glass', !S.glass || now() > 1);
  function go(l) {
    level = l;
    try {
      localStorage.setItem(KEY, JSON.stringify({ l, at: Date.now() }));
    } catch (e) {}
    show();
    sizeBg();
  }
  return {
    fps: () => FPS[now()],
    res: () => RES[now()],
    level: now,
    show,
    // Nothing ahead of time: a screen that struggles, or a phone told to save data.
    thrifty: () => now() > 1 || !!navigator.connection?.saveData,
    // One frame on screen took d ms. Judged by the middle one of about five seconds, twice in a row: a song change or a
    // menu opening is no reason.
    frame(d) {
      if (!S.autoLight || held || !(d < 500)) return;
      ds.push(d);
      if (ds.length < 150) return;
      const mid = ds.sort((a, b) => a - b)[75];
      ds = [];
      if (before) {
        // what the last step brought
        if (mid > before * 0.9) {
          held = true;
          go(level - 1);
        }
        before = 0;
        return;
      }
      slow = mid > 24 ? slow + 1 : 0;
      if (slow < 2 || level >= FPS.length - 1) return;
      slow = 0;
      before = mid;
      go(level + 1);
    },
  };
})();

// ---- background
let kw = null,
  glLost = false;
// The GPU can drop the WebGL context (driver reset, a laptop waking from sleep): stop drawing, rebuild once it's back.
$('bgc').addEventListener('webglcontextlost', e => {
  e.preventDefault();
  glLost = true;
  kw?.stop();
  kw = null;
  kwSrc = null;
});
$('bgc').addEventListener('webglcontextrestored', () => {
  glLost = false;
  apply('bg');
});
// Half the CSS-pixel size (a quarter of the device's): identical under this much blur, and it's what lets the
// phone's GPU (Adreno 505) hold 60fps - full size ran the whole app at 32-42fps.
// Settings -> Performance -> Background resolution (default 0.5).
function sizeBg() {
  const c = $('bgc'),
    res = S.bgRes * Lite.res(),
    w = Math.round(innerWidth * res),
    h = Math.round(innerHeight * res);
  if (c.width === w && c.height === h) return; // setting the size empties the canvas: a flash at every slider step
  c.width = w;
  c.height = h;
  kw?.resize();
}
function kawarp() {
  if (kw || !window.Kawarp || glLost) return kw;
  try {
    kw = new Kawarp($('bgc'), {
      animationSpeed: S.bgSpeed,
      warpIntensity: S.bgWarp,
      blurPasses: S.bgBlur,
      saturation: S.bgSaturation,
      tintIntensity: 0,
      dithering: 0.008,
      transitionDuration: S.bgFade,
      scale: 1,
    });
    // Frame-rate cap (Settings -> Performance): Kawarp's own loop, minus the frames the cap skips.
    const k = kw;
    k.renderLoop = t => {
      if (!k.isPlaying) return;
      if (t - k.lastFrameTime >= 1000 / Math.min(S.bgFps === 'max' ? 1000 : +S.bgFps, Lite.fps()) - 2) {
        const dt = (t - k.lastFrameTime) / 1000;
        k.lastFrameTime = t;
        k._animationSpeed += (k._targetAnimationSpeed - k._animationSpeed) * 0.05;
        k.accumulatedTime += dt * k._animationSpeed;
        k.render(k.accumulatedTime, t);
      }
      k.animationId = requestAnimationFrame(k.renderLoop);
    };
    sizeBg(); // canvas is 300x150 until told otherwise
    kw.resize();
  } catch (e) {
    kw = null;
  } // no WebGL -> blurred-art fallback below
  return kw;
}

const colCache = new Map();
function colours(im) {
  const hit = colCache.get(im.src);
  if (hit) return hit;
  const c = document.createElement('canvas'),
    n = 12;
  c.width = c.height = n;
  const g = c.getContext('2d');
  g.drawImage(im, 0, 0, n, n);
  const px = g.getImageData(0, 0, n, n).data;
  const avg = (x0, y0, x1, y1) => {
    let r = 0,
      gg = 0,
      b = 0,
      k = 0;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = (y * n + x) * 4;
        r += px[i];
        gg += px[i + 1];
        b += px[i + 2];
        k++;
      }
    return `rgb(${(r / k) | 0},${(gg / k) | 0},${(b / k) | 0})`;
  };
  const r = [avg(0, 0, 6, 6), avg(3, 3, 9, 9), avg(6, 6, 12, 12)];
  colCache.set(im.src, r);
  if (colCache.size > 12) colCache.delete(colCache.keys().next().value);
  return r;
}

// 'artist' is the dynamic background fed the artist's picture instead of the cover (falls back to the cover).
const artistImgs = new Map(),
  audio = new Map();
// Accent colour (progress bar, buttons, settings): the most colourful of the cover's three sampled colours, lifted
// so it stays visible on dark backgrounds. Settings -> Now playing -> Accent colour from cover.
function accentFrom(cs) {
  const sat = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b);
  let [r, g, b] = cs.map(c => c.match(/\d+/g).map(Number)).sort((x, y) => sat(y) - sat(x))[0];
  const k = 220 / Math.max(r, g, b, 1);
  if (k > 1) {
    r = Math.min(255, r * k);
    g = Math.min(255, g * k);
    b = Math.min(255, b * k);
  }
  const st = document.documentElement.style;
  st.setProperty('--acc', `${r | 0}, ${g | 0}, ${b | 0}`);
  // Lyrics in the accent sit on a background made from the same cover: mixed with white until they stand out from it.
  const luma = 0.299 * r + 0.587 * g + 0.114 * b,
    w = luma < 200 ? (200 - luma) / (255 - luma) : 0;
  st.setProperty('--acc-text', [r, g, b].map(c => (c + (255 - c) * w) | 0).join(', '));
}

function background(url, im) {
  if (S.bg === 'artist' && P.artistImg && url === P.art) {
    const a = P.artistImg;
    return art(a).then(i => {
      if (P.artistImg === a) paint(a, i);
    });
  }
  paint(url, im);
}
let kwSrc = null;
function paint(url, im) {
  const root = document.documentElement.style,
    dyn = S.bg === 'dynamic' || S.bg === 'artist'; // canvas / video: blurred cover under the video
  // Image still downloading (swap only waits ~0.9s): finish it, then update - otherwise the old song's colours stick.
  if (!im && url)
    art(url).then(i => {
      if (i && (P.art === url || P.artistImg === url)) paint(url, i);
    });
  $('bg').style.backgroundImage = url ? `url("${url}")` : 'none';
  if (dyn && im && kawarp()) {
    try {
      if (kwSrc !== im.src) {
        kwSrc = im.src;
        kw.loadImageElement(im);
      }
      kw.start();
    } catch (e) {} // same picture again: no new crossfade
  } else kw?.stop();
  if (im)
    try {
      const cs = colours(im);
      if (S.bg === 'gradient') cs.forEach((c, i) => root.setProperty(`--c${i + 1}`, c));
      accentFrom(cs);
    } catch (e) {}
  if (dyn && !kawarp()) {
    document.body.classList.remove('bg-dynamic', 'bg-artist');
    document.body.classList.add('bg-blur');
  } // no WebGL
}
function onArtist(m) {
  if (!/^https:\/\/[^"'()\\\s]+$/.test(m.img || '')) return;
  artistImgs.set(m.id, m.img);
  if (artistImgs.size > 12) artistImgs.delete(artistImgs.keys().next().value);
  if (m.id === P.id && P.artistImg !== m.img) {
    P.artistImg = m.img;
    if (S.bg === 'artist') background(P.art);
  }
}
// Tempo + loudness (0..1 every 0.5s) from Spotify desktop's audio analysis: the background moves with the music.
function onAudio(m) {
  if (typeof m.id !== 'string' || !Number.isFinite(m.tempo) || !Array.isArray(m.loud)) return;
  audio.set(m.id, m);
  if (audio.size > 6) audio.delete(audio.keys().next().value);
}
let beatAt = 0;
function beatBg(p) {
  if (!kw || performance.now() - beatAt < 200) return;
  beatAt = performance.now();
  const a = S.bgBeat && audio.get(P.id);
  const e = S.bgBeat && !a ? Lyrics.energy(p) : null; // no audio analysis (Spotify removed it): follow the vocals
  const level = a ? (a.loud[Math.max(0, (p / 500) | 0)] ?? 0.5) : 0.5;
  const target = !P.playing
    ? S.bgSpeed
    : a
      ? S.bgSpeed * Math.min(1.6, Math.max(0.6, a.tempo / 120)) * (0.45 + level * 1.1)
      : e !== null
        ? S.bgSpeed * (0.4 + e * 1.4)
        : S.bgSpeed;
  kw.animationSpeed += (target - kw.animationSpeed) * 0.35; // eased, so beats swell rather than jerk
}

// ---- short status notices (Spicy-style toasts)
let toastT;
window.notice = (text, ms = 3500) => {
  if (!S.notices) return;
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), ms);
};
addEventListener('offline', () => notice('Offline - lyrics and art may be missing until the network is back'));
addEventListener('online', () => {
  notice('Back online');
  if (!Lyrics.rank(P.lyrics)) retryLyrics(true);
});

// ---- track changes
const OUT = {
  slide: d => [
    { transform: 'none', opacity: 1 },
    { transform: `translateX(${-d * 18}%) scale(.92)`, opacity: 0 },
  ],
  fade: () => [{ opacity: 1 }, { opacity: 0 }],
  zoom: () => [
    { transform: 'none', opacity: 1 },
    { transform: 'scale(.8)', opacity: 0 },
  ],
  flip: d => [
    { transform: 'perspective(80vh) rotateY(0)', opacity: 1 },
    { transform: `perspective(80vh) rotateY(${-d * 75}deg)`, opacity: 0 },
  ],
  blur: () => [
    { filter: 'blur(0)', opacity: 1 },
    { filter: 'blur(3vh)', opacity: 0 },
  ],
  stack: () => [
    { transform: 'none', opacity: 1 },
    { transform: 'translateY(-12%) scale(.9)', opacity: 0 },
  ],
};
const IN = {
  slide: d => [
    { transform: `translateX(${d * 18}%) scale(.92)`, opacity: 0 },
    { transform: 'none', opacity: 1 },
  ],
  fade: () => [{ opacity: 0 }, { opacity: 1 }],
  zoom: () => [
    { transform: 'scale(1.12)', opacity: 0 },
    { transform: 'none', opacity: 1 },
  ],
  flip: d => [
    { transform: `perspective(80vh) rotateY(${d * 75}deg)`, opacity: 0 },
    { transform: 'perspective(80vh) rotateY(0)', opacity: 1 },
  ],
  blur: () => [
    { filter: 'blur(3vh)', opacity: 0 },
    { filter: 'blur(0)', opacity: 1 },
  ],
  stack: () => [
    { transform: 'translateY(14%) scale(1.05)', opacity: 0 },
    { transform: 'none', opacity: 1 },
  ],
};

// ---- song change ladder. Every route (button, swipe, song ended, Spotify's own controls) comes through here:
//   0 ms    Spotify names the song (onTrack): title + lyrics leave (200 ms). The cover stays where it is.
//   200 ms  swap(): title, artist, lyrics come in. The cover was decoded long ago in nearly every case (preload);
//           if not, the old cover stays until the new one is ready - never a blank or half-loaded frame.
//   cover   showArt(): in one frame the new cover crossfades in place with a small settle, the background spreads out
//           from the cover's centre (kawarp shader, or the CSS bloom for blur / gradient) and the accent colours switch.
//   +950ms  settled (P.settleAt): an animated cover (features.js) may fade in now, never mid-transition.
function swap(m, im, lyr, swiped, artDone) {
  const changed = P.shown && P.cur && P.cur.id !== m.id;
  // History for the cover swipe's "previous" side (up to 3 back, with lyrics, so going back is instant).
  P.hist ??= [];
  if (P.cur && P.cur.id !== m.id) {
    const back = P.hist.findIndex(h => h.id === m.id);
    if (back >= 0)
      P.hist.splice(0, back + 1); // went back: it (and anything after it) leaves the history
    else {
      P.hist.unshift({ ...P.cur, lyrics: P.lyrics });
      P.hist.length = Math.min(P.hist.length, 5);
    }
  }
  // A song Spotify just named starts at 0. Until its first beat the clock used to run on from the old song's position,
  // so the new lyrics were drawn minutes in (lines already sung, the view scrolled to the end) and then jumped back.
  // From the moment it was named, unless a beat came since. (A skip from this screen already reset it: swipeTo / songEnd.)
  const src = SRC[P.source];
  if (P.cur && P.cur.id !== m.id && src.track?.id === m.id && !(src.at >= src.trackAt)) {
    P.pos = 0;
    P.at = src.trackAt;
  }
  P.cur = { id: m.id, uri: m.uri, title: m.title, artist: m.artist, album: m.album, art: m.art, dur: m.dur };
  P.id = m.id;
  P.art = m.art;
  P.dur = m.dur || P.dur;
  P.lyrics = lyr;
  P.lyrHold = null; // (change())
  window.lyricStore?.put(m.id, lyr); // device copy for replays / offline (features.js)
  P.artistImg = artistImgs.get(m.id) ?? null;
  $('title').textContent = m.title || '';
  $('artist').textContent = m.artist || '';
  Lyrics.build(lyr);
  const mode = !changed ? 'none' : swiped ? 'landed' : 'swap';
  if (artDone) P.settleAt = Math.max(P.settleAt || 0, performance.now() + ms(700));
  else if (im || !m.art) showArt(m.art, im, mode, m.id);
  else
    art(m.art).then(i => {
      if (P.id === m.id && P.art === m.art) showArt(m.art, i, mode, m.id);
    });
  window.afterSwap?.(m);
  window.refreshNeighbours?.();
}

// mode: 'swap' (song change), 'landed' (a swipe card already shows it), 'quiet' (same song, better art), 'none'.
let artShown = null;
function showArt(url, im, mode, id) {
  const a = $('art'),
    old = artShown,
    blank = a.classList.contains('art-wait');
  const still = S.trackAnim === 'none' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  artShown = url;
  a.style.backgroundImage = url ? `url("${url}")` : 'none';
  a.classList.remove('art-wait');
  if (!still && blank)
    a.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms(320), easing: 'ease-out' }); // empty swipe card fills in
  else if (!still && old && old !== url && (mode === 'swap' || mode === 'quiet'))
    artFadeFrom(old, ms(mode === 'swap' ? 520 : 300));
  // The animated cover (features.js videoHandover): the old song's video leaves with its cover (a swipe took it off screen
  // with its card), and the new song's comes in with the change when it is already loaded - video to video, no still between.
  if (mode === 'swap' || mode === 'landed')
    window.videoHandover?.(mode, still ? 0 : ms(mode === 'swap' ? 520 : 300), id);
  // 'scale' (not 'transform'): the paused-shrink and swipe transforms on #art keep working underneath
  if (!still && mode === 'swap') a.animate([{ scale: 0.94 }, { scale: 1 }], { duration: ms(700), easing: SPRING });
  if (!still && (mode === 'swap' || mode === 'landed')) spread(url, im);
  else background(url, im);
  P.settleAt = performance.now() + ms(950);
}

// The cover's centre on screen, from layout (not the on-screen box: the cover may be mid-animation).
function artCentre() {
  let a = $('artbox'),
    x = innerWidth / 2,
    y = innerHeight / 2;
  if (a.offsetWidth) {
    x = a.offsetWidth / 2;
    y = a.offsetHeight / 2;
    for (; a; a = a.offsetParent) {
      x += a.offsetLeft;
      y += a.offsetTop;
    }
  }
  return [x, y];
}

// The new background spreads out from the cover. Kawarp does it in its blend shader (one GPU pass, no overlay);
// the CSS backgrounds get the bloom below; the rest (video, black, night) just switch.
function spread(url, im) {
  const [x, y] = artCentre(),
    night = document.body.classList.contains('night');
  if (!night && im && (S.bg === 'dynamic' || S.bg === 'artist') && kawarp()) {
    kw.setOrigin(x / innerWidth, y / innerHeight);
    kw.transitionDuration = ms(S.bgFade); // Settings -> Cover crossfade (a fixed 950 here overrode it from the first song change on)
    return background(url, im);
  }
  if (!night && url && (S.bg === 'blur' || S.bg === 'gradient')) return bloom(url, im, x, y);
  background(url, im);
}

// CSS backgrounds: a circle that looks like the new background grows from the cover (scaled, so it stays on the
// compositor), the real background switches under it once it covers the screen, then it goes.
let blooming = null; // lands the bloom in progress
function bloom(url, im, x, y) {
  blooming?.();
  const el = $('reveal');
  let look = { backgroundImage: `url("${url}")`, filter: '' };
  if (S.bg === 'gradient') {
    let cs = null;
    try {
      cs = im && colours(im);
    } catch (e) {}
    if (!cs) return background(url, im);
    look = { backgroundImage: `linear-gradient(135deg, ${cs.join(', ')})`, filter: 'none' };
  }
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) / 0.72 + 60; // past the feathered edge
  Object.assign(el.style, {
    display: 'block',
    width: `${2 * r}px`,
    height: `${2 * r}px`,
    left: `${x - r}px`,
    top: `${y - r}px`,
    ...look,
  });
  const anims = [
    el.animate([{ transform: 'scale(.05)' }, { transform: 'scale(1)' }], {
      duration: ms(900),
      easing: 'cubic-bezier(.25,.7,.25,1)',
      fill: 'forwards',
    }),
  ];
  let painted = false;
  const paintOnce = () => {
    if (!painted) {
      painted = true;
      background(url, im);
    }
  };
  const land = (blooming = () => {
    blooming = null;
    paintOnce();
    anims.forEach(a => a.cancel());
    el.style.display = 'none';
  });
  anims[0].finished.then(
    () => {
      if (blooming !== land) return;
      paintOnce(); // the real background is the same picture: a short fade hides the hand-over
      anims.push(
        el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms(260), easing: 'ease-out', fill: 'forwards' }),
      );
      anims[1].finished.then(
        () => blooming === land && land(),
        () => {},
      );
    },
    () => {},
  );
}

// Every version of a song's lyrics seen so far (the bridge's, the alternatives it sends along, the API's, the device
// copy), so Settings -> Lyrics sources can pick among them - also again when the order changes. The bridge sends
// Spicy-cache results raw ({spicy}) and Spotify/LRCLIB ones already normalized.
const pool = new Map(); // id -> [lyrics]
// A version picked by hand with the source pill (features.js) holds for that song: a better-ranked one arriving later,
// or a new order, doesn't take it away.
const picked = new Map(); // id -> 'Source:kind'
// Hindi / Punjabi script chosen (Settings -> Romanization): a blend in an Indic script beats a better-ranked version in
// Latin letters, which that setting can't convert (blend.js .script).
const scriptMode = () => S.roman === 'deva' || S.roman === 'guru';
const choose = id => {
  const have = pool.get(id) ?? [],
    k = picked.get(id);
  return (
    (k && have.find(h => `${h.source}:${h.kind}` === k)) ||
    (scriptMode() && have.find(h => h.script)) ||
    Lyrics.best(have)
  );
};
// the best text with a catalogue's word timing (blend.js), made again as better versions come in
function reblend(have) {
  const b = Blend.of(
      have.filter(h => h.source !== 'Blend'),
      Lyrics.rank,
      scriptMode(),
    ),
    old = have.findIndex(h => h.source === 'Blend');
  if (old >= 0) have.splice(old, 1);
  if (b) have.push(b);
}
function collect(id, l) {
  if (!l) return null;
  const one = x => (x?.spicy ? Lyrics.fromSpicy(x.spicy) : x);
  const have = pool.get(id) ?? [];
  const flat = x => (x ? [one(x), ...(x.alts ?? []).flatMap(flat)] : []);
  for (const x of flat(l))
    if (x?.lines?.length && !have.some(h => h.source === x.source && h.kind === x.kind)) have.push(x);
  reblend(have);
  pool.delete(id);
  pool.set(id, have);
  // Oldest first, but never the song on screen: preloads of the next songs (and a few quick skips) used to push it out,
  // and the lyrics pill (features.js) then lost its versions mid-song.
  while (pool.size > 8) {
    const old = [...pool.keys()].find(k => k !== P.id && k !== id);
    if (!old) break;
    pool.delete(old);
    picked.delete(old);
  }
  return choose(id) ?? { kind: 'none', lines: [] };
}
Settings.onChange(k => {
  // a new order (or a source switched off), or a script to read in: re-pick for the song on screen
  if (!['srcOrder', 'roman', '*'].includes(k) || !P.id || !pool.has(P.id)) return;
  if (k !== 'srcOrder') reblend(pool.get(P.id));
  const b = choose(P.id) ?? { kind: 'none', lines: [] };
  if (b !== P.lyrics) {
    P.lyrics = b;
    Lyrics.build(b);
  }
});

// Show lyrics for the playing song, but only if they beat what is on screen (Settings -> Lyrics sources).
function offerLyrics(id, lyr) {
  lyr = collect(id, lyr);
  if (!lyr || id !== P.id || lyr === P.lyrics) return;
  if (P.lyrics && Lyrics.rank(lyr) <= Lyrics.rank(P.lyrics) && !(lyr.script && scriptMode())) return;
  const first = !P.lyrics;
  P.lyrics = lyr;
  window.lyricStore?.put(id, lyr);
  Lyrics.build(lyr);
  // Opacity only, on the list: #lyrics may still be running the song-change animation (two animations on one element
  // replace each other mid-flight = a visible jump), and #lines' transform belongs to the scroll spring.
  $('lines').animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms(first ? 450 : 320), easing: 'ease-out' });
}

// Fill the gap while the source has nothing as good as the top of Settings -> Lyrics sources: the Spicy API by Spotify ID,
// and NetEase / QQ Music / Kugou by name, side by side. Each answer is offered as it lands; better ones replace worse.
function topUp(id) {
  if (Lyrics.rank(P.lyrics) >= Lyrics.top()) return;
  if (Api.enabled()) Api.get(id).then(l => offerLyrics(id, l));
  if (P.cur?.id === id) Api.find(P.cur).then(l => offerLyrics(id, l));
}

// The song on screen has no lyrics: why, for the note in their place (lyrics.js). sources: the way out is in Settings.
window.noLyricsWhy = () => {
  if (navigator.onLine === false) return { why: "You're offline. They load once the internet is back." };
  const off = [...new Set((pool.get(P.id) ?? []).map(h => h.source).filter(Boolean))];
  if (off.length)
    return { why: `${off.join(' and ')} ${off.length > 1 ? 'have' : 'has'} them, but is switched off.`, sources: true };
  return { why: 'None of your lyrics sources has them yet.' };
};
// Asks every source again, whatever plays the song. quiet: not asked for by a tap.
let retrying = '';
window.retryLyrics = async quiet => {
  const t = P.cur;
  if (!t || t.id !== P.id || retrying === t.id) return;
  retrying = t.id;
  Api.forget(t);
  const offer = l => (offerLyrics(t.id, l), l);
  const all = await Promise.all([
    Api.get(t.id).then(offer),
    Api.find(t).then(offer),
    Lrclib.get(t).then(offer, () => null),
  ]);
  retrying = '';
  if (P.id !== t.id || Lyrics.rank(P.lyrics)) return;
  Lyrics.rebuild(); // the reason may be another one now
  if (!quiet) notice(all.some(Boolean) ? 'Found, but that source is switched off' : 'Still no lyrics for this song');
};

async function onTrack(m) {
  // https covers, and the LyricDock Helper's (pc.js: http on the home network, on its own port)
  if (!/^(https:\/\/|http:\/\/[\d.]+:8977\/media\/art\/)[^"'()\\\s]+$/.test(m.art || '')) m.art = null;
  m.lyrics = collect(m.id, m.lyrics);
  // A cover swipe over several songs: Spotify reports each song it passes through - those never reach the screen.
  const sk = P.skip && performance.now() < P.skip.until ? P.skip : (P.skip = null);
  if (sk?.pass.has(m.id)) return;
  if (sk && m.id === sk.target && m.id !== P.id) {
    sk.early = m;
    return;
  } // confirmed before the card landed: applied at landing
  if (sk && m.id !== sk.target) P.skip = null; // Spotify went somewhere else (queue changed): follow it
  if (m.id === P.id) {
    // same song: lyrics arrived after the track, better ones replaced a fallback, or a swipe got confirmed
    P.optimistic = 0;
    if (sk) P.skip = null;
    if (m.art && m.art !== P.art) {
      P.art = m.art;
      P.cur && (P.cur.art = m.art);
      art(m.art).then(im => {
        if (P.id === m.id && P.art === m.art) showArt(m.art, im, 'quiet');
      });
    }
    offerLyrics(m.id, m.lyrics);
    topUp(m.id);
    return;
  }
  // A swipe that landed on a song we knew nothing about: its card is already in place, so no out-animation here.
  const sw = performance.now() < (P.swipeWait || 0);
  P.swipeWait = 0;
  change(m, sw);
}

// The visible change to song m (from Spotify, or started early from the preload: jump / songEnd).
async function change(m, sw) {
  const token = ++P.token;
  // The old lyrics hold still while they leave: the new song's first beat often lands in these 200 ms and scrolled
  // them back to their start mid-exit. swap() lets go.
  if (P.shown) P.lyrHold ??= now();
  // Next slides left, previous slides right. The bridge knows which (history), a phone tap knows too.
  const style = S.trackAnim,
    d = m.dir ?? (performance.now() - P.dirAt < 3000 ? P.dir : 1);
  const parts = [$('meta'), $('lyrics')]; // the cover never leaves: the change grows out of it (showArt)
  // Only the end keyframe: the leave starts from wherever the text is. A second skip during the first one's leave used to
  // pop the half-gone text back to full and fade it out again.
  const outDone =
    !sw && style !== 'none' && P.shown
      ? Promise.all(
          parts.map(
            (el, i) =>
              el.animate(OUT[style](d).slice(1), {
                duration: ms(200),
                delay: ms(i * 30),
                easing: 'cubic-bezier(.4,0,1,1)',
                fill: 'forwards',
              }).finished,
          ),
        )
      : Promise.resolve();
  // A decoded cover changes right away, together with the text leaving: the change starts on the press.
  const hot = !sw && P.shown && m.art && ready.get(m.art);
  if (hot) showArt(m.art, hot, 'swap', m.id);
  // The text never waits long for a cold cover: swap() keeps the old cover up and switches when this one decodes.
  const [im] = await Promise.all([Promise.race([art(m.art), sleep(260).then(() => null)]), outDone]);
  if (token !== P.token) return; // skipped again meanwhile
  const preLyr = pre.get(m.id)?.lyrics;
  swap(m, im, preLyr && Lyrics.rank(preLyr) >= Lyrics.rank(m.lyrics) ? preLyr : (m.lyrics ?? null), sw, !!hot);
  if (!Lyrics.rank(P.lyrics)) window.lyricStore?.get(m.id).then(l => offerLyrics(m.id, l)); // nothing yet: the device copy
  topUp(m.id);
  const sk = P.skip; // started early and Spotify confirmed during the out-animation: take its details now
  if (sk?.early?.id === m.id) {
    const e = sk.early;
    sk.early = null;
    onTrack(e);
  }
  parts.forEach((el, i) => {
    el.getAnimations().forEach(a => a.cancel());
    if (style !== 'none' && !sw && P.shown)
      el.animate(IN[style](d), { duration: ms(520), delay: ms(i * 50), easing: EASE, fill: 'backwards' });
  });
  P.shown = true;
}

// The previous cover laid over the new one and faded out: an old -> new crossfade with no empty frame.
function artFadeFrom(url, dur) {
  const a = $('art'),
    x = document.createElement('div');
  x.className = 'art-x';
  x.style.backgroundImage = `url("${url}")`;
  a.append(x);
  x.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur, easing: 'ease-in-out', fill: 'forwards' }).onfinish =
    () => x.remove();
}

function onPreload(m) {
  m.lyrics = collect(m.id, m.lyrics);
  pre.set(m.id, m);
  if (pre.size > 6) pre.delete(pre.keys().next().value);
  art(m.art).then(im => {
    try {
      if (im) colours(im);
    } catch (e) {}
  }); // warm the decode and the colours now
  // after: the song it follows. One for a song the source has already left (a late answer) is never "next".
  m.for = idOf({ uri: m.after });
  const now = SRC[P.source].track?.id || P.skip?.target || P.id;
  if (!m.for || !now || m.for === now) window.afterPreload?.(m);
  // Warm the API cache for the next song too, and keep whichever is better for when it starts.
  if (Lyrics.rank(m.lyrics) < Lyrics.top())
    for (const ask of [Api.get(m.id), Api.find(m)])
      ask.then(l => {
        m.lyrics = collect(m.id, l) ?? m.lyrics;
      });
}

// ---- liked + audio quality (sent with every heartbeat)
function onMeta(m) {
  if (m.repeat !== undefined && !(performance.now() < P.modeLock)) P.repeat = m.repeat; // 2 = this song on repeat: no early change at its end (modeLock: features.js)
  if (Number.isFinite(m.volume) && !(performance.now() < P.volLock)) {
    $('vol').value = m.volume;
    window.volMuted?.();
  }
  $('ctl').classList.toggle('has-vol', Number.isFinite(m.volume) && S.showVolume);
  if (typeof m.liked === 'boolean' && performance.now() > P.heartLock) {
    P.liked = m.liked;
    $('heart').classList.toggle('on', m.liked);
  }
  if (m.quality !== undefined && m.quality !== P.quality) {
    P.quality = m.quality;
    // Spotify's playbackQuality.bitrateLevel: 1 Low, 2 Normal, 3 High, 4 Very high, 5 Lossless, 6 Lossless 24-bit.
    document.body.classList.toggle('q-lossless', /lossless|hifi|hi-fi/i.test(String(m.quality)) || m.quality >= 5);
    window.qualityChanged?.();
  }
}

// ---- play / pause
function setPlaying(p, animate) {
  if (p === P.playing && !animate) return;
  P.playing = p;
  document.body.classList.toggle('paused', !p);
  $('ppIcon').setAttribute('d', p ? PAUSE : PLAY);
  if (!animate) return;
  if (S.ppAnim === 'both' || S.ppAnim === 'pulse') {
    $('pulseIcon').setAttribute('d', p ? PLAY : PAUSE);
    $('pulse').animate(
      [
        { opacity: 0, transform: 'scale(.6)' },
        { opacity: 1, transform: 'scale(1)', offset: 0.3 },
        { opacity: 0, transform: 'scale(1.25)' },
      ],
      { duration: ms(700), easing: 'ease-out' },
    );
  }
  if (S.ppAnim === 'ripple') {
    $('ripple').animate(
      [
        { transform: 'scale(.4)', opacity: 0.9 },
        { transform: 'scale(2.4)', opacity: 0 },
      ],
      { duration: ms(800), easing: 'ease-out' },
    );
  }
}

function onPos(m) {
  if (performance.now() < P.optimistic && +m.pos > 3000) return onMeta(m);
  if (
    performance.now() < P.seekUntil &&
    Math.abs(+m.pos - (P.seekTo + (P.playing ? performance.now() - P.seekAt : 0))) > 1200
  )
    return onMeta(m);
  // A beat over half a second behind the running clock is nearly always a late one: the Web API's progress lags at times,
  // a WebRTC beat can arrive after a newer one, a source switch replays its last beat. Following it pulled the lyrics a
  // second back, then forward again on the next beat. A real jump back (a seek on the computer, the song restarted) is
  // taken once the next beat says the same. Not right after a song change (from when Spotify names it, not when the
  // screen shows it: its first beat often comes before the swap), where the first beats correct the start.
  const t = performance.now(),
    changed = Math.max(P.curAt || 0, SRC[P.source].trackAt || 0);
  // A beat at the very start is a restart (repeat one, "previous" late in a song): taken at once too.
  const back =
    P.playing && m.playing && P.at > 0 && t - changed > 2500 && +m.pos > 3000 ? P.pos + t - P.at - (+m.pos || 0) : 0;
  if (back > 500 && !(P.backAt && Math.abs(P.backPos + t - P.backAt - +m.pos) < 400)) {
    P.backPos = +m.pos;
    P.backAt = t;
    return onMeta(m);
  }
  P.backAt = 0;
  const had = P.at > 0;
  P.pos = +m.pos || 0;
  P.at = performance.now();
  if (m.dur) P.dur = +m.dur;
  if (m.via) P.via = m.via;
  onMeta(m);
  // After a tap, beats still carrying the old play state are ignored until the source agrees (or 2.5 s pass): a fixed
  // 400 ms let a slow answer (the Web API takes ~0.5-1 s) undo the pause and redo it - three pulses for one tap.
  if (P.lockUntil && !!m.playing === P.playing) P.lockUntil = 0;
  if (performance.now() > P.lockUntil) setPlaying(!!m.playing, had && !!m.playing !== P.playing);
  window.afterPos?.(m);
}

// ---- sources. The bridge (native -> dock()) and the Web API (spotify.js) both produce track/pos/preload; each
// keeps its latest state and only the active one reaches the screen. Auto: whichever is actually playing, the
// desktop bridge winning ties; switching replays the new source's state so the screen catches up instantly.
// pc (pc.js) and phone (phone.js): any app playing on the PC (through the LyricDock Helper) or on this Android phone,
// after the two Spotify sources (they know the Spotify track).
const SRC = {
  bridge: { at: 0, playing: false },
  web: { at: 0, playing: false },
  pc: { at: 0, playing: false },
  phone: { at: 0, playing: false },
  listen: { at: 0, playing: false }, // listen.js: the song playing nearby, named by its sound (only when asked to)
};
P.source = 'bridge';
function dock(m) {
  if (m.type === 'shazam') return Listen.answer(m); // this phone's own request (listen.js), not the bridge
  route('bridge', m);
}
Rtc.onMessage(m => route('bridge', m)); // same bridge, reached over WebRTC instead of adb
Web.onMessage(m => route('web', m));
Phone.onMessage(m => route('phone', m));
Pc.onMessage(m => route('pc', m));
Listen.onMessage(m => route('listen', m));

function route(src, m) {
  window.miniFeed?.(src, m); // an open miniplayer gets everything this copy hears (mini.js)
  const s = SRC[src];
  s.heard = performance.now(); // any message proves the link is up (see 'stale' in the frame loop)
  if (m.type === 'track') {
    s.track = m;
    s.trackAt = performance.now();
  } else if (m.type === 'preload') s.preload = m;
  else if (m.type === 'pos') {
    s.pos = m;
    s.at = performance.now();
    s.playing = !!m.playing;
  } else return handle(m); // api / hello / presets / auth / diag: source-independent
  if (src === P.source) handle(m);
  if (m.type === 'pos') decideSource();
}

// How long a source may say nothing: the web is asked now and then, this phone's player reports every 4 s while the app is
// hidden (and its changes at once), the others every second or faster.
const quiet = k => (k === 'web' || k === 'phone' ? 7000 : 2500);
// The song playing in a player on this phone, by its own clock: {id, pos}, or null.
window.phoneSong = () => {
  const s = SRC.phone,
    gone = performance.now() - s.at;
  return s.playing && s.track && gone < 7000 ? { id: s.track.id, pos: (s.pos.pos || 0) + gone } : null;
};

function decideSource() {
  const t = performance.now(),
    // Auto: the first that plays, else the first Spotify source still heard. Listen first: it only runs when asked to.
    ORDER = ['listen', 'bridge', 'web', 'pc', 'phone'],
    live = k => t - SRC[k].at < quiet(k);
  const want =
    S.source !== 'auto'
      ? S.source
      : (ORDER.find(k => live(k) && SRC[k].playing) ?? ['bridge', 'web'].find(live) ?? P.source);
  Web.setWanted(S.source === 'web' || (S.source === 'auto' && !(live('bridge') && SRC.bridge.playing)));
  if (want === P.source) return;
  P.source = want;
  P.upq = []; // the other source's queue
  window.refreshNeighbours?.(300);
  if (P.shown)
    notice(
      {
        web: 'Following your Spotify account',
        pc: `Following ${Pc.app() || 'music on your PC'}`,
        phone: `Following ${Phone.app() || 'music on this phone'}`,
        listen: 'Following the music around you',
      }[want] ?? 'Following Spotify on the computer',
    );
  const s = SRC[want];
  for (const m of [s.track && { ...s.track, dir: 1 }, s.preload, s.pos]) if (m) handle(m);
}
setInterval(decideSource, 1000);
// Spotify's device type where it plays (Computer, Smartphone, Tablet...), from whichever source is on screen; '' = unknown.
window.playingOnType = () => (performance.now() - SRC[P.source].at < 10000 && SRC[P.source].pos?.dtype) || '';
decideSource(); // a saved sign-in starts polling now, not a second in

function handle(m) {
  if (m.type === 'track') onTrack(m);
  else if (m.type === 'preload') onPreload(m);
  else if (m.type === 'pos') onPos(m);
  else if (m.type === 'api') Api.onResponse(m);
  else if (m.type === 'artist') onArtist(m);
  else if (m.type === 'audio') onAudio(m);
  else if (m.type === 'hello') {
    // bridge (re)connected: desktop-side settings + presets
    if (Settings.fresh && !P.gotHello && m.last) Settings.load(m.last);
    try {
      localStorage.setItem('dock:pcSeen', '1');
    } catch (e) {} // install.js: this screen uses Spotify on a computer
    Settings.setPresets(m.presets);
    P.gotHello = true;
    send({ type: 'schema', schema: Settings.schema(), S, builtins: Settings.BUILTIN, defaults: Settings.defaults }); // lets Spotify's LyricDock panel render these settings
    if (!m.paired) send({ type: 'pair', code: Rtc.code }); // hand the pairing code over the link we already have
  } else if (m.type === 'set')
    Settings.setRemote(m.k, m.v); // changed from the desktop panel
  else if (m.type === 'load' && m.S && typeof m.S === 'object') Settings.load(m.S);
  else if (m.type === 'presets') Settings.setPresets(m.presets);
  else if (m.type === 'auth') Web.onAuth(m);
  else if (['list', 'album', 'acted', 'canvas'].includes(m.type)) window.onExtra?.(m);
  else if (m.type === 'browse') window.dockBrowse?.(m.uri);
  else if (m.type === 'wake') window.dockWake?.();
  else if (m.type === 'update') {
    P.update = m;
    Settings.render();
    if (m.state === 'installing') notice(`Updating LyricDock${m.version ? ` to v${m.version}` : ''}…`, 6000);
  }
}

// ---- automatic pairing by Spotify account: listen while signed in; a desktop asking shows the Allow prompt.
let denyAsk = null; // the question on screen: a second computer asking answers it with no, instead of sharing its buttons
Rtc.onAsk(
  (name, digits) =>
    new Promise(resolve => {
      denyAsk?.();
      $('pairName').textContent = name;
      $('pairDigits').textContent = digits;
      document.body.classList.add('pair-ask');
      const done = ok => {
        document.body.classList.remove('pair-ask');
        clearTimeout(t);
        denyAsk = null;
        if (ok) notice(`Paired with ${name}`);
        resolve(ok);
      };
      $('pairAllow').onclick = () => done(true);
      $('pairDeny').onclick = () => done(false);
      const t = setTimeout(() => done(false), 60000); // unanswered: treat as deny
      denyAsk = () => done(false);
    }),
);
setInterval(() => {
  Web.refreshUserId();
  const uid = Web.userId();
  if (uid) Rtc.watchAccount(uid);
}, 5000);

// ---- app updates (native Updater: GitHub Releases, silent install as device owner)
let appVersion = '';
try {
  appVersion = Dock.version();
} catch (e) {}
// What took the app down last time (CrashLog.java: a crash, or the page's renderer dying and being restarted).
try {
  window.lastCrash = Dock.lastCrash() || '';
} catch (e) {
  window.lastCrash = '';
}
if (window.lastCrash) {
  console.warn('LyricDock recovered:', window.lastCrash);
  setTimeout(() => {
    notice('LyricDock restarted after a problem - it has been noted', 4000);
    send({ type: 'crashlog', text: window.lastCrash.slice(-4000) });
  }, 4000);
}
// Native call first: a broken settings render must never stop the app from updating (that's how fixes arrive).
window.checkUpdate = install => {
  P.update = { state: 'checking' };
  try {
    Dock.setChannel(S.channel);
  } catch (e) {}
  try {
    Dock.checkUpdate(!!install);
  } catch (e) {}
  try {
    Settings.render();
  } catch (e) {}
};
window.updateStatus = () => {
  const u = P.update,
    v = `v${appVersion || '?'}`,
    nv = u?.version ? `v${u.version}` : 'a new version'; // the web knows no number
  if (!u) return v;
  return (
    {
      checking: `${v} · checking…`,
      current: `${v} · up to date`,
      available: `${v} · ${nv} available`,
      installing: `${v} · installing ${nv}…`,
      error: `${v} · update check failed (${u.version})`,
    }[u.state] ?? v
  );
};
const autoUpdate = () => S.autoUpdate && checkUpdate(true);
setTimeout(autoUpdate, 15000); // shortly after start
setInterval(autoUpdate, 6 * 3600 * 1000); // and every 6 hours (fallback: the ping below is the fast path)

// Update ping: scripts/ping-update.ps1 (run by release.ps1) publishes "update" to this ntfy topic, and every open
// dock checks GitHub at once and installs - also with the regular checks switched off, so a release rolls out in seconds.
// The ping carries nothing trusted: it only starts the normal check, and Android installs nothing that isn't signed
// with our key. Reconnects resume from the last message seen, so a ping sent while offline still arrives (ntfy
// keeps messages 12 h). ponytail: public topic; worst case a stranger makes docks check GitHub early.
const PING = 'https://ntfy.losthusky.qzz.io/lyricdock-update-ping-v1'; // self-hosted ntfy (docs/ntfy.md)
let lastPing = 0,
  retry = 5000;
(function listen(since) {
  let es;
  try {
    es = new EventSource(`${PING}/sse?since=${since}`);
  } catch (e) {
    return;
  }
  es.onopen = () => {
    retry = 5000;
  };
  es.onmessage = e => {
    let m;
    try {
      m = JSON.parse(e.data);
    } catch (_) {
      return;
    }
    if (m.event !== 'message') return;
    since = m.id;
    if (!/^update\b/.test(m.message || '') || Date.now() - lastPing < 60000) return;
    lastPing = Date.now();
    checkUpdate(true);
  };
  es.onerror = () => {
    es.close();
    setTimeout(() => listen(since), retry);
    retry = Math.min(retry * 2, 300000);
  };
})(Math.floor(Date.now() / 1000));
// The path we control: every release rewrites extension/version.json on GitHub (release.ps1), and every open dock
// reads that 30-byte file every 5 minutes. A newer version there installs also with the regular checks switched off, so a
// release reaches every open phone within ~5-10 min even when the ntfy ping is missed.
const VERSION_URL = 'https://raw.githubusercontent.com/DhakadG/lyricdock/main/extension/version.json';
const newer = (a, b) => {
  const x = String(a).split('.').map(Number),
    y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
async function pollVersion() {
  try {
    const v = await (await fetch(VERSION_URL, { cache: 'no-store' })).json();
    const want =
      S.channel === 'beta' && !window.LYRICDOCK_WEB && v.beta && newer(v.beta, v.version) ? v.beta : v.version; // betas aren't deployed to the web
    if (
      appVersion &&
      want &&
      newer(want, appVersion) &&
      P.update?.state !== 'installing' &&
      Date.now() - lastPing > 60000
    ) {
      lastPing = Date.now();
      checkUpdate(true);
    }
  } catch (e) {} // offline: next round
}
setTimeout(pollVersion, 20000);
setInterval(pollVersion, 5 * 60 * 1000 + Math.random() * 30000); // a little jitter so a room of docks doesn't hit GitHub in step

// ---- controls
let hideT;
window.showUi = on => {
  clearTimeout(hideT);
  if (on && document.body.classList.contains('art-ctl')) {
    // The cover shrinks (from its top edge) just enough for the controls to fit under it.
    // The controls take the title's place under the cover (it fades out), and the cover gives up only what's missing.
    // #meta's resting place: with the controls up it slides 3vmin down (style.css), and measuring it there (every later
    // showUi: a button tap, the web's mouse move) grew the cover again a moment after it had shrunk.
    const shift = el => {
      const t = getComputedStyle(el).transform;
      return t && t !== 'none' ? new DOMMatrix(t).f : 0;
    };
    const r = $('artbox').getBoundingClientRect(),
      moved = shift($('artbox')),
      box = { top: r.top - moved, bottom: r.bottom - moved },
      w = r.width,
      h = $('ctl').offsetHeight,
      gap = w * 0.04;
    const my = shift($('meta')),
      // Portrait: the quick bar hangs over the cover's top edge, so the cover moves down clear of it.
      qs = innerHeight > innerWidth && S.qsEnabled ? $('qs') : null,
      dy = qs ? Math.max(0, qs.offsetTop + qs.offsetHeight + w * 0.03 - box.top) : 0,
      meta = $('meta').getBoundingClientRect();
    const room = (meta.height && meta.top - my >= box.bottom - 2 ? meta.bottom - my : box.bottom) - box.top;
    const tl = $('tl').getClientRects().length ? $('tl').offsetHeight + gap * 0.5 : 0; // the timeline rides under the shrunk cover
    const s = w ? Math.min(0.94, Math.max(0.5, (room - h - gap - tl - dy) / w)) : 0.9;
    document.documentElement.style.setProperty('--art-dy', `${dy.toFixed(1)}px`);
    document.documentElement.style.setProperty('--art-mini', s.toFixed(3));
    document.documentElement.style.setProperty('--ctl-top', `${(s * w + gap + tl).toFixed(1)}px`);
    document.documentElement.style.setProperty('--tl-dy', `${((s - 1) * w).toFixed(1)}px`);
  }
  document.body.classList.toggle('ui', on);
  window.uiShown?.(on);
  if (on)
    hideT = setTimeout(() => {
      if (!document.body.classList.contains('qs-open')) document.body.classList.remove('ui');
    }, S.hideAfter * 1000);
};
// The controls appear on a tap, not on every touch: scrolling the lyrics or swiping must not pop them up. A tap on a lyric line
// seeks (Settings -> Tap a line to jump to it) instead; the cover handles its own taps (swipe.js).
document.addEventListener(
  'click',
  e => {
    if (!Gesture.tap() || e.target.closest?.('#settings, #qpanel, #listPanel, #pairAsk, #news, #setup, #installChip'))
      return;
    // The cover: a finger's tap is swipe.js's (it waits for a double tap); a mouse click toggles the controls here.
    // (e.detail > 1: the second click of a double-click, which likes - it must not also hide the controls the first one showed)
    if (
      document.body.classList.contains('art-ctl') &&
      e.target.closest?.('#artbox') &&
      !e.target.closest('#ctl, button')
    )
      return Gesture.touch() || e.detail > 1 ? undefined : showUi(!document.body.classList.contains('ui'));
    const onLine =
      S.tapSeek && e.target.closest?.('#lyrics:not(.static) .ln:not(.dots):not(.credits):not(.skel):not(.empty)');
    if (onLine && !document.body.classList.contains('ui')) return;
    showUi(true); // (buttons inside the controls just keep them up)
  },
  true,
);
// Commands go to whichever source is on screen.
const control = (c, arg) =>
  window.LYRICDOCK_MINI
    ? window.miniHost?.({ ctl: [c, arg] })
    : P.source === 'web'
      ? Web.control(c, arg)
      : P.source === 'phone'
        ? Phone.control(c, arg)
        : P.source === 'pc'
          ? Pc.control(c, arg)
          : P.source === 'listen'
            ? c === 'toggle' && Listen.stop() // nothing to control: play / pause stops listening
            : send({ type: 'cmd', cmd: c, ms: arg, v: arg });
// Spotify refused a command (spotify.js): drop the optimistic state so its next answer puts the screen back.
window.controlFailed = () => {
  cmdGen++;
  P.skip = null;
  P.optimistic = 0;
  P.swipeWait = 0;
  P.lockUntil = 0;
  P.seekUntil = 0;
  P.volLock = 0;
  P.modeLock = 0;
};
const cmd = (c, dir) => {
  control(c);
  if (dir) {
    P.dir = dir;
    P.dirAt = performance.now();
  }
};
// ---- cover swipe (swipe.js): the songs on either side, and committing a swipe of 1-3 songs.
// Next: the preloaded song, then the queue (fetched on every song change). Previous: what this phone showed before.
P.upq = [];
const idOf = x => x?.id || (/^spotify:local:/.test(x?.uri || '') ? x.uri : (x?.uri || '').split(':')[2]) || null; // (files of your own: spotify.js idOf)
window.neighbours = () => {
  // A skip still on its way to the screen (Next pressed twice quickly): count from where it is going, or the second press
  // aimed at the same song as the first and the screen changed twice, the second time when Spotify named the real one.
  const sk = P.skip && performance.now() < P.skip.until ? P.skip : null,
    id = sk?.target || P.id;
  // The queue names the order. One that doesn't have this song in it belongs to another moment: then only the preload counts.
  const q = P.upq,
    at = q.findIndex(x => idOf(x) === id),
    known = P.next?.id && P.next.id !== id && (!P.next.for || P.next.for === id) ? P.next : null;
  const next = [];
  for (const x of at >= 0 ? q.slice(at + 1) : [])
    if (next.length < 3 && idOf(x) && idOf(x) !== id && !next.some(n => n.id === idOf(x)))
      next.push(
        known?.id === idOf(x)
          ? { ...known, qid: x.qid }
          : {
              id: idOf(x),
              uri: x.uri,
              title: x.title,
              artist: x.sub,
              art: x.big || x.art,
              dur: x.dur,
              qid: x.qid,
            },
      );
  if (!next.length && known) next.push(known);
  return { next, prev: (P.hist || []).slice(0, 3) };
};
// Each source is asked for its own queue (the computer's used to stand in for every source but the account).
let qFetchT = 0,
  qTries = 0;
const askQueue = () => {
  if (P.source === 'bridge') return send({ type: 'list', which: 'queue' });
  const own = P.source === 'phone' ? Phone.queue() : null; // the player's own list, where it shares one
  const account =
    P.source === 'web' || (P.source === 'phone' && /^[A-Za-z0-9]{22}$/.test(P.id || '') && Web.loggedIn());
  // (Empty: players share only part of it. The account knows better, and onQueue takes its word for this very song only.)
  if (own && (own.items.length || !account)) return onQueue(own);
  if (account)
    Web.list('queue')
      .then(r => onQueue(r))
      .catch(() => {});
};
window.refreshNeighbours = (wait = 900) => {
  clearTimeout(qFetchT);
  qTries = 0;
  qFetchT = setTimeout(askQueue, wait);
};
window.onQueue = r => {
  if (!r || r.error || !Array.isArray(r.items)) return; // (no answer says nothing about what comes next)
  // A queue read while Spotify was still changing songs is the old song's: ask again instead of believing it.
  const sk = P.skip && performance.now() < P.skip.until ? P.skip : null,
    on = sk?.target || P.id;
  if (r.now && idOf(r.now) !== on && (sk || r.now.title !== P.cur?.title)) {
    if (qTries++ < 3) {
      clearTimeout(qFetchT);
      qFetchT = setTimeout(askQueue, 1200);
    }
    return;
  }
  P.upq = [{ ...r.now, uri: r.now?.uri, id: on }, ...r.items].slice(0, 12);
  if (!r.items.length && !sk && P.next?.for === on) P.next = null; // it was the last one: what was next is gone
  const nb = window.neighbours().next;
  // Something was queued or reordered since the preload: that is the next song now.
  if (!sk && nb[0] && nb[0].id !== P.next?.id)
    onPreload({
      type: 'preload',
      ...nb[0],
      album: '',
      ahead: 1,
      after: /^spotify:/.test(on) ? on : `spotify:track:${on}`,
      lyrics: null,
    });
  for (const x of nb) art(x.art); // decode now, so a swipe never waits for a cover
};
// Songs added, removed or shuffled in Spotify while this one plays: look again now and then, and on coming back.
setInterval(() => P.playing && !document.hidden && !P.skip && window.refreshNeighbours(0), 20000);
document.addEventListener('visibilitychange', () => document.hidden || window.refreshNeighbours(300));
// Commands in order, each after the last was answered: Spotify drops a burst of skips sent in the same instant.
let cmdChain = Promise.resolve(),
  cmdLeft = 0,
  cmdGen = 0,
  cmdAt = 0; // when the last one was answered
const queueCmd = (c, arg) => {
  const gen = cmdGen;
  cmdLeft++;
  cmdChain = cmdChain
    .then(async () => {
      if (gen !== cmdGen) return; // one before it was refused (controlFailed): the rest would land anywhere
      await Promise.race([control(c, arg), sleep(4000)]);
      await sleep(170);
    })
    .catch(() => {})
    .finally(() => {
      cmdLeft--;
      cmdAt = performance.now();
    });
};
const sendSkips = (n, dir) => {
  for (let i = 0; i < n; i++) queueCmd(dir > 0 ? 'next' : 'prev', dir > 0 ? undefined : { hard: true });
};
window.swipeTo = k => {
  const n = Math.abs(k),
    nb = window.neighbours(),
    list = k > 0 ? nb.next : nb.prev,
    t = list[n - 1] || null,
    now = performance.now();
  // A player that shares its queue is sent straight to the song. Otherwise one press per song - and "previous" more than
  // 3 s into a song only restarts it, so one extra press goes back the first song (the account's does that itself).
  if (k > 0 && P.source === 'phone' && t?.qid != null) queueCmd('skipTo', t.qid);
  else sendSkips(n + (k < 0 && P.source !== 'web' && pos() > 3000 ? 1 : 0), k);
  P.dir = Math.sign(k);
  P.dirAt = now;
  P.skipAt = now;
  setTimeout(settleSkip, 5200, now, true); // after the skip window, whatever happened
  if (!t?.id) {
    P.swipeWait = now + 5000;
    return null;
  } // unknown song: the card lands empty, Spotify fills it in
  const prevSkip = P.skip && now < P.skip.until ? P.skip : null;
  const pass = new Set([
    ...(prevSkip ? [...prevSkip.pass, prevSkip.target] : []),
    ...list.slice(0, n - 1).map(x => x.id),
    P.id,
  ]);
  pass.delete(t.id);
  // path: every song from the one it left to the one it's going to, to finish the job if Spotify drops a skip on the way.
  const from = prevSkip?.target || P.id,
    way = [from, ...list.slice(0, n).map(x => x.id)],
    path = !prevSkip
      ? way
      : prevSkip.path && prevSkip.dir === Math.sign(k)
        ? [...prevSkip.path, ...way.slice(1)]
        : null;
  P.skip = {
    target: t.id,
    pass,
    until: now + 5000,
    passed: k > 0 ? list.slice(0, n - 1) : [],
    path,
    dir: Math.sign(k),
    fixes: 0,
  };
  // Going back: the songs just left are the next ones again.
  if (k < 0) {
    const at = P.upq.findIndex(x => idOf(x) === from),
      left = at >= 0 ? P.upq.slice(at) : P.cur?.id === from ? [{ ...P.cur, sub: P.cur.artist }] : [];
    P.upq = left.length
      ? [
          ...list
            .slice(0, n)
            .reverse()
            .map(x => ({ ...x, sub: x.artist, qid: undefined })),
          ...left,
        ].slice(0, 12)
      : [];
  }
  P.optimistic = now + 5000;
  P.pos = 0;
  P.at = now;
  P.dur = t.dur || P.dur; // old-song beats ignored until Spotify confirms (or the skip window ends)
  return t;
};
// A skip burst can end somewhere other than where the phone went (Spotify dropped a skip, the queue changed), and the
// songs it passed are ignored while it runs - so nothing would ever correct the screen. Once the source has been quiet
// for a moment, the song it named last is the truth. Before the final check (5.2 s) only a song named since the skip
// counts: the one named before it is the song the skip left, and going back to it (Spotify - the Web API above all -
// takes over 1.5 s to report the change) showed the new cover, then the old one, then the new one again.
function settleSkip(since, final) {
  const s = SRC[P.source],
    t = s.track;
  if (!t?.id || t.id === P.id || since !== P.skipAt) return; // a newer skip runs its own checks
  const now = performance.now(),
    sk = P.skip;
  // Nothing named since the skip (or since the missing ones were sent again): Spotify is still on its way, look again.
  if (!final && (s.trackAt || 0) < (sk?.sentAt ?? since))
    return void (sk && now < sk.until && setTimeout(settleSkip, 400, since, false));
  if (cmdLeft || now - (s.trackAt || 0) < 1200) return setTimeout(settleSkip, 400, since, final);
  // No word since well after the last skip was answered (a tunnel): what it said before is old news. Neither a dropped
  // skip (one more would overshoot) nor a reason to put the old song back.
  if ((s.at || 0) < cmdAt + 1500) return setTimeout(settleSkip, 400, since, final);
  if (final && sk?.fixes && now < sk.until) return setTimeout(settleSkip, sk.until - now, since, true);
  // Stopped on a song it should only have passed: Spotify dropped a skip. Send the ones still missing.
  const at = sk?.path ? sk.path.lastIndexOf(t.id) : -1;
  if (!final && at > 0 && at < sk.path.length - 1 && sk.fixes < 2 && now < sk.until) {
    sk.fixes++;
    sk.sentAt = now;
    sk.until = P.optimistic = now + 5000;
    sendSkips(sk.path.length - 1 - at, sk.dir);
    return setTimeout(settleSkip, 1500, since, false);
  }
  P.skip = null;
  P.swipeWait = 0;
  onTrack({ ...t });
}
// The card is in place: title, lyrics, colours switch in the same frame (the cover image is already decoded).
window.swipeLand = t => {
  const token = ++P.token,
    lyr = t.lyrics ?? pre.get(t.id)?.lyrics ?? null;
  art(t.art).then(im => {
    if (token !== P.token) return;
    swap(t, im, lyr, true);
    topUp(t.id);
    P.shown = true;
    setTimeout(settleSkip, 1500, P.skipAt);
    const sk = P.skip;
    if (sk?.target !== t.id) return;
    for (const x of sk.passed) P.hist.unshift({ ...x }); // skipped over = played, as far as Spotify's "previous" goes
    if (sk.early) {
      const m = sk.early;
      sk.early = null;
      onTrack(m);
    } // Spotify already confirmed it: take its details
  });
};
// Next / previous start on the press: the song is preloaded, so the change runs while Spotify catches up (~0.6 s) and
// its confirmation only fills in details (onTrack, same song). If Spotify goes somewhere else, it still wins.
function jump(k) {
  const t = window.swipeTo(k); // sends the command, arms the skip guard
  if (!t) {
    P.swipeWait = 0;
    return;
  } // nothing known: Spotify's answer animates as usual
  setTimeout(settleSkip, 1500, P.skipAt);
  change({ ...t, lyrics: t.lyrics ?? pre.get(t.id)?.lyrics ?? null, dir: Math.sign(k) }, false);
}
$('prev').onclick = () => (pos() > 3000 ? cmd('prev', -1) : jump(-1)); // late in a song, previous restarts it
$('next').onclick = () => jump(1);
// The song ran out and Spotify's next is known and decoded: change on time instead of ~0.5 s after the audio does.
let endFor = null;
function songEnd(real) {
  const t = P.next,
    now = performance.now();
  if (
    endFor === P.id ||
    !P.playing ||
    !P.dur ||
    real < P.dur - 150 ||
    P.repeat === 2 ||
    P.skip ||
    !t?.id ||
    t.id === P.id ||
    (t.for && t.for !== P.id)
  )
    return;
  endFor = P.id;
  if (!arts.has(t.art)) return;
  P.skip = { target: t.id, pass: new Set([P.id]), until: now + 5000, passed: [] };
  P.optimistic = now + 5000;
  P.pos = 0;
  P.at = now;
  P.dur = t.dur || P.dur;
  P.skipAt = now;
  setTimeout(settleSkip, 5200, now, true); // paused at the end, repeat, queue changed: Spotify's word wins
  change({ ...t, dir: 1 }, false);
}
$('pp').onclick = () => {
  P.pos = pos();
  P.at = performance.now();
  P.lockUntil = P.at + 2500;
  setPlaying(!P.playing, true);
  cmd('toggle');
};
$('heart').onclick = () => {
  P.liked = !P.liked;
  P.heartLock = performance.now() + 1500; // don't let an in-flight beat flip it back
  $('heart').classList.toggle('on', P.liked);
  $('heart').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }], {
    duration: ms(350),
    easing: EASE,
  });
  control('heart');
};
// Volume (both sources report 0-100). Ignore reports for a moment after dragging so it doesn't jump back.
// A drag fires dozens of inputs a second: send at most one every 300 ms (the last value always goes), or Spotify's
// rate limit trips and every command after it is dropped.
let volT = 0,
  volAt = 0;
$('vol').addEventListener('input', () => {
  P.volLock = performance.now() + 2000;
  clearTimeout(volT);
  volT = setTimeout(
    () => {
      volAt = performance.now();
      control('volume', +$('vol').value);
    },
    Math.max(0, volAt + 300 - performance.now()),
  );
});
$('gear').onclick = () => Settings.open();
$('sclose').onclick = () => Settings.close();
$('settings').addEventListener('click', e => {
  if (e.target.id === 'settings') Settings.close();
}); // tap outside the sheet
// Everything at once, and no undo: the first tap asks.
let resetT = 0;
$('sreset').onclick = () => {
  const b = $('sreset'),
    sure = b.classList.contains('sure');
  clearTimeout(resetT);
  const calm = () => {
    b.classList.remove('sure');
    b.textContent = 'Reset all';
  };
  if (sure) {
    calm();
    Settings.reset();
    return window.notice?.('All settings are back to their defaults');
  }
  b.classList.add('sure');
  b.textContent = 'Tap again';
  resetT = setTimeout(calm, 3000);
};
// A seek is applied at once; for a moment beats still carrying the old position (Spotify has not caught up) are ignored, so the
// bar and the lyrics do not jump back and forth.
const seek = t => {
  control('seek', t);
  P.pos = t;
  P.at = performance.now();
  P.seekTo = t;
  P.seekAt = P.at;
  P.seekUntil = P.at + 1200;
};
Lyrics.onSeek(seek);
// Edge bar: a tap seeks (while the controls show); a press-and-hold scrubs (features.js). Not on finger-down: that seeked
// before we knew whether the finger was tapping, holding or starting a scroll.
$('bar').addEventListener('click', e => {
  if (
    !document.body.classList.contains('ui') ||
    !P.dur ||
    !Gesture.tap() ||
    document.body.classList.contains('scrubbing')
  )
    return;
  const r = $('bar').getBoundingClientRect(); // (inset at the corners: not the whole width)
  seek(Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * P.dur));
});

// Keep-alive for the bridge: an adb-forwarded socket can stay "open" on the PC after the phone end dies,
// so the bridge reconnects when these stop arriving.
// Spotify reaches the phone through adb (USB, or wireless adb when the cable is out - see scripts/link.ps1),
// always via localhost on the PC: Chromium refuses ws:// from Spotify's https page to a LAN address.
let myIp = '',
  phoneModel = '',
  devBuild = false;
try {
  phoneModel = Dock.model();
  devBuild = Dock.dev();
} catch (e) {}
const refreshIp = () => {
  try {
    myIp = Dock.ip();
  } catch (e) {}
};
refreshIp();
setInterval(refreshIp, 10000);
setInterval(() => {
  send({ type: 'alive', ip: myIp, code: Rtc.code, name: phoneModel, ...(devBuild ? { dev: true } : {}) }); // dev: Spotify may dial the adb link
  // The computer-pairing hint, unless this screen follows a Spotify account (then it's just waiting for a song).
  if (!P.id)
    $('artist').textContent =
      S.source === 'web' || Web.loggedIn()
        ? ''
        : `In Spotify: LyricDock button → Devices → Find devices  ·  code ${Rtc.code}`;
}, 1000);

// ---- settings + presets live on the desktop too (Spicetify LocalStorage), so a new phone starts configured.
// Never the keys: they stay on the screen they were typed on (and in the LyricDock account, sync.js).
let syncT;
const noKeys = () => ({ ...S, apiKey: '', videoKey: '', spClientId: '' });
// Spotify's panel marks the settings that do nothing right now: tell it when that changes.
let inUse = '',
  inUseT = 0;
Settings.onChange(() => {
  clearTimeout(inUseT);
  inUseT = setTimeout(() => {
    const now = Settings.inUse();
    if (now !== inUse && P.gotHello) send({ type: 'schema', schema: Settings.schema() });
    inUse = now;
  }, 400);
});
Settings.onChange(() => {
  clearTimeout(syncT);
  syncT = setTimeout(() => send({ type: 'settings', S: noKeys() }), 400);
});
Settings.onPreset((action, name) => send({ type: 'preset', action, name, S: noKeys() }));
window.bridgeUp = () => performance.now() - SRC.bridge.at < 5000; // Spotify on the computer is talking to this screen

// ---- notch + rounded corners. Android reports the camera cutout's safe insets and each corner's radius
// (CSS px); they change with rotation. The progress bar floats just above the edge, and its ends are pulled
// in exactly as far as the corner curve needs at that height - flat screens get a full-width edge bar.
let insets = { l: 0, t: 0, r: 0, b: 0, rtl: 0, rtr: 0, rbl: 0, rbr: 0 };
window.setInsets = o => {
  insets = { ...insets, ...o };
  applyInsets();
};
const pullInsets = () => {
  try {
    setInsets(JSON.parse(Dock.insets()));
  } catch (e) {
    applyInsets();
  }
};
// Settings: while padding is being changed, lines show where content stops (accent = the notch side).
let guideT = 0;
window.flashGuide = () => {
  document.body.classList.add('pad-guide');
  clearTimeout(guideT);
  guideT = setTimeout(() => document.body.classList.remove('pad-guide'), 3000);
};
function applyInsets() {
  const man = S.edgeMode === 'manual',
    st = document.documentElement.style,
    px = v => `${Math.round(v * 10) / 10}px`;
  // Auto: the notch side gets exactly the cutout's safe inset (it moves with the rotation: top in portrait, left or
  // right in landscape), every other edge uses the whole screen. Manual: the notch side gets 'Notch side padding' (you
  // may go under the inset if your notch is small) and the other sides 'Side padding'.
  const side = man ? S.edgePad : 0,
    notch = v => (v > 0 ? (man ? S.notchPad : v) : null);
  st.setProperty('--sa-l', px(notch(insets.l) ?? side));
  st.setProperty('--sa-r', px(notch(insets.r) ?? side));
  st.setProperty('--sa-t', px(notch(insets.t) ?? 0));
  st.setProperty('--sa-b', px(notch(insets.b) ?? 0));
  let g = document.getElementById('padGuide');
  if (!g) {
    g = document.createElement('div');
    g.id = 'padGuide';
    g.innerHTML = '<i class="l"></i><i class="r"></i><i class="t"></i><i class="b"></i>';
    document.body.append(g);
  }
  for (const k of ['l', 'r', 't', 'b']) g.querySelector('.' + k).classList.toggle('notch', insets[k] > 0);
  const bar = r => {
    // raise by ~a quarter radius; inset = where the corner arc crosses that height
    if (r <= 0) return [0, 0];
    const y = Math.max(3, r * 0.25);
    return [y, r - Math.sqrt(r * r - (r - y) * (r - y)) + 4];
  };
  const [by, bx] = bar(man ? S.cornerPad : Math.max(insets.rbl, insets.rbr));
  const [ty, tx] = bar(man ? S.cornerPad : Math.max(insets.rtl, insets.rtr));
  st.setProperty('--bar-by', px(by));
  st.setProperty('--bar-bx', px(bx));
  st.setProperty('--bar-ty', px(ty));
  st.setProperty('--bar-tx', px(tx));
  if (typeof lyricRoom === 'function') setTimeout(lyricRoom, 60);
}

// ---- room for the lyrics to grow sideways (style.css #lyrics): how far the pane may reach past its own sides before it
// would touch something - the screen edge (plus the notch / manual edge padding), the cover column, the battery / time
// corner. Up to 6 vmin each side, re-measured whenever the pane changes size (rotation, layout, insets, controls).
const lyr = $('lyrics');
let roomL = 0,
  roomR = 0;
function lyricRoom() {
  const r = lyr.getBoundingClientRect();
  if (r.width < 20 || r.height < 20) return; // hidden (clock layouts): keep what we have
  const l0 = r.left + roomL,
    r0 = r.right - roomR; // the pane's own sides, without the room
  const root = getComputedStyle(document.documentElement),
    sa = k => parseFloat(root.getPropertyValue(k)) || 0;
  let minX = sa('--sa-l') + 4,
    maxX = innerWidth - sa('--sa-r') - 4;
  for (const id of ['left', 'stat']) {
    // neighbours beside the pane (vertically overlapping it)
    const e = $(id);
    if (!e || !e.getClientRects().length || getComputedStyle(e).display === 'none') continue;
    const b = e.getBoundingClientRect();
    // only what sits beside the lit middle of the pane counts - the top and bottom 15 % are faded out anyway (the battery)
    if (b.width < 2 || b.bottom <= r.top + r.height * 0.15 || b.top >= r.bottom - r.height * 0.15) continue;
    if (b.right <= l0 + 1) minX = Math.max(minX, b.right + 6);
    if (b.left >= r0 - 1) maxX = Math.min(maxX, b.left - 6);
  }
  const most = Math.min(innerWidth, innerHeight) * 0.06;
  const L = Math.round(Math.max(0, Math.min(most, l0 - minX))),
    R = Math.round(Math.max(0, Math.min(most, maxX - r0)));
  if (L === roomL && R === roomR) return;
  roomL = L;
  roomR = R;
  lyr.style.setProperty('--glx-l', `${L}px`);
  lyr.style.setProperty('--glx-r', `${R}px`);
}
new ResizeObserver(() => requestAnimationFrame(lyricRoom)).observe(lyr);
addEventListener('resize', () => requestAnimationFrame(lyricRoom));

// ---- settings -> page
function apply(k) {
  if (['edgeMode', 'edgePad', 'notchPad'].includes(k)) window.flashGuide?.();
  setTimeout(lyricRoom, 60); // a neighbour (cover side, battery corner) may have moved without the pane resizing
  const b = document.body;
  b.className = b.className
    .replace(/\b(layout|bg|align|prog|pp|scroll|art)-\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  b.classList.add(
    `layout-${S.layout}`,
    `bg-${S.bg}`,
    `align-${S.align}`,
    `prog-${S.progress}`,
    `pp-${S.ppAnim}`,
    `scroll-${S.scroll}`,
    `art-${S.artSide}`,
  );
  b.classList.toggle('no-accent', !S.accent);
  b.classList.toggle('no-lift', !S.lift); // without lift the words rest at full size, not the idle pose
  b.classList.toggle('no-spin', !S.spin);
  if (!S.showVolume) $('ctl').classList.remove('has-vol');
  b.classList.toggle('blurlines', S.blurLines);
  b.classList.toggle('times', S.times);
  b.classList.toggle('show-liked', S.showLiked);
  b.classList.toggle('heart-liked-only', S.heartLikedOnly);
  b.classList.toggle('no-motion-badge', !S.motionBadge);
  if (!k || k === '*' || k === 'orientation')
    try {
      Dock.setOrientation(S.orientation);
    } catch (e) {}
  applyInsets();
  const r = document.documentElement.style;
  r.fontSize = S.menuText === 1 ? '' : `${16 * S.menuText}px`; // menus are sized in rem, the player in vmin
  r.setProperty('--size', S.size);
  r.setProperty('--dim', S.bgDim);
  r.setProperty('--bgsat', S.bgSaturation); // Vibrance: the CSS backgrounds (kawarp gets it below)
  r.setProperty('--as', S.animSpeed);
  r.setProperty('--lw', S.weight);
  r.setProperty('--lgap', S.lineGap + 'vmin');
  r.setProperty('--lop', S.lineOpacity);
  r.setProperty('--blur', S.blurAmount + 'px');
  r.setProperty('--gk', S.glowStrength);
  Lite.show();
  placeCtl();
  if (kw) {
    kw.animationSpeed = S.bgSpeed;
    kw.warpIntensity = S.bgWarp;
    kw.blurPasses = S.bgBlur;
    kw.saturation = S.bgSaturation;
    kw.transitionDuration = S.bgFade;
  }
  if (!k || k === '*' || k === 'bg') art(P.art).then(im => background(P.art, im));
  if (kw && k === 'bgBeat') kw.animationSpeed = S.bgSpeed;
  if (k === '*' || ['roman', 'credits', 'letters', 'lettersMin', 'dots', 'dotsGap'].includes(k)) Lyrics.rebuild();
  requestAnimationFrame(() => {
    Lyrics.refresh();
    sizeBg();
  });
  window.afterApply?.(k);
}
// Controls: over the cover (Default/TV), in the always-visible deck (Player card), centred on screen otherwise. A tablet
// held upright (Default): always there, under the title beside the cover (style.css, same media query).
// (the viewport's own size, not matchMedia: at a resize event the media query can still hold the old answer)
function placeCtl() {
  const b = document.body,
    side = S.layout === 'split' && innerHeight > innerWidth && innerWidth / innerHeight >= 0.6,
    artCtl = !side && ['split', 'clocksplit'].includes(S.layout);
  b.classList.toggle('art-ctl', artCtl);
  b.classList.toggle('side-ctl', side);
  const to = artCtl ? $('artbox') : side ? $('meta') : S.layout === 'player' ? $('deck') : b;
  if ($('ctl').parentElement !== to) to.appendChild($('ctl')); // resize calls this too (rotation)
}
Settings.onChange(apply);
apply();
pullInsets();
setPlaying(false);
addEventListener('resize', () => {
  pullInsets();
  placeCtl();
  Lyrics.refresh();
  sizeBg();
});

// ---- progress bar: one linear animation over the whole song per bar, run by the compositor (smooth at any frame rate, no
// per-frame work). Re-synced only on seek / pause / new song / drift > 200ms. A Web Animation, not a CSS transition: a
// transition never starts on a bar that is hidden at that moment (the one under the cover outside its layouts, the Player
// card's), so a bar shown later - another layout, another progress style - sat full or frozen until the next seek. An
// animation's clock runs hidden or not, so every bar is right the moment it appears.
const F = { at: 0, pos: -1, playing: false, dur: 0 },
  fills = new Map();
function fillSync(p) {
  Object.assign(F, { at: performance.now(), pos: p, playing: P.playing, dur: P.dur });
  for (const f of [$('fill'), $('dfill'), $('tlfill')]) {
    // the edge bar, the Player card's bar and the one under the cover
    let a = fills.get(f);
    if (!a || a.effect.getTiming().duration !== Math.max(1, P.dur)) {
      a?.cancel();
      f.style.transition = f.style.transform = '';
      a = f.animate([{ transform: 'translateX(-100%)' }, { transform: 'translateX(0)' }], {
        duration: Math.max(1, P.dur),
        fill: 'both',
      });
      fills.set(f, a);
    }
    a.currentTime = P.dur ? Math.min(P.dur, Math.max(0, p)) : 0;
    if (P.playing && P.dur) a.play();
    else a.pause();
  }
}
// The finger on the timeline (features.js): that bar shows where it would seek; fillSync() hands it back.
window.fillPreview = frac => {
  const a = fills.get($('tlfill'));
  if (a) {
    a.pause();
    a.currentTime = frac * Math.max(1, P.dur);
  }
};
function fillCheck(p) {
  if (document.body.classList.contains('tl-drag')) return; // the finger is driving the bar
  const expected = F.pos + (F.playing ? performance.now() - F.at : 0);
  if (F.pos < 0 || F.playing !== P.playing || F.dur !== P.dur || Math.abs(p - expected) > 200) fillSync(p);
}
// ---- frame loop
const clock = t => {
  t = (Math.max(0, t) / 1000) | 0;
  return `${(t / 60) | 0}:${String(t % 60).padStart(2, '0')}`;
};
let lastT = performance.now(),
  lastSec = -1,
  lastPos = -1,
  rest = 0, // seconds that nothing has moved: paused, and every line has settled
  skipped = 0;
const linkLog = (window.linkLog = []);
(function tick(t) {
  requestAnimationFrame(tick); // first: an error in one frame must not stop the lyrics for good
  if (rest > 3 && ++skipped % 6) return; // a paused song needs no 60 looks a second
  const dt = Math.min(0.1, (t - lastT) / 1000) || 0.016;
  if (!rest && P.playing) Lite.frame(t - lastT);
  lastT = t;
  // Bridge beats every 500ms; the Web API is polled every 1s (3s while paused). Liveness is anything heard from the
  // source, not P.at: beats are deliberately ignored for a moment after a skip or seek, and a song change can queue a
  // big chunked track message ahead of them - neither is a lost link, so neither may flash "Reconnecting".
  const heard = SRC[P.source].heard;
  const stale = !(heard && performance.now() - heard < quiet(P.source));
  if (stale !== document.body.classList.contains('stale')) {
    document.body.classList.toggle('stale', stale);
    linkLog.push({ at: new Date().toLocaleTimeString(), stale }); // read over CDP when testing failover
    if (linkLog.length > 50) linkLog.shift();
  }
  const real = pos(),
    p = real - delay();
  songEnd(real);
  fillCheck(real);
  if (((real / 1000) | 0) !== lastSec && !document.body.classList.contains('tl-drag')) {
    lastSec = (real / 1000) | 0;
    $('tcur').textContent = $('dcur').textContent = $('tlcur').textContent = clock(real);
    $('tdur').textContent = $('ddur').textContent = $('tldur').textContent = clock(P.dur);
  }
  rest = !P.playing && real === lastPos && Lyrics.idle() ? rest + dt : 0;
  lastPos = real;
  Lyrics.update(P.lyrHold ?? p, dt, P.dur);
  beatBg(p);
})(performance.now());
