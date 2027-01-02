package com.you.lyricdock;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;

import java.util.List;


// Settings -> Screen -> Media notification: the playing song with previous / play-pause / next and a seek bar in the
// notification shade and on the lock screen, backed by a MediaSession, with the line being sung in its text (CarText).
// The page says what plays and where in the song it is (Dock.mediaSong, on changes only) and hands over the lyrics
// (CarLyrics); the lines then step along here, so they keep time while Android slows the page down behind the lock screen.
// Runs on its own thread, because it downloads the cover; buttons come back through MediaReceiver / MediaCb (mediaCmd).
class MediaNotif implements Runnable {
    static final String CHANNEL = "playback";
    static final int ID = 7;
    static MediaSession session;
    private static String lastArtUrl = "";
    private static Bitmap lastArt;
    private static long artRetryAt;
    private static android.os.Handler h;
    private static MediaNotif latest;
    private final MainActivity app;
    private final CarSong song;
    private final int mode;
    private final long delay;
    private String title, artist;
    private volatile String shown = "";
    private List<CarLine> raw, read;
    private static Bitmap artFrom, artSmall;
    private final String art;
    private final boolean playing;

    private MediaNotif(MainActivity app, CarSong song, int mode, long delay) {
        this.app = app;
        this.song = song;
        this.mode = song.title.isEmpty() ? CarText.OFF : mode;
        this.delay = delay;
        art = song.artUrl;
        playing = song.playing;
    }

    // An empty title takes the notification away.
    static synchronized void set(MainActivity app, CarSong song, int mode, long delay) {
        if (h == null) {
            android.os.HandlerThread t = new android.os.HandlerThread("media");
            t.start();
            h = new android.os.Handler(t.getLooper());
        }
        if (latest != null) h.removeCallbacks(latest);
        latest = new MediaNotif(app, song, mode, delay);
        h.post(latest);
    }

    private static String phoneKey = "";
    private static long phoneBase;

    // Without the page (MainActivity.dropPage) the song comes straight from the player on this phone. Only what changed is
    // passed on: some players report every second. (Main thread.)
    static void phone(MainActivity app, boolean first) {
        if (app == null || app.web != null) return;
        CarSong s = app.notif ? PlayerWatch.song() : null;
        if (s == null) s = new CarSong();
        long base = s.playing ? android.os.SystemClock.elapsedRealtime() - s.now() : -s.now();
        String key = s.id + '\n' + s.playing + '\n' + s.dur + '\n' + (s.art != null);
        if (!first && key.equals(phoneKey) && Math.abs(base - phoneBase) < 1000) return;
        phoneKey = key;
        phoneBase = base;
        set(app, s, app.notifLine, app.notifDelay);
    }

    // The lyrics: the page's own, or looked up here while there is no page (CarLyrics), in the letters asked for.
    private List<CarLine> lines() {
        if (app.web != null) return CarLyrics.known(song.id);
        List<CarLine> l = CarLyrics.of(app, song);
        if (l != raw) {
            raw = l;
            read = CarLyrics.in(l, app.getSharedPreferences("car", Context.MODE_PRIVATE).getString("roman", "smart"));
        }
        return read;
    }

    // Lyrics for song id arrived (paused, nothing else would look again), or null: the car took or gave back the session.
    static synchronized void again(String id) {
        if (latest == null || (id != null && !id.equals(latest.song.id))) return;
        if (id == null) latest.shown = "";
        h.removeCallbacks(latest);
        h.post(latest);
    }

    @Override
    public void run() {
        long next = 1000;
        // In the car the phone's own player shows the car's text (show()): nothing to do here with every line.
        int mode = CarService.token() != null ? CarText.OFF : this.mode;
        try {
            CarText t = CarText.of(song, mode == CarText.OFF ? null : lines(), mode, delay, 0);
            next = t.next;
            title = t.top;
            artist = t.under;
            String key = title + '\n' + artist;
            if (!key.equals(shown)) {
                shown = key;
                show();
            }
        } catch (Exception ignored) {
            shown = "";
        } // a notification must never take the app down
        synchronized (MediaNotif.class) {
            if (latest == this && playing && mode != CarText.OFF && !song.title.isEmpty()) {
                h.removeCallbacks(this);
                h.postDelayed(this, next);
            }
        }
    }

    private void show() {
        NotificationManager nm =
                (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        if (title == null || title.isEmpty()) {
            nm.cancel(ID);
            synchronized (MediaNotif.class) {
                if (session != null) {
                    session.setActive(false);
                    session.release();
                    session = null;
                }
            }
            return;
        }
        Bitmap bmp = cover();
        MediaSession.Token token;
        synchronized (MediaNotif.class) {
            // In the car its session is the one that counts (CarService): two would take turns on screen.
            if (CarService.token() != null) {
                if (session != null) session.release();
                session = null;
            } else if (session == null) {
                session = new MediaSession(app, "LyricDock");
                session.setCallback(
                        new MediaCb(app),
                        new android.os.Handler(android.os.Looper.getMainLooper()));
                session.setActive(true);
            }
            if (session != null) {
                session.setMetadata(
                        new MediaMetadata.Builder()
                                .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                                .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                                .putString(MediaMetadata.METADATA_KEY_ALBUM, song.album)
                                .putLong(MediaMetadata.METADATA_KEY_DURATION, song.dur > 0 ? song.dur : -1)
                                .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, bmp)
                                .build());
                session.setPlaybackState(
                        new PlaybackState.Builder()
                                .setActions(
                                        PlaybackState.ACTION_PLAY
                                                | PlaybackState.ACTION_PAUSE
                                                | PlaybackState.ACTION_PLAY_PAUSE
                                                | PlaybackState.ACTION_SKIP_TO_NEXT
                                                | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                                                | (song.dur > 0 ? PlaybackState.ACTION_SEEK_TO : 0))
                                .setState(
                                        playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                                        song.now(),
                                        playing ? 1f : 0f)
                                .build());
            }
            token = session != null ? session.getSessionToken() : CarService.token();
        }
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null)
            nm.createNotificationChannel(
                    new NotificationChannel(
                            CHANNEL, "Now playing", NotificationManager.IMPORTANCE_LOW));
        Notification.Builder b =
                Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(app, CHANNEL) : legacy();
        b.setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle(title)
                .setContentText(artist)
                .setLargeIcon(bmp)
                .setOngoing(playing)
                .setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setContentIntent(
                        PendingIntent.getActivity(
                                app,
                                0,
                                new Intent(app, MainActivity.class),
                                PendingIntent.FLAG_IMMUTABLE))
                .addAction(action(android.R.drawable.ic_media_previous, "Previous", "prev"))
                .addAction(
                        action(
                                playing
                                        ? android.R.drawable.ic_media_pause
                                        : android.R.drawable.ic_media_play,
                                playing ? "Pause" : "Play",
                                "toggle"))
                .addAction(action(android.R.drawable.ic_media_next, "Next", "next"))
                .setStyle(
                        new Notification.MediaStyle()
                                .setMediaSession(token)
                                .setShowActionsInCompactView(0, 1, 2));
        try {
            nm.notify(ID, b.build());
        } catch (SecurityException ignored) {
        } // Android 13+ without the permission
    }

    @SuppressWarnings("deprecation")
    private Notification.Builder legacy() {
        return new Notification.Builder(app);
    }

    private Notification.Action action(int icon, String label, String cmd) {
        Intent i =
                new Intent(app, MediaReceiver.class)
                        .setAction("com.you.lyricdock.MEDIA")
                        .putExtra("cmd", cmd);
        PendingIntent pi =
                PendingIntent.getBroadcast(
                        app,
                        cmd.hashCode(),
                        i,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Action.Builder(
                        android.graphics.drawable.Icon.createWithResource(app, icon), label, pi)
                .build();
    }

    // Covers change once per song: keep the last one.
    private Bitmap cover() {
        if (song.art != null) {
            if (song.art != artFrom) {
                artSmall = Http.small(song.art, 400);
                artFrom = song.art;
            }
            return artSmall;
        }
        if (art == null || !art.startsWith("https://")) return null;
        synchronized (MediaNotif.class) {
            if (art.equals(lastArtUrl)
                    && (lastArt != null || android.os.SystemClock.elapsedRealtime() < artRetryAt))
                return lastArt;
        }
        Bitmap b = null;
        try {
            b = Http.picture(art, 512);
            if (b != null && b.getWidth() > 512)
                b = Bitmap.createScaledBitmap(b, 512, 512 * b.getHeight() / b.getWidth(), true);
        } catch (Exception ignored) {
        }
        synchronized (MediaNotif.class) {
            lastArtUrl = art;
            lastArt = b;
            artRetryAt = android.os.SystemClock.elapsedRealtime() + 15000; // failed: not with every line
        }
        return b;
    }
}
