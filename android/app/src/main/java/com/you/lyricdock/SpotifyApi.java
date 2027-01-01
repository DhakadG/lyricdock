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

    // From the page: {refresh, cid, access, exp, uid, own}; {} = signed out. own: it just got it from Spotify. Without that, its
    // copy may be older than one refreshed here meanwhile, which then stays until the page takes it,
    // unless the page has moved to another account (uid).
    static synchronized void keep(Context c, String json) {
        try {
            JSONObject o = new JSONObject(json);
            boolean own = o.optBoolean("own");
            JSONObject t = token(c);
            String uid = o.optString("uid"), was = t.optString("uid");
            boolean moved = !uid.isEmpty() && !was.isEmpty() && !uid.equals(was);
            if (!own && !moved && !o.optString("refresh").isEmpty() && t.optBoolean("mine")) return;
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
        prefs(c).edit().putString(KEY, t.toString()).apply();
        return t.toString();
    }

    // Holds the lock while Spotify answers, on purpose: a page that took the sign-in meanwhile would spend the same refresh
    // token a second time, and Spotify signs the account out for that.
    private static synchronized String access(Context c) throws Exception {
        JSONObject t = token(c);
        String refresh = t.optString("refresh"), cid = t.optString("cid");
        if (refresh.isEmpty() || cid.isEmpty() || refresh.equals(refused)) return null;
        String a = t.isNull("access") ? "" : t.optString("access");
        if (!a.isEmpty() && System.currentTimeMillis() < t.optLong("exp")) return a;
        Http r =
                Http.send(
                        "POST",
                        "https://accounts.spotify.com/api/token",
                        null,
                        "application/x-www-form-urlencoded",
                        "grant_type=refresh_token&client_id=" + URLEncoder.encode(cid, "UTF-8")
                                + "&refresh_token=" + URLEncoder.encode(refresh, "UTF-8"));
        if (r.status == 400) refused = refresh;
        if (r.status != 200) return null; // the page sorts a refused sign-in out, with the user
        JSONObject j = new JSONObject(r.text);
        t.put("access", j.getString("access_token"));
        t.put("refresh", j.optString("refresh_token", refresh));
        t.put("exp", System.currentTimeMillis() + (j.optLong("expires_in", 3600) - 60) * 1000);
        t.put("mine", true);
        prefs(c).edit().putString(KEY, t.toString()).commit();
        return t.getString("access");
    }

    // null = not signed in, offline or rate-limited.
    static Http call(Context c, String method, String path, JSONObject body) {
        if (SystemClock.elapsedRealtime() < quietUntil) return null;
        try {
            String a = access(c);
            if (a == null) return null;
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
            if (r.status == 401) expire(c);
            return r;
        } catch (Exception e) {
            return null;
        }
    }

    private static synchronized void expire(Context c) throws Exception {
        JSONObject t = token(c);
        t.put("exp", 0);
        prefs(c).edit().putString(KEY, t.toString()).apply();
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

    // What the account plays now; null = nothing, or no answer.
    static CarSong playing(Context c) {
        long t0 = SystemClock.elapsedRealtime();
        JSONObject s = json(call(c, "GET", "/me/player", null));
        JSONObject it = s == null ? null : s.optJSONObject("item");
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
