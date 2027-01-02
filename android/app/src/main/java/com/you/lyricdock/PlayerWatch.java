package com.you.lyricdock;

import android.content.ComponentName;
import android.content.Context;
import android.graphics.Bitmap;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSession;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.service.notification.NotificationListenerService;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;

// Playback source "Any app on this phone": follows whatever plays on the phone (YouTube Music,
// Apple Music, Spotify, a browser...) through its media session. Android hands other apps'
// sessions only to a notification listener, which the user switches on by hand (Settings ->
// Notification access; MainActivity.openPhoneAccess). Sends the page the same track / pos
// messages as the other sources (phone.js -> app.js route). Notifications themselves are never
// read.
public class PlayerWatch extends NotificationListenerService
        implements MediaSessionManager.OnActiveSessionsChangedListener, Runnable {
    static volatile PlayerWatch on;
    // The cover, served to the page at ART_URL (PageClient): the page only takes https covers.
    static final String ART_URL = "https://video.lyricdock.app/art/";
    private static Bitmap artOf;
    private static byte[] art;

    // Encoded when the page asks, on its loader thread: on the main one it held up every new song on slow phones.
    static synchronized byte[] art() {
        try {
            if (art == null && artOf != null) art = jpeg(artOf);
        } catch (Exception | OutOfMemoryError gone) { // the player took its picture back
        }
        artOf = null;
        return art;
    }

    private static synchronized void setArt(Bitmap bm) {
        artOf = bm;
        art = null;
    }

    private final PlayerCb cb = new PlayerCb(this);
    private final Handler h = new Handler(Looper.getMainLooper());
    private MediaSessionManager msm;
    private List<MediaController> list = new ArrayList<MediaController>();
    private MediaController cur;
    private String sentKey;
    private boolean sentArt, sentDur;
    private int artN;
    private MediaMetadata md; // what mdOf plays; see meta()
    private MediaController mdOf;
    private long mdAt;

    // Asking a player what it plays copies its cover over, a megabyte or two each time. It is asked again only after it said
    // that something changed (and now and then, for a player that forgets to).
    private synchronized MediaMetadata meta(MediaController c) {
        long now = SystemClock.elapsedRealtime();
        if (md == null || mdOf != c || now - mdAt > 20000) {
            md = c.getMetadata();
            mdOf = c;
            mdAt = now;
        }
        return md;
    }

    synchronized void stale() {
        md = null;
        mdOf = null;
    }

    // Whether the user has switched notification access on for LyricDock.
    static boolean allowed(Context c) {
        String s =
                android.provider.Settings.Secure.getString(
                        c.getContentResolver(), "enabled_notification_listeners");
        return s != null && s.contains(new ComponentName(c, PlayerWatch.class).flattenToString());
    }

    @Override
    public void onListenerConnected() {
        on = this;
        msm = (MediaSessionManager) getSystemService(MEDIA_SESSION_SERVICE);
        ComponentName me = new ComponentName(this, PlayerWatch.class);
        try {
            msm.addOnActiveSessionsChangedListener(this, me, h);
            onActiveSessionsChanged(msm.getActiveSessions(me));
        } catch (SecurityException e) { // access switched off meanwhile
            return;
        }
        h.removeCallbacks(this);
        h.postDelayed(this, 1000);
    }

    @Override
    public void onListenerDisconnected() {
        if (on == this) on = null;
        h.removeCallbacks(this);
        if (msm != null) msm.removeOnActiveSessionsChangedListener(this);
        for (MediaController c : list) c.unregisterCallback(cb);
        list = new ArrayList<MediaController>();
        cur = null;
        stale();
        CarService.poke(true);
        MediaNotif.phone(MainActivity.current, false);
    }

    @Override
    public void onActiveSessionsChanged(List<MediaController> now) {
        for (MediaController c : list) c.unregisterCallback(cb);
        list = new ArrayList<MediaController>();
        if (now != null)
            for (MediaController c : now)
                if (!getPackageName().equals(c.getPackageName())) { // our own media notification
                    c.registerCallback(cb, h);
                    list.add(c);
                }
        changed();
    }

    // A session started, stopped, or changed song / state: follow the one that plays. Android
    // lists sessions most recent first; one that keeps playing keeps the screen (two players
    // at once don't flap).
    void changed() {
        MediaController pick = playing(cur) ? cur : null;
        for (MediaController c : list) if (pick == null && playing(c)) pick = c;
        if (pick == null) pick = list.contains(cur) ? cur : list.isEmpty() ? null : list.get(0);
        if (pick != cur) sentKey = null;
        cur = pick;
        CarService.poke(true);
        emit();
        MediaNotif.phone(MainActivity.current, false);
    }

    private static boolean playing(MediaController c) {
        PlaybackState s = c == null ? null : c.getPlaybackState();
        return s != null && s.getState() == PlaybackState.STATE_PLAYING;
    }

    // Once a second while a player is known: the position (the page's clock runs between beats).
    @Override
    public void run() {
        emit();
        MainActivity a = MainActivity.current;
        // (nobody listens: resend() wakes it; nobody looks: the page's own clock runs on, and changes come at once)
        if (a != null && a.web != null) h.postDelayed(this, a.shown ? 1000 : 4000);
    }

    // The page (re)loaded: send the song again.
    static void resend() {
        PlayerWatch w = on;
        if (w == null) return;
        w.sentKey = null;
        w.h.removeCallbacks(w);
        w.h.post(w);
    }

    static void look() {
        PlayerWatch w = on;
        if (w == null) return;
        w.h.removeCallbacks(w);
        w.h.post(w);
    }

    // false: there is no player here to tell.
    static boolean cmd(String c, long arg) {
        PlayerWatch w = on;
        MediaController m = w == null ? null : w.cur;
        if (m == null) return false;
        MediaController.TransportControls t = m.getTransportControls();
        if ("toggle".equals(c)) {
            if (playing(m)) t.pause();
            else t.play();
        } else if ("play".equals(c)) t.play();
        else if ("pause".equals(c)) t.pause();
        else if ("next".equals(c)) t.skipToNext();
        else if ("prev".equals(c)) t.skipToPrevious();
        else if ("seek".equals(c)) t.seekTo(Math.max(0, arg));
        else if ("skipTo".equals(c)) t.skipToQueueItem(arg);
        return true;
    }

    static void search(String q) {
        PlayerWatch w = on;
        if (w != null && w.cur != null) w.cur.getTransportControls().playFromSearch(q, new android.os.Bundle());
    }

    private static final java.util.regex.Pattern SPOTIFY =
            java.util.regex.Pattern.compile("spotify:track:([A-Za-z0-9]{22})");

    // Spotify names the track in the media ID: then lyrics by Spotify ID work too. Others get an id of our own.
    static String idOf(String pkg, String title, String artist, String mid) {
        java.util.regex.Matcher sp = SPOTIFY.matcher(mid == null ? "" : mid);
        return sp.find() ? sp.group(1) : "ph" + Integer.toHexString((pkg + '\n' + title + '\n' + artist).hashCode());
    }

    private static MediaController player() {
        PlayerWatch w = on;
        return w == null ? null : w.cur;
    }

    // The songs after the playing one, when the player shares its queue (empty: it is the last one); else null.
    static List<MediaSession.QueueItem> queue() {
        return queue(player());
    }

    // May others jump to a song in it?
    static boolean canJump() {
        return canJump(player());
    }

    private static boolean canJump(MediaController m) {
        PlaybackState st = m == null ? null : m.getPlaybackState();
        return st != null && (st.getActions() & PlaybackState.ACTION_SKIP_TO_QUEUE_ITEM) != 0;
    }

    private static List<MediaSession.QueueItem> queue(MediaController m) {
        PlaybackState st = m == null ? null : m.getPlaybackState();
        List<MediaSession.QueueItem> q = m == null ? null : m.getQueue();
        if (q == null || st == null) return null;
        for (int i = 0; i < q.size(); i++)
            if (q.get(i).getQueueId() == st.getActiveQueueItemId())
                return q.subList(i + 1, q.size());
        return null; // which one plays isn't known: no order to trust
    }

    // The same for the page (phone.js): {now: {title, uri}, items: [{uri, title, sub, art, qid}]}, "" = none. No qid: it
    // can't be jumped to, the page presses Next. Asked on the page's thread: one player for all of it, whatever changes.
    static String queueJson() {
        try {
            MediaController m = player();
            List<MediaSession.QueueItem> q = queue(m);
            CarSong s = q == null ? null : song(m);
            if (s == null) return "";
            boolean jump = canJump(m);
            org.json.JSONArray a = new org.json.JSONArray();
            for (int i = 0; i < q.size() && i < 12; i++) {
                android.media.MediaDescription d = q.get(i).getDescription();
                String t = String.valueOf(d.getTitle()), by = d.getSubtitle() == null ? "" : d.getSubtitle().toString();
                String art = d.getIconUri() == null ? "" : d.getIconUri().toString();
                a.put(
                        new JSONObject()
                                .put("uri", "x:track:" + idOf(m.getPackageName(), t, by, d.getMediaId()))
                                .put("title", t)
                                .put("sub", by)
                                .put("art", art.startsWith("https://") ? art : "")
                                .put("qid", jump ? String.valueOf(q.get(i).getQueueId()) : null)); // (null: left out)
            }
            return new JSONObject()
                    .put("now", new JSONObject().put("uri", "x:track:" + s.id).put("title", s.title))
                    .put("items", a)
                    .toString();
        } catch (Exception e) {
            return "";
        }
    }

    // What plays on this phone, for the car (CarService); null = nothing known.
    static CarSong song() {
        return song(player());
    }

    private static CarSong song(MediaController c) {
        PlayerWatch w = on;
        MediaMetadata md = c == null ? null : w == null ? c.getMetadata() : w.meta(c);
        PlaybackState st = c == null ? null : c.getPlaybackState();
        if (md == null || st == null) return null;
        CarSong s = new CarSong();
        s.title = text(md, MediaMetadata.METADATA_KEY_TITLE, MediaMetadata.METADATA_KEY_DISPLAY_TITLE);
        s.artist = text(md, MediaMetadata.METADATA_KEY_ARTIST, MediaMetadata.METADATA_KEY_ALBUM_ARTIST);
        s.album = text(md, MediaMetadata.METADATA_KEY_ALBUM, null);
        if (s.title.isEmpty()) return null;
        s.id = idOf(c.getPackageName(), s.title, s.artist, text(md, MediaMetadata.METADATA_KEY_MEDIA_ID, null));
        s.dur = Math.max(0, md.getLong(MediaMetadata.METADATA_KEY_DURATION));
        s.art = md.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
        if (s.art == null) s.art = md.getBitmap(MediaMetadata.METADATA_KEY_ART);
        int is = st.getState();
        // Between two songs a player loads or skips for a moment: that is not a pause.
        boolean loads = is == PlaybackState.STATE_BUFFERING || is == PlaybackState.STATE_CONNECTING
                || is == PlaybackState.STATE_SKIPPING_TO_NEXT || is == PlaybackState.STATE_SKIPPING_TO_PREVIOUS;
        s.playing = loads || is == PlaybackState.STATE_PLAYING;
        s.pos = Math.max(0, st.getPosition());
        s.at = st.getLastPositionUpdateTime() > 0 ? st.getLastPositionUpdateTime() : SystemClock.elapsedRealtime();
        s.speed = loads ? 0f : st.getPlaybackSpeed() > 0 ? st.getPlaybackSpeed() : 1f;
        return s;
    }

    private void emit() {
        MainActivity a = MainActivity.current;
        MediaController c = cur;
        if (a == null || a.web == null || c == null) return;
        PlaybackState st = c.getPlaybackState();
        MediaMetadata md = meta(c);
        if (md == null) return;
        String
                title =
                        text(
                                md,
                                MediaMetadata.METADATA_KEY_TITLE,
                                MediaMetadata.METADATA_KEY_DISPLAY_TITLE),
                artist =
                        text(
                                md,
                                MediaMetadata.METADATA_KEY_ARTIST,
                                MediaMetadata.METADATA_KEY_ALBUM_ARTIST),
                album = text(md, MediaMetadata.METADATA_KEY_ALBUM, null),
                pkg = c.getPackageName();
        if (title.isEmpty()) return;
        long dur = md.getLong(MediaMetadata.METADATA_KEY_DURATION);
        try {
            Bitmap bm = md.getBitmap(MediaMetadata.METADATA_KEY_ART);
            if (bm == null) bm = md.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
            String key = pkg + '\n' + title + '\n' + artist;
            // Players often fill the cover in a moment after the title: the same song again, now
            // with it. Only then: YouTube Music hands over a fresh copy of the same cover with
            // every update.
            boolean song = !key.equals(sentKey);
            // The length can come late too, and the lyrics lookup needs it (phone.js waits for it).
            if (song || (bm != null && !sentArt) || (dur > 0 && !sentDur)) {
                sentDur = dur > 0;
                if (song || (bm != null && !sentArt)) {
                    sentArt = bm != null;
                    setArt(bm);
                    artN++;
                }
                sentKey = key;
                String mid = text(md, MediaMetadata.METADATA_KEY_MEDIA_ID, null);
                JSONObject t = new JSONObject();
                t.put("type", "track");
                t.put("id", idOf(pkg, title, artist, mid));
                t.put("title", title);
                t.put("artist", artist);
                t.put("a1", artist.split(",|&| feat\\.| x ")[0].trim());
                t.put("album", album);
                if (dur > 0) t.put("dur", dur);
                if (sentArt) t.put("art", ART_URL + artN + ".jpg");
                t.put("app", pkg);
                t.put("appName", label(pkg));
                a.phone(t.toString());
            }
            if (st == null) return;
            boolean play = st.getState() == PlaybackState.STATE_PLAYING;
            long pos = st.getPosition();
            if (play && st.getLastPositionUpdateTime() > 0)
                pos +=
                        (long)
                                ((SystemClock.elapsedRealtime() - st.getLastPositionUpdateTime())
                                        * st.getPlaybackSpeed());
            JSONObject p = new JSONObject();
            p.put("type", "pos");
            p.put("pos", Math.max(0, pos));
            p.put("playing", play);
            if (dur > 0) p.put("dur", dur);
            a.phone(p.toString());
        } catch (Exception ignored) {
        }
    }

    private static String text(MediaMetadata md, String k, String alt) {
        CharSequence s = md.getText(k);
        if ((s == null || s.length() == 0) && alt != null) s = md.getText(alt);
        return s == null ? "" : s.toString().trim();
    }

    private String label(String pkg) {
        try {
            return getPackageManager()
                    .getApplicationLabel(getPackageManager().getApplicationInfo(pkg, 0))
                    .toString();
        } catch (Exception e) {
            return pkg;
        }
    }

    private static byte[] jpeg(Bitmap bm) {
        int w = bm.getWidth(), hh = bm.getHeight(), max = 800;
        if (Math.max(w, hh) > max) {
            float k = (float) max / Math.max(w, hh);
            bm = Bitmap.createScaledBitmap(bm, Math.round(w * k), Math.round(hh * k), true);
        }
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        bm.compress(Bitmap.CompressFormat.JPEG, 90, o);
        return o.toByteArray();
    }
}

// Any change on any followed session sends PlayerWatch round again (no inner classes: see
// DockServer).
class PlayerCb extends MediaController.Callback {
    private final PlayerWatch w;

    PlayerCb(PlayerWatch w) {
        this.w = w;
    }

    @Override
    public void onPlaybackStateChanged(PlaybackState s) {
        w.changed();
    }

    @Override
    public void onMetadataChanged(MediaMetadata m) {
        w.stale();
        w.changed();
    }

    @Override
    public void onSessionDestroyed() {
        w.stale();
        w.changed();
    }
}
