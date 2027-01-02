package com.you.lyricdock;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URLEncoder;

// The user's Spotify account from the car (CarService), where the page is usually not running: what plays, the queue,
// playlists, likes. Uses the sign-in the page made (spotify.js hands it over on every change: keep). Spotify replaces the
// refresh token on each use, so a refresh made here is marked "mine" and the page takes it back (take) before it next
// needs one. Every method but keep / take / signedIn asks the network: worker threads only.
final class SpotifyApi {
    private static final String PREFS = "spotify", KEY = "token";
    private static long quietUntil; // rate-limited: ask nothing until then
    private static String refused = ""; // a sign-in Spotify has turned down: not asked about again every few seconds
    private static long refusedAt;
    private static long tellAt; // the account didn't take our new sign-in: not again before this
    static final int FINE = 0, OFFLINE = 1, WAIT = 2, SIGN_IN = 3;
    static volatile int trouble; // why the last call got no answer
    private static final String SYNC = "https://art.lyricdock.losthusky.qzz.io/v1/sync"; // assets/sync.js

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static JSONObject token(Context c) {
        try {
            return new JSONObject(prefs(c).getString(KEY, "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    static boolean signedIn(Context c) {
        return !token(c).optString("refresh").isEmpty();
    }

    // From the page: {refresh, cid, access, exp, uid, acct, own}; {} = signed out. acct: the LyricDock sign-in, for rescue(). own: it just got it from Spotify. Without that, its
    // copy may be older than one refreshed here meanwhile, which then stays until the page takes it,
    // unless the page has moved to another account (uid).
    static synchronized void keep(Context c, String json) {
        try {
            JSONObject o = new JSONObject(json);
            boolean own = o.optBoolean("own");
            JSONObject t = token(c);
            String uid = o.optString("uid"), was = t.optString("uid");
            boolean moved = !uid.isEmpty() && !was.isEmpty() && !uid.equals(was);
            if (moved || o.optString("refresh").isEmpty()) prefs(c).edit().remove("library").apply();
            if (!own && !moved && !o.optString("refresh").isEmpty() && t.optBoolean("mine")) {
                t.put("acct", o.optString("acct"));
                prefs(c).edit().putString(KEY, t.toString()).apply();
                return;
            }
            o.remove("own");
            o.remove("mine");
            prefs(c).edit().putString(KEY, o.toString()).apply();
        } catch (Exception ignored) {
        }
    }

    // To the page: the sign-in as refreshed here since it last handed one over, else "".
    static synchronized String take(Context c) {
        JSONObject t = token(c);
        if (!t.optBoolean("mine")) return "";
        t.remove("mine");
        t.remove("owe"); // the page tells the account from here
        prefs(c).edit().putString(KEY, t.toString()).apply();
        t.remove("acct");
        return t.toString();
    }

    // Holds the lock while Spotify answers, on purpose: a page that took the sign-in meanwhile would spend the same refresh
    // token a second time, and Spotify signs the account out for that.
    private static synchronized String access(Context c) throws Exception {
        JSONObject t = token(c);
        String refresh = t.optString("refresh"), cid = t.optString("cid");
        if (refresh.isEmpty() || cid.isEmpty()) return null;
        boolean again = refresh.equals(refused);
        if (again && SystemClock.elapsedRealtime() < refusedAt + 60000) return null;
        String a = t.isNull("access") ? "" : t.optString("access");
        if (!a.isEmpty() && System.currentTimeMillis() < t.optLong("exp")) return a;
        if (again && (refresh = rescue(t)) == null) return null;
        Http r = renew(cid, refresh);
        if (r.status == 400) { // another screen of this user's renewed it, which ends this one: theirs is in the account
            refused = refresh;
            refusedAt = SystemClock.elapsedRealtime();
            refresh = again ? null : rescue(t);
            if (refresh == null) return null;
            r = renew(cid, refresh);
        }
        if (r.status == 400) return null; // the page sorts a refused sign-in out, with the user
        if (r.status != 200) throw new java.io.IOException("HTTP " + r.status);
        JSONObject j = new JSONObject(r.text);
        String fresh = j.optString("refresh_token", refresh);
        if (!fresh.equals(refresh) && (t.optString("owe").isEmpty() || !refresh.equals(t.optString("refresh")))) t.put("owe", refresh);
        t.put("access", j.getString("access_token"));
        t.put("refresh", fresh);
        t.put("exp", System.currentTimeMillis() + (j.optLong("expires_in", 3600) - 60) * 1000);
        t.put("mine", true);
        prefs(c).edit().putString(KEY, t.toString()).commit();
        return t.getString("access");
    }

    private static Http renew(String cid, String refresh) throws Exception {
        return Http.send(
                "POST",
                "https://accounts.spotify.com/api/token",
                null,
                "application/x-www-form-urlencoded",
                "grant_type=refresh_token&client_id=" + URLEncoder.encode(cid, "UTF-8")
                        + "&refresh_token=" + URLEncoder.encode(refresh, "UTF-8"));
    }

    // The newer sign-in another screen left in the LyricDock account (sync.js rescue does this for the page); null: none.
    private static String rescue(JSONObject t) throws Exception {
        String acct = t.optString("acct");
        if (acct.isEmpty()) return null;
        JSONObject o = json(Http.send("GET", SYNC, acct, null, null)), d = o == null ? null : o.optJSONObject("data"),
                s = d == null ? null : d.optJSONObject("spotify");
        String r = s == null ? "" : s.optString("refresh");
        if (r.isEmpty() || r.equals(refused) || !t.optString("cid").equals(s.optString("cid"))) return null;
        String uid = t.optString("uid");
        return uid.isEmpty() || uid.equals(s.optString("uid", uid)) ? r : null;
    }

    // Renewed here: the account has to know, or the user's other screens are signed out of Spotify. Only if its copy is
    // the one that was replaced; everything else in it stays as it is.
    private static void tell(Context c) {
        JSONObject t = token(c);
        String owe = t.optString("owe"), acct = t.optString("acct");
        if (owe.isEmpty() || acct.isEmpty() || SystemClock.elapsedRealtime() < tellAt) return;
        tellAt = SystemClock.elapsedRealtime() + 60000;
        try {
            JSONObject o = json(Http.send("GET", SYNC, acct, null, null)), d = o == null ? null : o.optJSONObject("data"),
                    s = d == null ? null : d.optJSONObject("spotify");
            if (o == null) return;
            if (s != null && owe.equals(s.optString("refresh"))) {
                s.put("refresh", t.optString("refresh"));
                long v = o.optLong("v");
                JSONObject b = new JSONObject().put("base", v).put("v", Math.max(System.currentTimeMillis(), v + 1)).put("data", d);
                if (!ok(Http.send("PUT", SYNC, acct, "application/json", b.toString()))) return;
            }
            told(c, owe);
            tellAt = 0;
        } catch (Exception offline) {
        }
    }

    private static synchronized void told(Context c, String owe) {
        JSONObject t = token(c);
        if (!owe.equals(t.optString("owe"))) return;
        t.remove("owe");
        prefs(c).edit().putString(KEY, t.toString()).apply();
    }

    // null = not signed in, offline or rate-limited (trouble says which).
    static Http call(Context c, String method, String path, JSONObject body) {
        return call(c, method, path, body, false);
    }

    private static Http call(Context c, String method, String path, JSONObject body, boolean again) {
        trouble = WAIT;
        if (SystemClock.elapsedRealtime() < quietUntil) return null;
        try {
            trouble = SIGN_IN;
            String a = access(c);
            if (a == null) return null;
            trouble = FINE;
            tell(c);
            Http r =
                    Http.send(
                            method,
                            "https://api.spotify.com/v1" + path,
                            a,
                            body == null ? null : "application/json",
                            body == null ? null : body.toString());
            if (r.status == 429)
                quietUntil =
                        SystemClock.elapsedRealtime() + 1000L * Math.max(5, Math.min(600, r.retryAfter));
            if (r.status == 401) { // ended early: a new one, and the same question once more
                expire(c, a);
                if (!again) return call(c, method, path, body, true);
            }
            return r;
        } catch (Exception e) {
            trouble = OFFLINE;
            return null;
        }
    }

    private static synchronized void expire(Context c, String access) throws Exception {
        JSONObject t = token(c);
        if (!access.equals(t.optString("access"))) return; // there is a newer one already
        t.put("exp", 0);
        prefs(c).edit().putString(KEY, t.toString()).apply();
    }

    // The library's rows as last read: the car shows them at once, and where there is no connection.
    static String library(Context c) {
        return prefs(c).getString("library", "");
    }

    static void library(Context c, String rows) {
        if (signedIn(c)) prefs(c).edit().putString("library", rows).apply();
    }

    static JSONObject json(Http r) {
        try {
            return r == null || r.status != 200 ? null : new JSONObject(r.text);
        } catch (Exception e) {
            return null;
        }
    }

    static boolean ok(Http r) {
        return r != null && r.status < 300;
    }

    static String artists(JSONObject t) {
        JSONArray a = t.optJSONArray("artists");
        StringBuilder b = new StringBuilder();
        for (int i = 0; a != null && i < a.length(); i++)
            b.append(i > 0 ? ", " : "").append(a.optJSONObject(i).optString("name"));
        return b.toString();
    }

    // The smallest picture at least min px wide (else the largest there is).
    static String image(JSONArray a, int min) {
        String best = "";
        int w = 0;
        for (int i = 0; a != null && i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            int n = o.optInt("width", 300);
            if (best.isEmpty() || (w < min ? n > w : n >= min && n < w)) {
                best = o.optString("url");
                w = n;
            }
        }
        return best;
    }

    // As last heard from the account; null / -1: not known. repeat: 0 off, 1 the list, 2 the song.
    static volatile Boolean shuffle;
    static volatile int repeat = -1;

    // What the account plays now; null = nothing, or no answer.
    static CarSong playing(Context c) {
        long t0 = SystemClock.elapsedRealtime();
        JSONObject s = json(call(c, "GET", "/me/player", null));
        JSONObject it = s == null ? null : s.optJSONObject("item");
        if (s != null && s.has("shuffle_state")) {
            shuffle = s.optBoolean("shuffle_state");
            String r = s.optString("repeat_state");
            repeat = "track".equals(r) ? 2 : "context".equals(r) ? 1 : 0;
        }
        if (it == null || !"track".equals(it.optString("type"))) return null;
        CarSong g = new CarSong();
        JSONObject al = it.optJSONObject("album");
        g.web = true;
        g.id = it.optString("id");
        g.title = it.optString("name");
        g.artist = artists(it);
        g.album = al == null ? "" : al.optString("name");
        g.artUrl = al == null ? "" : image(al.optJSONArray("images"), 500);
        g.dur = it.optLong("duration_ms");
        g.playing = s.optBoolean("is_playing");
        g.at = SystemClock.elapsedRealtime();
        g.pos = s.optLong("progress_ms") + (g.playing ? (g.at - t0) / 2 : 0);
        return g;
    }

    // Plays a playlist / album, or songs, wherever Spotify is active - else on this phone, if its app is open.
    static Http play(Context c, JSONObject body) {
        Http r = call(c, "PUT", "/me/player/play", body);
        if (r == null || r.status != 404) return r;
        JSONObject d = json(call(c, "GET", "/me/player/devices", null));
        JSONArray a = d == null ? null : d.optJSONArray("devices");
        String id = "";
        for (int i = 0; a != null && i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o.optBoolean("is_restricted") || o.isNull("id")) continue;
            if (id.isEmpty() || "Smartphone".equals(o.optString("type"))) id = o.optString("id");
        }
        return id.isEmpty() ? r : call(c, "PUT", "/me/player/play?device_id=" + id, body);
    }
}
