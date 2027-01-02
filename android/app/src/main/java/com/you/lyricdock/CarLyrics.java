package com.you.lyricdock;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// Line-synced lyrics for the car, by song. The page hands over its own while it runs (fromPage: more
// blended, and in the script the user reads); otherwise the same sources are asked here (CarSources, and
// LRCLIB like Lrclib in spotify.js), because in the car the page is usually not running. No inner or anonymous classes (see
// DockServer).
final class CarLyrics implements Runnable {
    private static final int KEEP = 12;
    private static final long RETRY_MS = 30000; // no connection: ask again (tunnels)
    private static final LinkedHashMap<String, List<CarLine>> found =
            new LinkedHashMap<String, List<CarLine>>();
    private static final LinkedHashMap<String, Long> asked = new LinkedHashMap<String, Long>();
    private static final LinkedHashMap<String, String> names = new LinkedHashMap<String, String>();
    private static final Pattern STAMP = Pattern.compile("\\[(\\d+):(\\d+(?:[.:]\\d+)?)\\]"),
            ROW = Pattern.compile("^((?:\\[\\d+:\\d+(?:[.:]\\d+)?\\])+)\\s*(.*)");

    private final String id, title, artist, album;
    private final long dur;
    private final Context c;

    private CarLyrics(Context c, CarSong s) {
        this.c = c;
        id = s.id;
        title = s.title;
        artist = s.artist;
        album = s.album;
        dur = s.dur;
    }

    // The song's lines; null = not known (yet), empty = there are none. Starts the lookup the first time.
    static List<CarLine> of(Context c, CarSong s) {
        synchronized (found) {
            List<CarLine> l = found.get(s.id);
            if (l != null) return l;
            // The page can know the song by another id (from the computer or the account; the player here names none).
            String page = names.get(name(s.title, s.artist));
            l = page == null ? null : found.get(page);
            if (l != null) return l;
            Long at = asked.get(s.id);
            long now = android.os.SystemClock.elapsedRealtime();
            // (Players name a song a moment before its length, and LRCLIB can't tell same-named songs
            // apart without it.)
            if (s.title.isEmpty() || s.dur <= 0 || (at != null && now - at < RETRY_MS)) return null;
            asked.put(s.id, now);
            trim(asked);
        }
        new Thread(new CarLyrics(c.getApplicationContext(), s), "car-lyrics").start();
        return null;
    }

    private static String name(String title, String artist) {
        return words(title) + '\n' + words(artist.split(",")[0]);
    }

    // Only what is already here (MediaNotif: the page looks lyrics up itself).
    static List<CarLine> known(String id) {
        synchronized (found) {
            return found.get(id);
        }
    }

    private static void trim(LinkedHashMap<String, ?> m) {
        Iterator<String> it = m.keySet().iterator();
        while (m.size() > KEEP && it.hasNext()) {
            it.next();
            it.remove();
        }
    }

    // page: the page's own, which win over the ones looked up here. was: what the lookup itself put there before.
    private static void keep(String id, List<CarLine> l, boolean page, List<CarLine> was) {
        synchronized (found) {
            if (!page && found.get(id) != was) return;
            found.remove(id);
            found.put(id, l);
            trim(found);
        }
        CarService.poke(true);
        MediaNotif.again(id);
    }

    // [{t, e, s, w}] from the page (features.js), for the song it calls id.
    static void fromPage(String id, String title, String artist, String json) {
        try {
            synchronized (found) {
                names.put(name(title, artist), id);
                trim(names);
            }
            JSONArray a = new JSONArray(json);
            List<CarLine> l = new ArrayList<CarLine>();
            for (int i = 0; i < a.length() && i < 600; i++) {
                JSONObject o = a.getJSONObject(i);
                String s = o.optString("s").trim();
                if (s.isEmpty()) continue;
                CarLine x = new CarLine(o.optLong("t"), o.optLong("e"), s);
                JSONArray w = o.optJSONArray("w");
                if (w != null) {
                    x.w = new long[w.length()];
                    for (int k = 0; k < x.w.length; k++) x.w[k] = w.optLong(k);
                }
                l.add(x);
            }
            if (!l.isEmpty()) keep(id, l, true, null);
            else { // the page shows none any more
                synchronized (found) {
                    found.remove(id);
                }
                CarService.poke(true);
                MediaNotif.again(id);
            }
        } catch (Exception ignored) {
        }
    }

    // In the letters Settings -> Romanization asks for, like on the phone (the page's already are).
    static List<CarLine> in(List<CarLine> l, String roman) {
        if (l == null) return null;
        List<CarLine> out = new ArrayList<CarLine>();
        for (CarLine x : l) {
            CarLine n = new CarLine(x.t, x.e, Roman.line(x.r != null && Roman.latin(x.s, roman) ? x.r : x.s, roman));
            n.w = x.w;
            out.add(n);
        }
        return out;
    }

    // The line sung at p, or -1 in a gap (a little after a line ends it still counts, like the page's lineAt).
    static int at(List<CarLine> l, long p) {
        int i = -1;
        for (int k = 0; l != null && k < l.size() && l.get(k).t <= p; k++) i = k;
        return i >= 0 && p < l.get(i).e + 1500 ? i : -1;
    }

    @Override
    public void run() {
        CarSources more = new CarSources(c);
        List<CarLine> best = null;
        double rank = 0;
        boolean offline = false;
        // Each is shown as soon as it is there; the next is asked only if Settings -> Lyrics sources can want it more.
        for (int i = 0; i < 3; i++) {
            List<CarLine> l = null;
            double k = 0;
            try {
                if (i == 1) {
                    k = CarRank.of(more.order, "LRCLIB", "line");
                    if (k > rank) l = lookup();
                } else {
                    if (i == 0) more.spicy(id.matches("[A-Za-z0-9]{22}") ? id : "");
                    else if (rank < byName(more.order)) more.byName(title, artist, dur);
                    else break;
                    l = more.lines;
                    k = more.rank;
                }
            } catch (Exception lost) { // asked again after RETRY_MS
                offline = true;
            }
            if (l == null || l.isEmpty() || k <= rank) continue;
            keep(id, l, false, best);
            best = l;
            rank = k;
        }
        if (best == null && !offline) keep(id, new ArrayList<CarLine>(), false, null);
    }

    private static double byName(String[] order) {
        return Math.max(
                CarRank.top(order, "NetEase"), Math.max(CarRank.top(order, "Kugou"), CarRank.top(order, "QQ Music")));
    }

    private static String q(String s) throws Exception {
        return URLEncoder.encode(s, "UTF-8");
    }

    private List<CarLine> lookup() throws Exception {
        String first = artist.split(",")[0].trim();
        List<CarLine> l = exact(first);
        if ((l == null || l.isEmpty()) && !first.equals(artist)) l = exact(artist); // "Tyler, The Creator" is one name
        String[] asks = {title + " " + first, CarFit.bare(title) + " " + first, CarFit.bare(title)};
        for (int i = 0; (l == null || l.isEmpty()) && i < asks.length; i++) {
            if (i > 0 && asks[i].equals(asks[i - 1])) continue;
            String r = Http.get("https://lrclib.net/api/search?q=" + q(asks[i]));
            if (r != null) l = lrc(pick(new JSONArray(r)));
        }
        return l == null ? new ArrayList<CarLine>() : l;
    }

    private List<CarLine> exact(String by) throws Exception {
        String hit =
                Http.get(
                        "https://lrclib.net/api/get?track_name=" + q(title) + "&artist_name=" + q(by)
                                + "&album_name=" + q(album) + "&duration=" + Math.round(dur / 1000.0));
        return hit == null ? null : lrc(synced(new JSONObject(hit)));
    }

    private static String synced(JSONObject o) {
        return o.isNull("syncedLyrics") ? "" : o.optString("syncedLyrics");
    }

    private static String words(String s) {
        return java.text.Normalizer.normalize(s.toLowerCase(java.util.Locale.ROOT), java.text.Normalizer.Form.NFD)
                .replaceAll("(?<=\\p{IsLatin})\\p{M}+", "")
                .replaceAll("[^\\p{L}\\p{M}\\p{N}]+", " ")
                .trim();
    }

    private static boolean latin(String s) {
        return s.matches("(?s).*\\p{IsLatin}.*");
    }

    // A search finds the words anywhere: somebody else's song of this name is no answer. Same rule as Match.same in
    // phone.js (another script can't be compared: the length decides).
    private boolean same(JSONObject o) {
        String a = words(CarFit.bare(title)), b = words(CarFit.bare(o.optString("trackName")));
        if (!a.isEmpty() && !b.isEmpty() && latin(a) == latin(b)
                && !a.equals(b) && !a.startsWith(b + " ") && !b.startsWith(a + " ")) return false;
        a = words(artist);
        b = words(o.optString("artistName"));
        if (a.isEmpty() || b.isEmpty() || a.equals(b) || latin(a) != latin(b)) return true;
        for (String w : a.split(" "))
            if (!w.matches("the|and|of|a|de|la|dj|mc|feat|ft|with|x") && (" " + b + " ").contains(" " + w + " "))
                return true;
        return false;
    }

    // The synced version closest in length: over 5 s off is another recording.
    private String pick(JSONArray a) {
        String best = "";
        double off = 5;
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o == null || synced(o).isEmpty() || !same(o)) continue;
            double d = Math.abs(o.optDouble("duration", 0) - dur / 1000.0);
            if (d < off) {
                off = d;
                best = synced(o);
            }
        }
        return best;
    }

    // A repeated line can carry several times: "[00:12.00][01:30.00]text" is one line at each time.
    static List<CarLine> lrc(String text) {
        List<CarLine> all = new ArrayList<CarLine>();
        for (String row : text.split("\n")) {
            Matcher m = ROW.matcher(row.trim());
            if (!m.matches()) continue;
            Matcher t = STAMP.matcher(m.group(1));
            while (t.find())
                all.add(
                        new CarLine(
                                Math.round(
                                        (Integer.parseInt(t.group(1)) * 60
                                                        + Double.parseDouble(t.group(2).replace(':', '.')))
                                                * 1000),
                                0,
                                m.group(2).trim()));
        }
        Collections.sort(all);
        List<CarLine> out = new ArrayList<CarLine>();
        for (int i = 0; i < all.size(); i++) { // an empty line ends the one before it
            CarLine l = all.get(i);
            l.e = i + 1 < all.size() ? all.get(i + 1).t : l.t + 5000;
            if (!l.s.isEmpty()) out.add(l);
        }
        return out;
    }
}
