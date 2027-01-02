package com.you.lyricdock;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.graphics.Bitmap;
import android.media.MediaDescription;
import android.media.MediaMetadata;
import android.media.browse.MediaBrowser;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.Process;
import android.os.SystemClock;
import android.service.media.MediaBrowserService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

// LyricDock on the car's screen (Android Auto). A media app there gives Android Auto its content and Android Auto draws it:
// a player (cover, two rows of text, buttons) and lists. Google allows no animation or self-scrolling text while driving,
// so the lyrics step line by line in the player's text, and the whole song is a list in the Lyrics tab.
//
// It works with the phone locked and the app closed: the song comes from the player on this phone (PlayerWatch, needs
// Notification access), else from the Spotify account (SpotifyApi); the lyrics from the page while it runs, else asked
// for here (CarLyrics). LyricDock plays nothing itself: every button goes on to the player.
// Everything here runs on the main thread, except what CarOp runs on `net`.
public class CarService extends MediaBrowserService implements Runnable {
    static volatile CarService on;
    private static final String ROOT = "root", LYRICS = "lyrics", QUEUE = "queue", LIBRARY = "library", SETTINGS = "settings", DEVICES = "devices";
    // androidx.media.utils.MediaConstants (this app has no androidx): how lists look, and headings in them
    private static final String STYLE_PLAYABLE = "android.media.browse.CONTENT_STYLE_PLAYABLE_HINT",
            STYLE_BROWSABLE = "android.media.browse.CONTENT_STYLE_BROWSABLE_HINT",
            GROUP = "android.media.browse.CONTENT_STYLE_GROUP_TITLE_HINT";
    private static final int LIST = 1;
    private static final String GEARHEAD = "com.google.android.projection.gearhead";

    private final Handler h = new Handler(Looper.getMainLooper());
    private Handler net;
    private HandlerThread netThread;
    private MediaSession session;
    private SharedPreferences prefs;

    private volatile CarSong song;
    private volatile CarSong web;
    private volatile long pollAt;
    private List<CarLine> raw, lines, parts; // as found; in the letters asked for; as the player's row can show them
    private String cut = "";
    private List<MediaDescription> queue = new ArrayList<MediaDescription>();
    private String queueFor = "", likedFor = "", artFor = "", metaKey = "", stateKey = "", queueKey = "";
    private int pollMiss, pollIdle; // in a row: no answer / nothing playing
    private Bitmap artFrom, artSmall; // the cover as the player gave it, and as the car gets it
    private long queueAgain, likedAgain;
    private boolean queueRead, queueKnown; // asked once; answered
    private boolean liked, likedKnown, pollBusy, songDirty = true;
    private CarSong phone;
    private boolean phonePlays; // as it says itself, without the patience below
    private long gapSince; // the player here stopped or went without a word: maybe only between two songs
    private long pausedAt; // our own Pause: no patience then
    private CarOp stop;
    private int libTries;
    private long libAt;
    private volatile Bitmap webArt;
    private long basePos, baseAt, errorUntil;
    private String error;

    // Something changed (a player's state, lyrics arrived): look again now. phoneToo: also re-read the phone's player.
    static void poke(boolean phoneToo) {
        CarService c = on;
        if (c == null) return;
        if (phoneToo) c.songDirty = true;
        c.h.removeCallbacks(c);
        c.h.post(c);
    }

    static MediaSession.Token token() {
        CarService c = on;
        MediaSession s = c == null ? null : c.session;
        return s == null ? null : s.getSessionToken();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences("car", Context.MODE_PRIVATE);
        netThread = new HandlerThread("car-net");
        netThread.start();
        net = new Handler(netThread.getLooper());
    }

    @Override
    public void onDestroy() {
        if (on == this) on = null;
        h.removeCallbacksAndMessages(null);
        netThread.quit();
        if (session != null) session.release();
        session = null;
        MediaNotif.again(null);
        MainActivity a = MainActivity.current;
        if (a != null) a.priority();
        super.onDestroy();
    }

    // Android Auto lets go of a media app for a moment when it shows another one. The player would end with that and be gone
    // from its screen: so this also runs by itself, until the car has been away for half a minute.
    @Override
    public android.os.IBinder onBind(Intent i) {
        try {
            startService(new Intent(this, CarService.class));
        } catch (Exception notNow) { // (Android can refuse it in the background: then it lives as long as it is bound)
        }
        return super.onBind(i);
    }

    @Override
    public int onStartCommand(Intent i, int flags, int id) {
        return START_NOT_STICKY;
    }

    @Override
    public boolean onUnbind(Intent i) {
        stop = new CarOp(this, CarOp.STOP, null, 0);
        h.postDelayed(stop, 30000);
        return true; // (onRebind, please)
    }

    @Override
    public void onRebind(Intent i) {
        if (stop != null) h.removeCallbacks(stop);
        stop = null;
    }

    // Who may look: Android Auto, the system and Google's assistant. Not the Bluetooth service (it opens every media app when
    // a headset connects, and LyricDock would stand in front of the player that really plays) nor the "resume" card.
    @Override
    public BrowserRoot onGetRoot(String pkg, int uid, Bundle hints) {
        if (hints != null && hints.getBoolean(BrowserRoot.EXTRA_RECENT)) return null;
        if (!allowed(pkg, uid)) return null;
        if (session == null) {
            on = this;
            session = new MediaSession(this, "LyricDock car");
            session.setCallback(new CarCb(this), h);
            session.setActive(true);
            poke(true);
            MediaNotif.again(null);
            MainActivity a = MainActivity.current;
            if (a != null) a.priority();
            h.post(new CarOp(this, CarOp.TOKEN, null, 0)); // after this returns: the connection waits for it
        }
        Bundle x = new Bundle();
        x.putInt(STYLE_PLAYABLE, LIST);
        x.putInt(STYLE_BROWSABLE, LIST);
        return new BrowserRoot(ROOT, x);
    }

    void giveToken() {
        if (getSessionToken() == null && session != null) setSessionToken(session.getSessionToken());
    }

    private boolean allowed(String pkg, int uid) {
        if (uid == Process.myUid()) return true;
        if (uid == Process.BLUETOOTH_UID || pkg.startsWith("com.android.bluetooth") || pkg.startsWith("com.google.android.bluetooth"))
            return false;
        if (uid == Process.SYSTEM_UID) return true;
        String[] own = getPackageManager().getPackagesForUid(uid);
        if (own == null || !java.util.Arrays.asList(own).contains(pkg)) return false;
        // Part of the system since Android 10, an app from the Play Store before: there anyone could take its name, so it
        // must carry Google's signature.
        if (GEARHEAD.equals(pkg) && android.os.Build.VERSION.SDK_INT < 29) return googles(pkg);
        try {
            int f = getPackageManager().getApplicationInfo(pkg, 0).flags;
            return (f & (ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0;
        } catch (Exception e) {
            return false;
        }
    }

    // Android Auto's release certificates (SHA-256), from Google's own sample player (github.com/android/uamp).
    private static final String GOOGLES =
            "fdb00c43dbde8b51cb312aa81d3b5fa17713adb94b28f598d77f8eb89daceedf"
                    + " 1ca8dcc0bed3cbd872d2cb791200c0292ca9975768a82d676b8b424fb65b5295";

    private boolean googles(String pkg) {
        try {
            android.content.pm.Signature[] all =
                    getPackageManager().getPackageInfo(pkg, android.content.pm.PackageManager.GET_SIGNATURES).signatures;
            if (all == null || all.length != 1) return false;
            StringBuilder hex = new StringBuilder();
            for (byte b : java.security.MessageDigest.getInstance("SHA-256").digest(all[0].toByteArray()))
                hex.append(String.format("%02x", b & 255));
            return GOOGLES.contains(hex);
        } catch (Exception e) {
            return false;
        }
    }

    // ---- the player

    private int mode() {
        return prefs.getInt("line", CarText.TOP);
    }

    private long delay() {
        return prefs.getInt("delay", 0);
    }

    @Override
    public void run() {
        h.removeCallbacks(this);
        if (session == null) return;
        long now = SystemClock.elapsedRealtime();
        boolean starts = false;
        if (songDirty || gapSince > 0) {
            songDirty = false;
            CarSong p = PlayerWatch.song();
            boolean plays = p != null && p.playing && p.speed > 0;
            starts = plays && !phonePlays;
            phonePlays = plays;
            phone = patient(p, now);
        }
        if (phone != null && phone.playing) web = null; // an old answer must not take over at the next pause
        // The account's song keeps the screen when it is paused: a player left paused on this phone would take over, and the
        // next Play would go to it.
        CarSong w = web, was = song;
        boolean account = w != null && (w.playing || (was != null && was.web));
        // The same song on both is this phone's own, unless the account still has it playing well after it was paused here:
        // then it plays on another device.
        boolean here = phone != null && w != null && w.id.equals(phone.id) && w.at - phone.at < 5000;
        CarSong s = phone != null && (!account || here) ? phone : w;
        if ((phone == null || !phone.playing) && !pollBusy && now >= pollAt && SpotifyApi.signedIn(this)) {
            pollBusy = true;
            net.post(new CarOp(this, CarOp.POLL, null, 0));
        }
        boolean changed = s != null && (song == null || !song.id.equals(s.id));
        song = s;
        if (s != null && s.playing && (changed || starts)) comeToFront();
        if (changed) {
            raw = lines = parts = null;
            notifyChildrenChanged(LYRICS);
            queue = new ArrayList<MediaDescription>();
            queueFor = likedFor = queueKey = "";
            likedKnown = queueRead = queueKnown = false;
            session.setQueue(null);
            notifyChildrenChanged(QUEUE);
        }
        boolean asks = (phone == null || !phone.playing) && !pollBusy && SpotifyApi.signedIn(this);
        // Nothing moves by itself while nothing plays: a tap, the player or an answer wakes this up.
        long wait = s != null && s.playing ? 1000 : 5000;
        if (error != null && now < errorUntil) wait = 1000;
        if (asks) wait = Math.min(wait, Math.max(250, pollAt - now));
        if (s != null) {
            List<CarLine> l = CarLyrics.of(this, s);
            String want = prefs.getString("roman", "smart") + mode() + size();
            if (l != raw || !want.equals(cut)) {
                raw = l;
                cut = want;
                lines = CarLyrics.in(l, prefs.getString("roman", "smart"));
                parts = CarFit.parts(lines, size() * (mode() == CarText.UNDER ? CarText.SMALL : CarText.BIG));
                notifyChildrenChanged(LYRICS);
            }
            if (!queueFor.equals(s.id) || (s.playing && now >= queueAgain)) { // again: songs get queued, signals come back
                queueFor = s.id;
                queueAgain = now + 60000; // (setQueue says when)
                net.removeCallbacksAndMessages(QUEUE);
                net.postAtTime(new CarOp(this, CarOp.QUEUE, s.id, 0), QUEUE, SystemClock.uptimeMillis() + 900);
            }
            String sp = s.spotifyId();
            if (!likedFor.equals(sp)) {
                likedFor = sp;
                likedKnown = false;
                likedAgain = 0;
            }
            if (!likedKnown && !sp.isEmpty() && now >= likedAgain) {
                likedAgain = now + 15000;
                if (SpotifyApi.signedIn(this)) net.post(new CarOp(this, CarOp.LIKED, sp, 0));
            }
            if (s.web && !artFor.equals(s.artUrl)) {
                artFor = s.artUrl;
                webArt = null;
                net.post(new CarOp(this, CarOp.ART, s.artUrl, 0));
            }
            CarText t = CarText.of(s, parts, mode(), delay(), size());
            if (s.playing) wait = Math.min(wait, t.next);
            if (gapSince > 0) wait = Math.min(wait, 250);
            metadata(s, t);
        }
        state(s, now);
        h.postDelayed(this, wait);
    }

    // Every line that is sung sends the cover along again: small once, instead of large each time.
    private Bitmap small(Bitmap b) {
        if (b == null || b == artFrom) return b == null ? null : artSmall;
        boolean little = ((android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE)).isLowRamDevice();
        Bitmap n = Http.small(b, little ? 320 : 480);
        artFrom = b;
        artSmall = n;
        return n;
    }

    // Between two songs a player can say "paused", or nothing at all, for a moment. Passed on, Android Auto would take
    // LyricDock for finished and show the next player that starts: Spotify itself. So a pause counts after a second and a
    // half (at once when it was pressed here), and a player that is gone leaves its last song, paused.
    private CarSong patient(CarSong p, long now) {
        CarSong was = phone;
        if (was == null || was.web || (p != null && (p.playing || !was.playing)) || (p == null && !was.playing)) {
            gapSince = 0;
            return p == null ? was : p;
        }
        if (gapSince == 0) gapSince = now;
        CarSong s = copy(p == null ? was : p);
        s.art = (p == null ? was : p).art;
        s.speed = 0;
        s.playing = now - gapSince < (p == null ? 4000 : 1500) && now - pausedAt > 3000;
        if (!s.playing) gapSince = 0;
        return s;
    }

    // Android Auto shows the player that started last, and Spotify starts anew with every song: so LyricDock does too, just
    // after it. (Skipping puts a session first in Android's list, and playing follows from it.)
    private void comeToFront() {
        if (!prefs.getBoolean("front", true)) return;
        h.removeCallbacksAndMessages(LYRICS); // (LYRICS only marks them)
        long t = SystemClock.uptimeMillis();
        h.postAtTime(new CarOp(this, CarOp.FRONT, null, 0), LYRICS, t + 400);
        h.postAtTime(new CarOp(this, CarOp.FRONT, null, 0), LYRICS, t + 1800);
    }

    void front() {
        CarSong s = song;
        if (session == null || s == null || !s.playing) return;
        session.setPlaybackState(built(s, PlaybackState.STATE_SKIPPING_TO_NEXT, null));
        stateKey = "";
        state(s, SystemClock.elapsedRealtime());
    }

    private double size() {
        return prefs.getInt("size", 100) / 100.0;
    }

    private void metadata(CarSong s, CarText t) {
        Bitmap art = s.web ? webArt : s.art;
        String key = s.id + '\n' + t.top + '\n' + t.under + '\n' + s.dur + '\n' + System.identityHashCode(art);
        if (key.equals(metaKey)) return;
        metaKey = key;
        MediaMetadata.Builder b =
                new MediaMetadata.Builder()
                        .putString(MediaMetadata.METADATA_KEY_MEDIA_ID, s.id)
                        .putString(MediaMetadata.METADATA_KEY_TITLE, t.top)
                        .putString(MediaMetadata.METADATA_KEY_ARTIST, t.under)
                        .putString(MediaMetadata.METADATA_KEY_ALBUM, s.album)
                        .putLong(MediaMetadata.METADATA_KEY_DURATION, s.dur);
        art = small(art);
        if (art != null) b.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
        session.setMetadata(b.build());
    }

    private void state(CarSong s, long now) {
        String err = error != null && now < errorUntil ? error : null;
        long p = s == null ? 0 : s.now();
        // The car runs the clock itself: only a jump (a seek, a late correction) is news.
        long shown = basePos + (s != null && s.playing ? (long) ((now - baseAt) * s.speed) : 0);
        String key = (s == null ? "-" : s.id + s.playing + s.speed) + liked + likedKnown + modes() + mode() + err;
        if (key.equals(stateKey) && Math.abs(p - shown) < 1200) return;
        stateKey = key;
        basePos = p;
        baseAt = now;
        session.setPlaybackState(
                built(s, s == null ? PlaybackState.STATE_NONE : s.playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, err));
    }

    private PlaybackState built(CarSong s, int is, String err) {
        PlaybackState.Builder b =
                new PlaybackState.Builder()
                        .setActions(
                                PlaybackState.ACTION_PLAY
                                        | PlaybackState.ACTION_PAUSE
                                        | PlaybackState.ACTION_PLAY_PAUSE
                                        | PlaybackState.ACTION_STOP
                                        | PlaybackState.ACTION_SKIP_TO_NEXT
                                        | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                                        | PlaybackState.ACTION_SEEK_TO
                                        | PlaybackState.ACTION_SKIP_TO_QUEUE_ITEM
                                        | PlaybackState.ACTION_PLAY_FROM_MEDIA_ID
                                        | PlaybackState.ACTION_PLAY_FROM_SEARCH)
                        .setState(is, s == null ? 0 : s.now(), is == PlaybackState.STATE_PLAYING ? s.speed : 0f);
        if (err != null) b.setErrorMessage(err);
        if (likedKnown)
            b.addCustomAction(
                    "do:like",
                    liked ? "Remove from Liked Songs" : "Add to Liked Songs",
                    liked ? R.drawable.car_heart_on : R.drawable.car_heart);
        b.addCustomAction(
                "do:line",
                mode() == CarText.OFF ? "Show lyrics" : "Hide lyrics",
                mode() == CarText.OFF ? R.drawable.car_lyrics_off : R.drawable.car_lyrics);
        if (lines != null && !lines.isEmpty()) b.addCustomAction("do:again", "Sing that line again", R.drawable.car_again);
        Boolean mix = SpotifyApi.shuffle;
        int rep = SpotifyApi.repeat;
        if (!modes().isEmpty()) {
            b.addCustomAction("do:shuffle", mix ? "Shuffle off" : "Shuffle on", mix ? R.drawable.car_shuffle_on : R.drawable.car_shuffle);
            b.addCustomAction(
                    "do:repeat",
                    rep == 0 ? "Repeat all" : rep == 1 ? "Repeat this song" : "Repeat off",
                    rep == 0 ? R.drawable.car_repeat : rep == 1 ? R.drawable.car_repeat_on : R.drawable.car_repeat_one);
        }
        return b.build();
    }

    // Shuffle and repeat, where Spotify plays and says how they stand; else "".
    private String modes() {
        CarSong s = song;
        boolean known = s != null && likedKnown && !s.spotifyId().isEmpty() && SpotifyApi.shuffle != null && SpotifyApi.repeat >= 0;
        return known ? SpotifyApi.shuffle + "/" + SpotifyApi.repeat : "";
    }

    // The line being sung from its start; just after that, the one before it.
    private void again() {
        CarSong s = song;
        if (s == null || lines == null || lines.isEmpty()) return;
        long p = s.now() - delay();
        int i = -1;
        while (i + 1 < lines.size() && lines.get(i + 1).t <= p) i++;
        if (i > 0 && p - lines.get(i).t < 1500) i--;
        if (i >= 0) cmd("seek", Math.max(0, lines.get(i).t + delay()));
    }

    private void fail(String text) {
        error = text;
        errorUntil = SystemClock.elapsedRealtime() + 6000;
        poke(false);
    }

    // ---- buttons

    void cmd(String c, long arg) {
        CarSong s = song;
        if ("pause".equals(c)) pausedAt = SystemClock.elapsedRealtime();
        else if ("play".equals(c)) pausedAt = 0;
        if ("next".equals(c) || "prev".equals(c)) front();
        if (s != null && !s.web && PlayerWatch.cmd(c, arg)) return; // its answer comes through PlayerWatch
        if (s != null && s.web) { // the account answers in a second or so: show it now
            CarSong n = copy(s);
            if ("play".equals(c) || "pause".equals(c)) n.playing = "play".equals(c);
            else if ("seek".equals(c)) n.pos = arg;
            web = n;
            poke(false);
        }
        if (SpotifyApi.signedIn(this)) net.post(new CarOp(this, CarOp.CMD, c, arg));
    }

    private static CarSong copy(CarSong s) {
        CarSong n = new CarSong();
        n.id = s.id;
        n.title = s.title;
        n.artist = s.artist;
        n.album = s.album;
        n.artUrl = s.artUrl;
        n.dur = s.dur;
        n.web = s.web;
        n.playing = s.playing;
        n.speed = s.speed;
        n.pos = s.now();
        n.at = SystemClock.elapsedRealtime();
        return n;
    }

    void queueItem(long i) {
        if (i >= 0 && i < queue.size()) picked(queue.get((int) i).getMediaId());
    }

    void search(String q) {
        if (q == null || q.trim().isEmpty()) cmd("play", 0); // "play music"
        else if (SpotifyApi.signedIn(this)) net.post(new CarOp(this, CarOp.SEARCH, q.trim(), 0));
        else PlayerWatch.search(q.trim());
    }

    // A row tapped in a list, or one of the player's own buttons.
    void picked(String id) {
        if (id == null || !id.matches("(line|q):-?\\d{1,18}|(skip|play|do|set|on):.+")) return;
        if (id.startsWith("line:")) cmd("seek", Math.max(0, Long.parseLong(id.substring(5)) + delay()));
        else if (id.startsWith("q:")) PlayerWatch.cmd("skipTo", Long.parseLong(id.substring(2)));
        else if (id.startsWith("skip:") || id.startsWith("play:") || id.startsWith("on:")) net.post(new CarOp(this, CarOp.PLAY, id, 0));
        else if (id.equals("do:again")) again();
        else if (id.equals("do:shuffle") && !modes().isEmpty()) {
            SpotifyApi.shuffle = !SpotifyApi.shuffle; // shown now; the next answer corrects it
            net.post(new CarOp(this, CarOp.CMD, "shuffle", SpotifyApi.shuffle ? 1 : 0));
        } else if (id.equals("do:repeat") && !modes().isEmpty()) {
            SpotifyApi.repeat = (SpotifyApi.repeat + 1) % 3;
            net.post(new CarOp(this, CarOp.CMD, "repeat", SpotifyApi.repeat));
        } else if (id.equals("do:like") && likedKnown) {
            liked = !liked;
            net.post(new CarOp(this, CarOp.LIKE, likedFor, liked ? 1 : 0));
        } else if (id.equals("do:line"))
            prefs.edit().putInt("line", mode() == CarText.OFF ? prefs.getInt("shown", CarText.TOP) : CarText.OFF).apply();
        else if (id.equals("set:place")) {
            int m = prefs.getInt("shown", CarText.TOP) == CarText.TOP ? CarText.UNDER : CarText.TOP;
            prefs.edit().putInt("shown", m).putInt("line", m).apply();
        } else if (id.equals("set:earlier") || id.equals("set:later")) {
            int d = (int) delay() + (id.equals("set:later") ? 250 : -250);
            prefs.edit().putInt("delay", Math.max(-3000, Math.min(3000, d))).apply();
        } else if (id.equals("set:size")) {
            int z = prefs.getInt("size", 100);
            prefs.edit().putInt("size", z == 100 ? 140 : z == 140 ? 0 : z == 0 ? 80 : 100).apply();
        } else if (id.equals("set:light")) prefs.edit().putBoolean("light", !prefs.getBoolean("light", true)).apply();
        else if (id.equals("set:front")) prefs.edit().putBoolean("front", !prefs.getBoolean("front", true)).apply();
        else if (id.equals("set:reset")) prefs.edit().putInt("delay", 0).apply();
        if (id.startsWith("set:") || id.equals("do:line")) notifyChildrenChanged(SETTINGS);
        poke(false);
    }

    // ---- lists

    private Uri icon(int res) {
        return Uri.parse("android.resource://" + getPackageName() + "/" + res);
    }

    private static MediaBrowser.MediaItem row(String id, String title, String sub, Uri icon, String group, int flag) {
        MediaDescription.Builder d = new MediaDescription.Builder().setMediaId(id).setTitle(title);
        if (sub != null && !sub.isEmpty()) d.setSubtitle(sub);
        if (icon != null) d.setIconUri(icon);
        if (group != null) {
            Bundle x = new Bundle();
            x.putString(GROUP, group);
            d.setExtras(x);
        }
        return new MediaBrowser.MediaItem(d.build(), flag);
    }

    private static MediaBrowser.MediaItem play(String id, String title, String sub, Uri icon, String group) {
        return row(id, title, sub, icon, group, MediaBrowser.MediaItem.FLAG_PLAYABLE);
    }

    private MediaBrowser.MediaItem tab(String id, String title, int icon) {
        return row(id, title, null, icon(icon), null, MediaBrowser.MediaItem.FLAG_BROWSABLE);
    }

    @Override
    public void onLoadChildren(String parent, Result<List<MediaBrowser.MediaItem>> result) {
        if (pollIdle > 9) { // somebody looks again
            pollIdle = 0;
            pollAt = 0;
            poke(false);
        }
        List<MediaBrowser.MediaItem> r = new ArrayList<MediaBrowser.MediaItem>();
        if (ROOT.equals(parent)) {
            r.add(tab(LYRICS, "Lyrics", R.drawable.car_lyrics));
            r.add(tab(QUEUE, "Up next", R.drawable.car_queue));
            r.add(tab(LIBRARY, "Library", R.drawable.car_library));
            r.add(tab(SETTINGS, "Settings", R.drawable.car_settings));
        } else if (LYRICS.equals(parent)) lyricRows(r);
        else if (QUEUE.equals(parent)) {
            for (MediaDescription d : queue) r.add(new MediaBrowser.MediaItem(d, MediaBrowser.MediaItem.FLAG_PLAYABLE));
            if (r.isEmpty() && song != null && !queueRead) r.add(note("Looking for the queue", null));
            else if (r.isEmpty() && song != null && !queueKnown && SpotifyApi.signedIn(this))
                r.add(note("The queue isn't available right now", "Trying again shortly."));
            else if (r.isEmpty() && SpotifyApi.signedIn(this)) r.add(note("Nothing in the queue", null));
            else if (r.isEmpty()) r.add(note("The queue isn't known", "Sign in to Spotify in LyricDock to see it. Only when parked."));
        } else if (SETTINGS.equals(parent)) settingRows(r);
        else if (DEVICES.equals(parent)) {
            CarOp o = new CarOp(this, CarOp.DEVICES, null, 0);
            o.result = result;
            result.detach();
            net.post(o);
            return;
        }
        else if (LIBRARY.equals(parent) && SpotifyApi.signedIn(this)) {
            CarOp o = new CarOp(this, CarOp.LIBRARY, null, 0);
            r = rows(SpotifyApi.library(this)); // the last one at once; what is new follows
            boolean old = SystemClock.elapsedRealtime() - libAt > 60000 || libAt == 0;
            if (r.isEmpty()) {
                o.result = result;
                result.detach();
            }
            if (r.isEmpty() || old) {
                net.removeCallbacksAndMessages(LIBRARY);
                net.postAtTime(o, r.isEmpty() ? null : LIBRARY, SystemClock.uptimeMillis());
            }
            if (r.isEmpty()) return;
        } else if (LIBRARY.equals(parent))
            r.add(note("Sign in to Spotify in LyricDock", "On your phone: Settings, Music. Only when parked."));
        result.sendResult(r);
    }

    // A row that only says something (tapping it does nothing).
    private static MediaBrowser.MediaItem note(String title, String sub) {
        return play("note", title, sub, null, null);
    }

    // From the line being sung on, then the ones before it: lists in a car are cut short, and the rest of the song matters.
    private void lyricRows(List<MediaBrowser.MediaItem> r) {
        if (song == null) {
            if (!PlayerWatch.allowed(this) && !SpotifyApi.signedIn(this))
                r.add(note("Finish setting up on your phone", "LyricDock, Settings, Music, Music from other apps. Only when parked."));
            else r.add(note("Nothing is playing", "Start a song in Spotify or another music app"));
            return;
        }
        if (lines == null || lines.isEmpty()) {
            r.add(note(lines == null ? "Looking for lyrics" : "No synced lyrics for this song", song.title));
            return;
        }
        long p = song.now() - delay();
        int from = 0;
        while (from + 1 < lines.size() && lines.get(from + 1).t <= p) from++;
        for (int i = from; i < lines.size(); i++) r.add(lineRow(lines.get(i), "Tap a line to jump to it"));
        for (int i = 0; i < from; i++) r.add(lineRow(lines.get(i), "Earlier in the song"));
    }

    // A long line goes on in the row's second text.
    private MediaBrowser.MediaItem lineRow(CarLine l, String group) {
        long s = l.t / 1000;
        List<String> p = CarFit.split(l.s, 1.4 * CarText.BIG * size());
        String at = String.format(java.util.Locale.US, "%d:%02d", s / 60, s % 60),
                rest = p.size() > 1 ? l.s.substring(p.get(0).length()).trim() : at;
        return play("line:" + l.t, p.get(0), rest, null, group);
    }

    private void settingRows(List<MediaBrowser.MediaItem> r) {
        String g = "Lyrics in the player", t = "Lyrics timing";
        boolean off = mode() == CarText.OFF, top = prefs.getInt("shown", CarText.TOP) == CarText.TOP;
        long d = delay();
        r.add(play("do:line", off ? "Show lyrics" : "Hide lyrics", off ? "Off now" : "On now", null, g));
        r.add(play("set:place", top ? "Move the line under the song" : "Make the line the big text", top ? "Big text now" : "Under the song now", null, g));
        String is = d == 0 ? "On time" : String.format(java.util.Locale.US, "%.2f s %s", Math.abs(d) / 1000.0, d > 0 ? "later" : "earlier");
        int z = prefs.getInt("size", 100);
        r.add(
                play(
                        "set:size",
                        "Long lines",
                        z == 0 ? "Never split" : "Split for " + (z == 80 ? "a narrow" : z == 140 ? "a wide" : "a normal") + " screen",
                        null,
                        g));
        boolean front = prefs.getBoolean("front", true);
        r.add(play("set:front", "Stay on screen when the song changes", front ? "On" : "Off", null, g));
        boolean light = prefs.getBoolean("light", true);
        r.add(play("set:light", "Save memory while driving", light ? "On" : "Off: the app stays open, and is heavier", null, g));
        r.add(play("set:earlier", "Lyrics earlier", is, null, t));
        r.add(play("set:later", "Lyrics later", is, null, t));
        r.add(play("set:reset", "Reset timing", null, null, t));
        if (SpotifyApi.signedIn(this))
            r.add(row(DEVICES, "Play on another device", "This phone, a computer, a speaker", icon(R.drawable.car_device), "Spotify", MediaBrowser.MediaItem.FLAG_BROWSABLE));
    }

    // ---- on the network thread

    void poll() {
        CarSong s = SpotifyApi.playing(this);
        CarSong was = web;
        // One missed answer (a tunnel) keeps the song going; several in a row mean nothing plays.
        pollMiss = s == null ? pollMiss + 1 : 0;
        if (s != null || was == null || !was.playing || pollMiss > 5) web = s;
        // Playing: every 4 s, and on time for the next song. Nothing playing: less and less often, up to half a minute.
        pollIdle = s != null && s.playing ? 0 : pollIdle + 1;
        long in = pollIdle == 0 ? 4000 : pollIdle < 10 ? 6000 : pollIdle < 30 ? 12000 : 30000;
        if (pollIdle == 0 && s.dur > 0) in = Math.max(1000, Math.min(in, s.dur - s.now() + 400));
        pollAt = SystemClock.elapsedRealtime() + in;
        pollBusy = false;
        poke(false);
    }

    private void pollSoon() {
        pollIdle = 0;
        pollAt = SystemClock.elapsedRealtime() + 400;
        h.postDelayed(this, 450);
    }

    void loadQueue(String id) {
        List<MediaDescription> l = new ArrayList<MediaDescription>();
        List<MediaSession.QueueItem> own = PlayerWatch.queue();
        CarSong s = song;
        boolean account = s != null && !s.spotifyId().isEmpty() && SpotifyApi.signedIn(this);
        boolean jump = PlayerWatch.canJump(); // else its rows only tell: the account's can be tapped
        if (own != null && s != null && !s.web && !((own.isEmpty() || !jump) && account))
            for (MediaSession.QueueItem q : own) {
                MediaDescription d = q.getDescription();
                l.add(
                        new MediaDescription.Builder()
                                .setMediaId(jump ? "q:" + q.getQueueId() : "note")
                                .setTitle(d.getTitle())
                                .setSubtitle(d.getSubtitle())
                                .setIconUri(d.getIconUri())
                                .build());
                if (l.size() >= 20) break;
            }
        else if (!account) l = null;
        else {
            JSONArray a = null;
            for (int i = 0; i < 3 && a == null; i++) { // Spotify's queue trails a song change by a moment
                if (i > 0) SystemClock.sleep(900);
                JSONObject j = SpotifyApi.json(SpotifyApi.call(this, "GET", "/me/player/queue", null));
                JSONObject cur = j == null ? null : j.optJSONObject("currently_playing");
                if (cur != null && cur.optString("id").equals(id)) a = j.optJSONArray("queue");
            }
            if (a == null) l = null;
            for (int i = 0; a != null && i < a.length() && l.size() < 20; i++) {
                JSONObject t = a.optJSONObject(i), al = t == null ? null : t.optJSONObject("album");
                if (t == null) continue;
                String art = al == null ? "" : SpotifyApi.image(al.optJSONArray("images"), 100);
                l.add(
                        new MediaDescription.Builder()
                                .setMediaId("skip:" + i + ":" + t.optString("uri"))
                                .setTitle(t.optString("name"))
                                .setSubtitle(SpotifyApi.artists(t))
                                .setIconUri(art.isEmpty() ? null : Uri.parse(art))
                                .build());
            }
        }
        h.post(new CarQueue(this, id, l));
    }

    // l null = no answer: what is there stays, and it is asked again sooner.
    void setQueue(String id, List<MediaDescription> l) {
        if (session == null || song == null || !song.id.equals(id)) return;
        queueAgain = SystemClock.elapsedRealtime() + (l == null ? 15000 : 30000);
        StringBuilder k = new StringBuilder("=");
        for (int i = 0; l != null && i < l.size(); i++)
            k.append(l.get(i).getMediaId()).append(' ').append(l.get(i).getTitle()).append(' ')
                    .append(l.get(i).getSubtitle()).append(' ').append(l.get(i).getIconUri()).append('\n');
        boolean first = !queueRead || (l != null && !queueKnown);
        queueRead = true;
        if (l != null) queueKnown = true;
        if (l == null || k.toString().equals(queueKey)) {
            if (first) notifyChildrenChanged(QUEUE);
            return;
        }
        queueKey = k.toString();
        queue = l;
        List<MediaSession.QueueItem> q = new ArrayList<MediaSession.QueueItem>();
        for (int i = 0; i < l.size(); i++) q.add(new MediaSession.QueueItem(l.get(i), i));
        session.setQueue(q.isEmpty() ? null : q);
        session.setQueueTitle("Up next");
        notifyChildrenChanged(QUEUE);
    }

    void loadLiked(String id) {
        Http r = SpotifyApi.call(this, "GET", "/me/library/contains?uris=" + Uri.encode("spotify:track:" + id), null);
        if (r == null || r.status != 200 || !id.equals(likedFor)) return;
        if (web == null) SpotifyApi.playing(this); // shuffle and repeat too: a player here doesn't say
        liked = r.text.contains("true");
        likedKnown = true;
        poke(false);
    }

    void sendLike(String id, boolean like) {
        Http r = SpotifyApi.call(this, like ? "PUT" : "DELETE", "/me/library?uris=" + Uri.encode("spotify:track:" + id), null);
        if (SpotifyApi.ok(r)) return;
        if (id.equals(likedFor)) liked = !like;
        fail("Spotify didn't save that");
    }

    void loadArt(String url) throws Exception {
        if (!url.startsWith("https://")) return;
        Bitmap b = Http.picture(url, 500);
        if (url.equals(artFor)) webArt = b;
        poke(false);
    }

    private void answer(Http r) {
        if (r == null) fail("No connection to Spotify");
        else if (r.status == 404) fail("Start a song in Spotify first");
        else if (r.status == 403) fail("Spotify refused that (it needs Premium)");
        else if (r.status >= 400) fail("Spotify refused that (" + r.status + ")");
        pollSoon();
    }

    private void mode(Http r) {
        if (SpotifyApi.ok(r)) return;
        SpotifyApi.playing(this); // as it was
        answer(r);
    }

    // Where Spotify can play: tapping one moves the music there.
    List<MediaBrowser.MediaItem> devices() {
        List<MediaBrowser.MediaItem> r = new ArrayList<MediaBrowser.MediaItem>();
        JSONObject j = SpotifyApi.json(SpotifyApi.call(this, "GET", "/me/player/devices", null));
        JSONArray a = j == null ? null : j.optJSONArray("devices");
        for (int i = 0; a != null && i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o == null || o.isNull("id") || o.optBoolean("is_restricted")) continue;
            r.add(play("on:" + o.optString("id"), o.optString("name"), o.optBoolean("is_active") ? "Playing here" : o.optString("type"), icon(R.drawable.car_device), null));
        }
        if (r.isEmpty())
            r.add(a == null ? note("No answer from Spotify", "Try again in a moment") : note("No device found", "Open Spotify on it once"));
        return r;
    }

    void sendCmd(String c, long arg) {
        CarSong s = web;
        if ("play".equals(c)) answer(SpotifyApi.call(this, "PUT", "/me/player/play", null));
        else if ("pause".equals(c)) answer(SpotifyApi.call(this, "PUT", "/me/player/pause", null));
        else if ("next".equals(c)) answer(SpotifyApi.call(this, "POST", "/me/player/next", null));
        else if ("shuffle".equals(c)) mode(SpotifyApi.call(this, "PUT", "/me/player/shuffle?state=" + (arg != 0), null));
        else if ("repeat".equals(c))
            mode(SpotifyApi.call(this, "PUT", "/me/player/repeat?state=" + (arg == 0 ? "off" : arg == 1 ? "context" : "track"), null));
        else if ("seek".equals(c)) answer(SpotifyApi.call(this, "PUT", "/me/player/seek?position_ms=" + Math.max(0, arg), null));
        else if ("prev".equals(c)) // late in a song: its start, like every player
        answer(
                    s != null && s.now() > 3000
                            ? SpotifyApi.call(this, "PUT", "/me/player/seek?position_ms=0", null)
                            : SpotifyApi.call(this, "POST", "/me/player/previous", null));
    }

    void sendPlay(String id) throws Exception {
        if (id.startsWith("skip:")) {
            // The account can't jump to a song in its queue: skip up to it, by where it is now.
            String uri = id.substring(id.indexOf(':', 5) + 1);
            JSONObject j = SpotifyApi.json(SpotifyApi.call(this, "GET", "/me/player/queue", null));
            JSONArray a = j == null ? null : j.optJSONArray("queue");
            int at = -1;
            for (int i = 0; a != null && i < a.length() && at < 0; i++)
                if (uri.equals(a.optJSONObject(i).optString("uri"))) at = i;
            if (at < 0) {
                fail("The queue changed");
                queueFor = "";
                return;
            }
            Http r = null;
            for (int i = 0; i <= at; i++) {
                r = SpotifyApi.call(this, "POST", "/me/player/next", null);
                if (!SpotifyApi.ok(r)) break;
                SystemClock.sleep(200);
            }
            answer(r);
            return;
        }
        if (id.startsWith("on:")) {
            JSONObject to = new JSONObject().put("device_ids", new JSONArray().put(id.substring(3))).put("play", true);
            answer(SpotifyApi.call(this, "PUT", "/me/player", to));
            return;
        }
        String uri = id.substring(5);
        JSONObject body = new JSONObject();
        int from = uri.indexOf('@');
        if (from > 0) { // a song, and the album it is played in: music goes on after it
            body.put("context_uri", uri.substring(from + 1)).put("offset", new JSONObject().put("uri", uri.substring(0, from)));
            answer(SpotifyApi.play(this, body));
            return;
        }
        if ("liked".equals(uri)) {
            JSONObject j = SpotifyApi.json(SpotifyApi.call(this, "GET", "/me/tracks?limit=50", null));
            JSONArray a = j == null ? null : j.optJSONArray("items"), uris = new JSONArray();
            for (int i = 0; a != null && i < a.length(); i++) {
                JSONObject t = a.optJSONObject(i).optJSONObject("track");
                if (t != null) uris.put(t.optString("uri"));
            }
            if (uris.length() == 0) {
                fail("Spotify didn't send your Liked Songs");
                return;
            }
            body.put("uris", uris);
        } else body.put("context_uri", uri);
        answer(SpotifyApi.play(this, body));
    }

    void sendSearch(String q) throws Exception {
        JSONObject j = SpotifyApi.json(SpotifyApi.call(this, "GET", "/search?type=track&limit=1&q=" + Uri.encode(q), null));
        JSONObject ts = j == null ? null : j.optJSONObject("tracks");
        JSONArray a = ts == null ? null : ts.optJSONArray("items");
        JSONObject t = a == null ? null : a.optJSONObject(0), al = t == null ? null : t.optJSONObject("album");
        if (t == null) {
            fail("Nothing found for " + q);
            return;
        }
        JSONObject body = new JSONObject();
        if (al != null) // in its album, so music goes on after it
            body.put("context_uri", al.optString("uri")).put("offset", new JSONObject().put("uri", t.optString("uri")));
        else body.put("uris", new JSONArray().put(t.optString("uri")));
        answer(SpotifyApi.play(this, body));
    }

    List<MediaBrowser.MediaItem> library() throws Exception {
        String had = SpotifyApi.library(this);
        Http pl = SpotifyApi.call(this, "GET", "/me/playlists?limit=50", null);
        int trouble = SpotifyApi.trouble;
        JSONObject j = SpotifyApi.json(pl);
        JSONArray a = j == null ? null : j.optJSONArray("items");
        if (a == null) {
            // Again by itself, a few times: 4, 16, 64 s. Not when only signing in again helps.
            boolean no = pl != null ? pl.status == 401 || pl.status == 403 : trouble == SpotifyApi.SIGN_IN;
            if (!no && libTries < 3) {
                net.removeCallbacksAndMessages(LIBRARY);
                net.postAtTime(new CarOp(this, CarOp.LIBRARY, null, 0), LIBRARY, SystemClock.uptimeMillis() + (4000L << (2 * libTries++)));
            }
            List<MediaBrowser.MediaItem> r = rows(had);
            if (r.isEmpty())
                r.add(
                        no
                                ? note("Sign in to Spotify again in LyricDock", "On your phone: Settings, Music. Only when parked.")
                                : trouble == SpotifyApi.OFFLINE
                                ? note("No connection to Spotify", "Trying again by itself")
                                : note("Spotify is busy", "Trying again by itself" + (pl == null ? "" : " (" + pl.status + ")")));
            return r;
        }
        libTries = 0;
        libAt = SystemClock.elapsedRealtime();
        JSONArray out = new JSONArray();
        j = SpotifyApi.json(SpotifyApi.call(this, "GET", "/me/player/recently-played?limit=20", null));
        JSONArray rec = j == null ? null : j.optJSONArray("items");
        java.util.HashSet<String> seen = new java.util.HashSet<String>();
        for (int i = 0; rec != null && i < rec.length() && seen.size() < 6; i++) {
            JSONObject x = rec.optJSONObject(i), t = x == null ? null : x.optJSONObject("track"), al = t == null ? null : t.optJSONObject("album");
            if (al == null || !seen.add(t.optString("uri"))) continue;
            out.put(
                    new JSONObject()
                            .put("id", "play:" + t.optString("uri") + "@" + al.optString("uri"))
                            .put("t", t.optString("name"))
                            .put("s", SpotifyApi.artists(t))
                            .put("a", SpotifyApi.image(al.optJSONArray("images"), 100))
                            .put("g", "Recently played"));
        }
        out.put(new JSONObject().put("id", "play:liked").put("t", "Liked Songs").put("s", "The latest 50"));
        for (int i = 0; i < a.length(); i++) {
            JSONObject p = a.optJSONObject(i), o = p == null ? null : p.optJSONObject("owner");
            if (p != null) out.put(shelf(p, o == null ? "" : o.optString("display_name"), "Your playlists"));
        }
        j = SpotifyApi.json(SpotifyApi.call(this, "GET", "/me/albums?limit=50", null));
        a = j == null ? null : j.optJSONArray("items");
        for (int i = 0; a != null && i < a.length(); i++) {
            JSONObject p = a.optJSONObject(i), al = p == null ? null : p.optJSONObject("album");
            if (al != null) out.put(shelf(al, SpotifyApi.artists(al), "Your albums"));
        }
        j = SpotifyApi.json(SpotifyApi.call(this, "GET", "/me/shows?limit=20", null));
        a = j == null ? null : j.optJSONArray("items");
        for (int i = 0; a != null && i < a.length(); i++) {
            JSONObject p = a.optJSONObject(i), sh = p == null ? null : p.optJSONObject("show");
            if (sh != null) out.put(shelf(sh, sh.optString("publisher"), "Your podcasts"));
        }
        String now = out.toString();
        if (!now.equals(had)) {
            SpotifyApi.library(this, now);
            notifyChildrenChanged(LIBRARY);
        }
        return rows(now);
    }

    private static JSONObject shelf(JSONObject p, String by, String group) throws Exception {
        return new JSONObject()
                .put("id", "play:" + p.optString("uri"))
                .put("t", p.optString("name"))
                .put("s", by)
                .put("a", SpotifyApi.image(p.optJSONArray("images"), 100))
                .put("g", group);
    }

    private List<MediaBrowser.MediaItem> rows(String json) {
        List<MediaBrowser.MediaItem> r = new ArrayList<MediaBrowser.MediaItem>();
        try {
            JSONArray a = new JSONArray(json.isEmpty() ? "[]" : json);
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                String id = o.optString("id"), art = o.optString("a");
                r.add(
                        play(
                                id,
                                o.optString("t"),
                                o.optString("s"),
                                id.equals("play:liked") ? icon(R.drawable.car_heart_on) : art.isEmpty() ? null : Uri.parse(art),
                                o.optString("g", "Your playlists")));
            }
        } catch (Exception broken) {
        }
        return r;
    }
}
