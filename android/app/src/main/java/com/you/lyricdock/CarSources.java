package com.you.lyricdock;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

// The app's other lyrics sources for when its page is closed (in the car above all): Spicy Lyrics by the Spotify track, and
// NetEase, QQ Music and Kugou by name, both through LyricDock's server like api.js. The page leaves here what they need: the
// LyricDock sign-in, a Spicy Lyrics key of the user's own, and the order of sources.
final class CarSources {
    private static final String SERVER = "https://app.lyricdock.losthusky.qzz.io/lyrics/";

    String[] order = {};
    private String token = "", key = "";
    List<CarLine> lines; // what the last question found
    double rank; // and how wanted it is

    CarSources(Context c) {
        try {
            JSONObject o = new JSONObject(c.getSharedPreferences("car", Context.MODE_PRIVATE).getString("sources", "{}"));
            if (o.optLong("exp") > System.currentTimeMillis() / 1000) token = o.optString("token");
            key = o.optString("key");
            JSONArray a = o.optJSONArray("order");
            order = new String[a == null ? 0 : a.length()];
            for (int i = 0; i < order.length; i++) order[i] = a.optString(i);
        } catch (Exception ignored) {
        }
    }

    static void keep(Context c, String json) {
        c.getSharedPreferences("car", Context.MODE_PRIVATE).edit().putString("sources", json).apply();
    }

    // These throw only without a connection. A refusal (signed out, rate limit) is no answer, and not asked again.
    void spicy(String id) throws Exception {
        clear();
        boolean own = !key.isEmpty();
        if (id.isEmpty() || (!own && token.isEmpty())) return;
        Http r = Http.send("GET", (own ? "https://api.spicylyrics.org/v1/lyrics/" : SERVER) + id, own ? key : token, null, null);
        if (r.status == 200) spicy(r.text, order);
    }

    void byName(String title, String artist, long dur) throws Exception {
        clear();
        if (token.isEmpty() || title.isEmpty() || artist.isEmpty()) return;
        String q = "find?t=" + URLEncoder.encode(title, "UTF-8") + "&a=" + URLEncoder.encode(artist, "UTF-8") + "&d=" + dur;
        Http r = Http.send("GET", SERVER + q, token, null, null);
        if (r.status == 200) named(r.text, order);
    }

    private void clear() {
        lines = null;
        rank = 0;
    }

    // Spicy Lyrics' answer (Lyrics.fromSpicy). Lyrics without times can't step along: none for the car.
    private void spicy(String text, String[] order) {
        try {
            JSONObject b = new JSONObject(text).getJSONObject("Body");
            boolean word = "Syllable".equals(b.optString("Type"));
            if (!word && !"Line".equals(b.optString("Type"))) return;
            JSONArray c = b.getJSONArray("Content");
            List<CarLine> l = new ArrayList<CarLine>();
            for (int i = 0; i < c.length() && l.size() < 600; i++) {
                JSONObject v = c.getJSONObject(i);
                if (!"Vocal".equals(v.optString("Type"))) continue;
                JSONObject a = word ? v.getJSONObject("Lead") : v;
                long t = ms(a, "StartTime"), e = ms(a, "EndTime");
                if (word) add(l, t, e, a.getJSONArray("Syllables"), "Text", "TransliteratedText", "StartTime", "IsPartOfWord", 1000);
                else add(l, t, e, str(a, "Text"), str(a, "TransliteratedText"), null);
            }
            offer(l, CarRank.of(order, CarRank.name(str(b, "source")), word ? "word" : "line"));
        } catch (Exception odd) { // an answer we don't understand
        }
    }

    // Every version the server found by name, in the page's own shape (web/src/cnlyrics.js).
    private void named(String text, String[] order) {
        try {
            JSONArray all = new JSONArray(text);
            for (int i = 0; i < all.length(); i++) {
                JSONObject o = all.getJSONObject(i);
                double k = CarRank.of(order, o.optString("source"), o.optString("kind"));
                if (k <= rank || "static".equals(o.optString("kind"))) continue;
                JSONArray c = o.getJSONArray("lines");
                List<CarLine> l = new ArrayList<CarLine>();
                for (int n = 0; n < c.length() && n < 600; n++) {
                    JSONObject x = c.getJSONObject(n);
                    JSONArray w = x.optJSONArray("w");
                    if (w != null) add(l, x.optLong("t"), x.optLong("e"), w, "s", "r", "t", "p", 1);
                    else add(l, x.optLong("t"), x.optLong("e"), str(x, "s"), str(x, "r"), null);
                }
                offer(l, k);
            }
        } catch (Exception odd) {
        }
    }

    private void offer(List<CarLine> l, double k) {
        if (l.isEmpty() || k <= rank) return;
        Collections.sort(l);
        lines = l;
        rank = k;
    }

    private static long ms(JSONObject o, String k) {
        return Math.round(o.optDouble(k, 0) * 1000);
    }

    private static String str(JSONObject o, String k) {
        return o.isNull(k) ? "" : o.optString(k);
    }

    private static void add(List<CarLine> l, long t, long e, String s, String r, long[] w) {
        if (s.trim().isEmpty()) return;
        CarLine x = new CarLine(t, e, s.trim());
        x.w = w;
        if (!r.trim().isEmpty()) x.r = r.trim();
        l.add(x);
    }

    // A line of syllables: one that is part of a word joins the next without a space.
    private static void add(
            List<CarLine> l, long t, long e, JSONArray a, String text, String roman, String at, String part, int unit) {
        StringBuilder s = new StringBuilder(), r = new StringBuilder();
        List<Long> w = new ArrayList<Long>();
        boolean joined = false, own = false;
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o == null) continue;
            String x = str(o, text).trim(), y = str(o, roman).trim();
            if (x.isEmpty()) continue;
            if (!joined) {
                if (s.length() > 0) {
                    s.append(' ');
                    r.append(' ');
                }
                w.add(Math.round(o.optDouble(at, 0) * unit));
            }
            s.append(x);
            r.append(y.isEmpty() ? x : y);
            own |= !y.isEmpty();
            joined = o.optBoolean(part);
        }
        long[] k = new long[w.size()];
        for (int i = 0; i < k.length; i++) k[i] = w.get(i);
        add(l, t, e, s.toString(), own ? r.toString() : "", k);
    }
}
