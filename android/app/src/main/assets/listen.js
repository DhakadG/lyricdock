// Playback source "Listen": names the song playing nearby by its sound, like Shazam, and follows it song after song
// until Stop. The microphone (or, in a desktop browser, a shared tab / screen) stays open into a 20 s ring buffer with
// a loudness meter; a fingerprint is made on this device from the last few seconds (shazam.js, ~2 KB) and Shazam names
// it, with where in the song the clip started. The phone app asks Shazam itself (ShazamFetch.java): LyricDock's server
// shares its addresses with everyone else on Cloudflare, so Shazam can refuse it for requests that aren't ours. The
// server (web/src/worker.js /lyrics/shazam) is the web app's way, and the phone's second one.
// Rhythm (after lyricsync.in): a first try once 3.5 s of sound were heard, then longer clips (up to 12 s) until it has a
// name; while following it, check again every ~10 s (6 s clips), ~15 s once two checks agreed, and just after the song
// should end - a jump over 1 s is taken, smaller drift blended in; quiet pauses the clock, sound coming back
// resumes it and checks sooner; 30 s of quiet, or 8 s past the song's end, means the next song. Lyrics and the Spotify
// match come from Named (phone.js), as for other songs known by name.
const Listen = (() => {
  const n = Named(),
    SERVER = 'https://app.lyricdock.losthusky.qzz.io/lyrics/shazam',
    SILENCE = 0.002, // held loudness (ear.hear) below this is "nothing playing"
    TAP = `registerProcessor('ld-tap', class extends AudioWorkletProcessor {
      constructor() { super(); this.b = new Float32Array(2048); this.n = 0; }
      process(i) { const c = i[0]; if (c && c.length) { const a = c[0], b = c[1];
        for (let k = 0; k < a.length; k++) { this.b[this.n++] = b ? (a[k] + b[k]) / 2 : a[k];
          if (this.n === 2048) { this.port.postMessage(this.b.slice(0)); this.n = 0; } } } return true; } });`;
  const now = () => performance.now();

  // ---- the ear: open audio, the last 20 s, how loud
  const ear = {
    on: false,
    kind: '',
    ctx: null,
    stream: null,
    nodes: [],
    rate: 48000,
    ring: null,
    w: 0,
    total: 0,
    lastWall: 0,
    audibleSince: 0,
    silentSince: 0,
    lastGap: 0,
    level: 0,
    heardAt: 0,
    poll: 0,
    async start(kind) {
      this.stop();
      // The phone app records natively (NativeEar.java): the page's own mic is opened as for a call, which takes
      // Bluetooth earbuds' mic and cuts the music playing into them.
      if (kind === 'mic' && !window.LYRICDOCK_WEB && typeof window.Dock?.earStart === 'function') {
        if (!Dock.earStart(Settings.S.listenMic || 'phone'))
          throw micAllowed()
            ? Object.assign(new Error('another app is using the microphone'), { name: 'NotReadableError' })
            : Object.assign(new Error('allow the microphone'), { name: 'NotAllowedError' });
        let total = -1;
        Object.assign(this, {
          on: true,
          kind: 'native',
          lastWall: now(),
          audibleSince: 0,
          silentSince: now(),
          lastGap: 0,
          level: 0,
        });
        this.poll = setInterval(() => {
          let l = null;
          try {
            l = JSON.parse(Dock.earLevel());
          } catch (e) {}
          if (!l || l.total === total) return;
          total = l.total;
          this.lastWall = now() - l.age;
          this.hear(l.rms);
        }, 100);
        return;
      }
      let stream;
      if (kind === 'tab') {
        // Chrome only shares sound with a picture: a tiny one, dropped from the graph
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { width: { max: 640 }, frameRate: { max: 1 } },
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          systemAudio: 'include',
          selfBrowserSurface: 'exclude',
        });
        if (!stream.getAudioTracks().length) {
          stream.getTracks().forEach(t => t.stop());
          throw new Error('no sound was shared - pick the tab that plays and turn on "Share tab audio"');
        }
        stream
          .getTracks()
          .forEach(t => t.addEventListener('ended', () => this.stream === stream && stop('Sharing stopped')));
      } else {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
        // a call or another app can take the mic: keepAlive takes it back
        stream
          .getAudioTracks()
          .forEach(t => t.addEventListener('ended', () => this.stream === stream && setTimeout(keepAlive, 400)));
      }
      const ctx = new AudioContext();
      if (ctx.state === 'suspended')
        await Promise.race([ctx.resume().catch(() => {}), new Promise(r => setTimeout(r, 350))]);
      const src = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks())),
        mute = ctx.createGain();
      mute.gain.value = 0; // keeps the graph pulling without playing it back
      let tap;
      // (a data: URL: the phone app's file:// page can't load a worklet from a blob: one)
      // its file (the web app allows only its own scripts), else a data: URL (the phone app's file:// page refuses the
      // file and blob: ones), else the older ScriptProcessor below
      const load = u =>
        ctx.audioWorklet?.addModule(u).then(
          () => true,
          () => false,
        );
      const worklet = (await load('listen-tap.js')) || (await load('data:text/javascript;base64,' + btoa(TAP)));
      if (worklet) {
        tap = new AudioWorkletNode(ctx, 'ld-tap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2 });
        tap.port.onmessage = e => this.push(e.data);
      } else {
        tap = ctx.createScriptProcessor(2048, 1, 1);
        tap.onaudioprocess = e => this.push(Float32Array.from(e.inputBuffer.getChannelData(0)));
      }
      src.connect(tap);
      tap.connect(mute);
      mute.connect(ctx.destination);
      Object.assign(this, {
        on: true,
        kind,
        ctx,
        stream,
        nodes: [src, tap, mute],
        rate: ctx.sampleRate,
        ring: new Float32Array(Math.ceil(ctx.sampleRate * 20)),
        w: 0,
        total: 0,
        lastWall: now(),
        audibleSince: 0,
        silentSince: now(),
        lastGap: 0,
      });
    },
    stop() {
      if (this.kind === 'native') Dock.earStop();
      clearInterval(this.poll);
      this.stream?.getTracks().forEach(t => t.stop());
      this.nodes.forEach(x => {
        try {
          x.disconnect();
        } catch (e) {}
      });
      this.ctx?.close().catch(() => {});
      Object.assign(this, { on: false, ctx: null, stream: null, nodes: [] });
    },
    push(f) {
      const r = this.ring;
      let sum = 0;
      for (let i = 0; i < f.length; i++) {
        r[this.w] = f[i];
        this.w = (this.w + 1) % r.length;
        sum += f[i] * f[i];
      }
      this.total += f.length;
      this.lastWall = now();
      this.hear(Math.sqrt(sum / f.length));
    },
    // Loudness, held at its peak and fading over ~0.7 s: music across a room comes in bursts (quiet between beats),
    // which a block-by-block test read as silence again and again. Silence = 1.2 s under the bar.
    hear(rms) {
      const t = now(),
        dt = this.heardAt ? t - this.heardAt : 0;
      this.heardAt = t;
      this.level = Math.max(rms, this.level * Math.exp(-dt / 700));
      if (this.level > SILENCE) {
        if (!this.audibleSince) {
          if (this.silentSince && t - this.silentSince > 1500) this.lastGap = t; // a pause, seek or new song
          this.audibleSince = t;
        }
        this.silentSince = 0;
      } else if (!this.silentSince) this.silentSince = t;
      else if (t - this.silentSince > 1200) this.audibleSince = 0;
      tick();
    },
    audibleFor() {
      return this.audibleSince ? (now() - this.audibleSince) / 1000 : 0;
    },
    silentFor() {
      return this.silentSince ? (now() - this.silentSince) / 1000 : 0;
    },
    // the last `sec` seconds as 16 kHz Int16 (quiet sound lifted, so there are enough peaks), and when they began
    clip(sec) {
      if (this.kind === 'native') {
        const [age, b64] = String(Dock.earClip(Math.round(sec * 1000))).split(','),
          bin = atob(b64 || ''),
          pcm = new Int16Array(bin.length >> 1);
        let peak = 0;
        for (let i = 0; i < pcm.length; i++) {
          pcm[i] = ((bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8)) << 16) >> 16;
          peak = Math.max(peak, Math.abs(pcm[i]));
        }
        const gain = peak > 0 && peak < 8192 ? 16384 / peak : 1; // quiet sound lifted, as below
        if (gain > 1) for (let i = 0; i < pcm.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, pcm[i] * gain));
        return { pcm, start: now() - (+age || 0) - (pcm.length / 16000) * 1000 };
      }
      const k = Math.min(Math.floor(sec * this.rate), this.total, this.ring.length),
        raw = new Float32Array(k),
        j0 = (this.w - k + this.ring.length) % this.ring.length;
      raw.set(this.ring.subarray(j0, j0 + k));
      if (j0 + k > this.ring.length) raw.set(this.ring.subarray(0, j0 + k - this.ring.length), this.ring.length - j0);
      const f = Sig.to16k(raw, this.rate),
        out = new Int16Array(f.length);
      let peak = 0;
      for (const v of f) peak = Math.max(peak, Math.abs(v));
      const gain = peak > 0 && peak < 0.25 ? 0.5 / peak : 1;
      for (let i = 0; i < out.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(f[i] * gain * 32767)));
      return { pcm: out, start: this.lastWall - (k / this.rate) * 1000 };
    },
  };

  // ---- the clock: runs on its own between fingerprints
  const clock = {
    base: 0,
    wall: now(),
    running: false,
    pos() {
      return this.running ? this.base + (now() - this.wall) : this.base;
    },
    set(p) {
      this.base = p;
      this.wall = now();
    },
    play() {
      if (!this.running) ((this.wall = now()), (this.running = true));
    },
    pause() {
      if (this.running) ((this.base = this.pos()), (this.running = false));
    },
    // a fresh fingerprint says the song is at `est` now: big jumps snap, small drift is blended in
    correct(est) {
      const d = est - this.pos();
      this.set(Math.abs(d) > 1000 ? est : this.pos() + 0.7 * d);
      return Math.abs(d);
    },
  };

  let want = '',
    song = null, // {key, name, steady, maybe}: Shazam's id for the song followed, checks in a row that agreed, another one named once
    inflight = false,
    run = 0, // counts Listen / Stop: an answer to an earlier one is dropped
    nextAt = 0,
    holdUntil = 0, // Shazam asked to wait until then: nothing asks sooner, not even Stop and Listen again
    misses = 0, // in a row: Shazam answered, but didn't know it
    errors = 0, // in a row: Shazam didn't answer
    trouble = '',
    paused = false,
    gapSeen = 0,
    retryAt = 0,
    retries = 0,
    beat = 0;
  const say = m => window.notice?.(m, 4000);
  // the phone app's microphone permission
  const micAllowed = () => (typeof window.Dock?.micAllowed === 'function' ? Dock.micAllowed() : false);
  const pos = () => n.msg({ type: 'pos', pos: clock.pos(), playing: clock.running });

  function tick() {
    if (!ear.on || inflight) return;
    const t = now();
    const dur = song && n.dur(); // Spotify's length, once Match found the song
    if (song && (ear.silentFor() > 30 || (dur && clock.pos() > dur + 8000))) {
      song = null; // the song is over: listen for the next one
      clock.pause();
      pos();
      return;
    }
    // quiet: hold the words; sound coming back is a resume, a seek or a new song
    if (ear.silentFor() > 1.6) {
      if (song && clock.running) {
        clock.pause();
        paused = true;
        pos();
      }
      return;
    }
    if (paused && ear.audibleFor() > 0) {
      paused = false;
      clock.play();
      nextAt = t + 3000;
      pos();
    }
    if (ear.lastGap !== gapSeen) {
      gapSeen = ear.lastGap;
      if (song) nextAt = Math.min(nextAt, t + 3500); // a short gap: check sooner
    }
    if (t < Math.max(nextAt, holdUntil)) return;
    const heard = ear.audibleFor();
    if (!song) heard >= 3.5 && identify(Math.min(12, heard));
    else if (heard >= 3.2) identify(Math.min(6, heard));
  }

  // ---- asking Shazam. Both ways give {found, key, title, ...} or throw an Error with .code (HTTP status, 0 = no answer)
  // and .wait (seconds Shazam asked for, if it did).
  const failed = (msg, code = 0, wait = 0) => Object.assign(new Error(msg), { code, wait });
  const asked = new Map(); // id -> the phone app's answer (answer())
  let lastId = Math.floor(Math.random() * 1e9); // not 0: a reloaded page must not take the old page's answer for its own
  function direct(sig) {
    return new Promise((ok, no) => {
      const id = ++lastId,
        done = m => {
          clearTimeout(late);
          asked.delete(id);
          if (m.status === 204) return ok({ found: false });
          let j = null;
          try {
            j = JSON.parse(m.text);
          } catch (e) {}
          if (m.status !== 200 || !j) return no(failed(`shazam ${m.status || 'unreachable'}`, m.status, +m.wait || 0));
          try {
            ok(songOf(j));
          } catch (e) {
            no(failed('shazam answered something new', m.status));
          }
        },
        late = setTimeout(() => done({ status: 0 }), 16000);
      asked.set(id, done);
      Dock.shazam(id, sig.uri, sig.samplems);
    });
  }
  // the same fields web/src/worker.js picks from Shazam's answer
  function songOf(j) {
    const t = j.track;
    if (!t) return { found: false };
    const album = t.sections?.find(s => s.type === 'SONG')?.metadata?.find(m => m.title === 'Album')?.text;
    return {
      found: true,
      key: t.key,
      title: t.title,
      artist: t.subtitle,
      album: album ?? '',
      isrc: t.isrc ?? null,
      art: t.images?.coverarthq || t.images?.coverart || null,
      offset: j.matches?.[0]?.offset ?? 0,
    };
  }
  async function viaServer(sig) {
    const c = new AbortController(), // (AbortSignal.timeout needs Chrome 103)
      late = setTimeout(() => c.abort(), 20000);
    try {
      const r = await fetch(SERVER, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(window.Account?.headers() ?? {}) },
        body: JSON.stringify(sig),
        signal: c.signal,
      }).catch(() => null);
      if (!r) throw failed('server unreachable');
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || j.error) throw failed(j?.error || `server ${r.status}`, r.status, +j?.wait || 0);
      return j;
    } finally {
      clearTimeout(late);
    }
  }
  async function ask(sig) {
    if (window.LYRICDOCK_WEB || typeof window.Dock?.shazam !== 'function') return viaServer(sig);
    try {
      return await direct(sig);
    } catch (e) {
      if (e.code === 429) throw e; // asked to slow down: wait, don't go around it
      report(e.message + ', direct');
      return viaServer(sig);
    }
  }

  // Failures reach the dashboard's events (cloudPing: the error only, never the song or the sound), each at most every 10 min.
  const told = new Map();
  function report(what) {
    if (now() - (told.get(what) ?? -1e9) < 600000) return;
    told.set(what, now());
    window.cloudPing?.('error', `Listen: ${what}`);
  }

  function onError(e) {
    errors++;
    report(e.message);
    const wait = Math.max(e.wait || 0, Math.min(60, (e.code === 429 ? 15 : 4) * 2 ** (errors - 1)));
    nextAt = now() + wait * 1000;
    if (e.code === 429) holdUntil = nextAt;
    trouble =
      navigator.onLine === false
        ? "No internet - can't name songs until it's back"
        : e.code === 401
          ? 'Sign in to LyricDock again to name songs'
          : e.code === 429
            ? `Shazam asked to slow down - trying again in ${wait < 100 ? Math.round(wait) + ' s' : Math.round(wait / 60) + ' min'}`
            : `Couldn't reach Shazam (${e.message}) - still trying`;
    // a single hiccup is retried quietly; one that needs the user, or goes on, is said once
    if (errors === (e.code === 401 || e.code === 429 ? 1 : 2)) say(trouble);
  }

  const nameOf = r => `${r.title}|${r.artist}`.toLowerCase();

  async function identify(sec) {
    const mine = run;
    inflight = true;
    let r, start;
    try {
      const clip = ear.clip(sec);
      start = clip.start;
      const sig = await Sig.makeSoon(clip.pcm);
      if (mine !== run) return; // stopped meanwhile: nothing is sent
      r = await ask(sig);
    } catch (e) {
      if (mine === run) {
        inflight = false;
        onError(e);
      }
      return;
    }
    if (mine !== run) return;
    inflight = false;
    errors = 0;
    trouble = '';
    if (!r.found) {
      misses++;
      if (song) Object.assign(song, { steady: 0, maybe: null });
      nextAt = now() + (song ? Math.min(2500 * (1 + misses), 12000) : [2000, 2500, 4000, 7000][misses - 1] || 12000);
      if (!song && misses === 4) say("Still can't name it - turn the music up or move closer");
      return;
    }
    misses = 0;
    const est = r.offset * 1000 + (now() - start); // where the song is right now
    // (Shazam lists some recordings twice: the same title and artist under another key is no new song)
    if (song && (song.key === r.key || song.name === nameOf(r))) {
      song.maybe = null;
      song.steady = clock.correct(est) < 400 ? song.steady + 1 : 0;
      nextAt = now() + (song.steady >= 2 ? 15000 : 10000);
      const left = n.dur() - clock.pos(); // the next song often starts without a gap: look right after this one's end
      if (n.dur() && left > 0) nextAt = Math.min(nextAt, Math.max(now() + 5000, now() + left + 4000));
      pos();
      return;
    }
    // While following a song, another one has to be named twice in a row: Shazam can name a remix on one check and
    // the original on the next (same chorus), which restarted the song each time.
    if (song && song.maybe !== r.key) {
      song.maybe = r.key;
      nextAt = now() + 3000;
      return;
    }
    song = { key: r.key, name: nameOf(r), steady: 0, maybe: null };
    clock.set(est);
    clock.play();
    nextAt = now() + 8000;
    n.msg({
      type: 'track',
      id: 'sz' + r.key,
      title: r.title,
      artist: r.artist,
      a1: r.artist.split(/,|&| feat\.| x /)[0].trim(),
      album: r.album,
      isrc: r.isrc,
      art: r.art,
      appName: 'Listening',
    });
    pos();
  }
  addEventListener('online', () => (nextAt = Math.min(nextAt, now() + 500)));

  // never stop on its own: take the mic back after a call, wake audio the browser put to sleep
  async function keepAlive() {
    if (!want) return;
    if (ear.on && ear.ctx?.state === 'suspended') return void ear.ctx.resume().catch(() => {});
    const live = ear.on && (ear.kind === 'native' || ear.stream?.getAudioTracks().some(t => t.readyState === 'live'));
    if (live && now() - ear.lastWall < 5000) return void (retries = 0);
    if (want === 'tab') return void (live || stop('Sharing stopped'));
    if (now() < retryAt) return;
    try {
      await ear.start('mic');
      retries = 0;
    } catch (e) {
      if (/NotAllowed|Security/.test(e?.name) && document.visibilityState === 'visible')
        stop('LyricDock can no longer use the microphone - allow it, then Listen again');
      else retryAt = now() + Math.min(30000, 1500 * 2 ** ++retries);
    }
  }
  setInterval(keepAlive, 2000);

  // Android's permission question is on screen, or another app holds the microphone: start as soon as it can be had (for
  // a minute), without a second tap.
  let waiting = 0;
  function startOnceFree() {
    clearInterval(waiting);
    const until = now() + 60000;
    waiting = setInterval(() => {
      if (want || now() > until) clearInterval(waiting);
      else if (micAllowed()) start(true);
    }, 1000);
  }

  async function start(again = false) {
    if (!again) clearInterval(waiting);
    const kind = Settings.S.listenFrom === 'tab' && navigator.mediaDevices?.getDisplayMedia ? 'tab' : 'mic';
    try {
      await ear.start(kind);
    } catch (e) {
      ear.stop();
      if (again) return false;
      const denied = /NotAllowed|Security/.test(e?.name);
      if (!window.LYRICDOCK_WEB && typeof window.Dock?.micAllowed === 'function') startOnceFree();
      say(
        denied
          ? kind === 'mic'
            ? 'LyricDock needs the microphone to listen - allow it to start'
            : 'LyricDock was not allowed to hear the tab'
          : `Couldn't start listening: ${e.message || e}`,
      );
      return false;
    }
    want = kind;
    // a source picked by hand would keep the screen: tapping Listen is a choice too, undone by Stop
    if (!['auto', 'listen'].includes(Settings.S.source)) {
      keep(Settings.S.source);
      Settings.set('source', 'listen', false);
    }
    song = null;
    run++;
    inflight = false;
    misses = errors = retries = 0;
    trouble = '';
    nextAt = 0;
    clearInterval(beat);
    beat = setInterval(() => song && pos(), 1000); // the beat the screen's clock follows
    say(kind === 'tab' ? 'Listening to the shared sound…' : 'Listening… keep the music playing');
    return true;
  }

  // The source picked by hand before Listen took the screen. Written down: the app can be closed while it listens, and
  // would come back following an ear that is no longer there.
  const BEFORE = 'dock:listenBefore';
  let before = null;
  function keep(src) {
    before = src;
    try {
      src ? localStorage.setItem(BEFORE, src) : localStorage.removeItem(BEFORE);
    } catch (e) {}
  }
  try {
    const was = localStorage.getItem(BEFORE);
    if (was && Settings.S.source === 'listen') Settings.set('source', was, false);
    keep(null);
  } catch (e) {}
  function stop(msg) {
    want = '';
    song = null;
    run++;
    inflight = false;
    clearInterval(waiting);
    if (before && Settings.S.source === 'listen') Settings.set('source', before, false);
    keep(null);
    ear.stop();
    clearInterval(beat);
    clock.pause();
    pos();
    if (msg) say(msg);
  }

  return {
    available: () => !!navigator.mediaDevices?.getUserMedia && !!window.AudioContext,
    listen: () => start(),
    stop: () => stop(),
    listening: () => !!want,
    status: () =>
      !want ? '' : trouble || (song ? 'Listening - song after song, until Stop' : 'Listening for a song…'),
    answer: m => asked.get(m.id)?.(m), // ShazamFetch.java, through app.js
    app: n.app,
    onMessage: n.onMessage,
  };
})();
window.Listen = Listen;
