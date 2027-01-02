package com.you.lyricdock;

import java.util.ArrayList;
import java.util.List;

// Android Auto gives the song's two texts one row each and cuts what doesn't fit, and text may not scroll there. So a long
// lyric line is shown in parts, each when it is sung, and the song's name drops what matters least. Plain Java, no Android:
// tests/car.test.mjs runs it.
final class CarFit {
    private CarFit() {
    }

    // About how wide a text is, in average letters.
    static double width(String s) {
        double w = 0;
        for (int i = 0; i < s.length(); ) {
            int c = s.codePointAt(i), t = Character.getType(c);
            i += Character.charCount(c);
            if (t == Character.NON_SPACING_MARK || t == Character.ENCLOSING_MARK || t == Character.FORMAT) continue;
            if (t == Character.COMBINING_SPACING_MARK) w += 0.5;
            else if (c >= 0x1100 && Character.isIdeographic(c) || (c >= 0x3040 && c < 0x3100) || (c >= 0xac00 && c < 0xd7b0)) w += 1.8;
            else if ("iljtfrI.,:;'!|()[] \u00b7".indexOf(c) >= 0) w += 0.55;
            else if (c == 'm' || c == 'w' || c == 'M' || c == 'W') w += 1.5;
            else if (Character.isUpperCase(c)) w += 1.2;
            else w += 1;
        }
        return w;
    }

    // The line in parts no wider than max, about equally long, broken between words.
    static List<String> split(String s, double max) {
        List<String> out = new ArrayList<String>();
        int n = max <= 0 ? 1 : (int) Math.ceil(width(s) / max);
        for (; n > 1; n++) {
            out = fill(s, n, max);
            if (out != null) return out;
            if (n > s.length()) break;
        }
        out = new ArrayList<String>();
        out.add(s);
        return out;
    }

    // n parts as even as the words allow; null when that leaves one too wide.
    private static List<String> fill(String s, int n, double max) {
        String[] words = s.split(" ");
        List<String> out = new ArrayList<String>();
        double left = width(s);
        int k = 0;
        for (int part = 0; part < n && k < words.length; part++) {
            double goal = left / (n - part);
            StringBuilder b = new StringBuilder(words[k++]);
            while (k < words.length) {
                double now = width(b.toString()), next = width(b + " " + words[k]);
                if (next > max || (part < n - 1 && next - goal > goal - now)) break;
                b.append(' ').append(words[k++]);
            }
            // (one word wider than the row can't be helped)
            if (width(b.toString()) > max && b.indexOf(" ") >= 0) return null;
            left -= width(b.toString());
            out.add(b.toString());
        }
        return k < words.length ? null : out;
    }

    // The lines as the player shows them: a long one becomes several, each from when it is sung. With word times (w: one
    // per word) exactly; else by its share of the line, without the pause there may be before the next line.
    static List<CarLine> parts(List<CarLine> lines, double max) {
        if (lines == null || max <= 0) return lines;
        List<CarLine> out = new ArrayList<CarLine>();
        for (CarLine l : lines) {
            List<String> p = split(l.s, max);
            double all = width(l.s), done = 0;
            long sung = Math.min(l.e - l.t, (long) (all * 220));
            // Too quick to read in so many pieces: fewer, and the car cuts the rest.
            while (p.size() > 1 && sung / p.size() < 600) p = merge(p);
            int words = 0, count = l.s.split(" ").length;
            long from = l.t;
            for (int i = 0; i < p.size(); i++) {
                String s = p.get(i);
                done += width(s);
                words += s.split(" ").length;
                long to = l.e;
                if (i + 1 < p.size()) {
                    to = l.w != null && l.w.length == count ? l.w[words] : l.t + (long) (sung * Math.min(1, done / all));
                    to = Math.max(from + 1, Math.min(l.e, to));
                }
                out.add(new CarLine(from, to, s));
                from = to;
            }
        }
        return out;
    }

    private static List<String> merge(List<String> p) {
        List<String> out = new ArrayList<String>();
        int n = p.size() - 1;
        for (int i = 0; i < n; i++) out.add(i < n - 1 ? p.get(i) : p.get(i) + " " + p.get(i + 1));
        return out;
    }

    // "Bhare Naina (From "Ra.One") [feat. X]" -> "Bhare Naina", when it is too long.
    static String title(String s, double max) {
        return max <= 0 || width(s) <= max ? s : bare(s);
    }

    // "Song - Remastered 2011", "Song (feat. X)" -> "Song"
    static String bare(String s) {
        String b = s.replaceAll("\\s*[(\\[][^)\\]]*[)\\]]", "").replaceAll("\\s+-\\s+.*$", "").trim();
        return b.isEmpty() ? s : b;
    }

    // As many artists as fit whole, and how many more there are: "A, B +2".
    static String artists(String s, double max) {
        if (max <= 0 || width(s) <= max) return s;
        String[] a = s.split(", ");
        for (int n = a.length - 1; n > 0; n--) {
            StringBuilder b = new StringBuilder(a[0]);
            for (int i = 1; i < n; i++) b.append(", ").append(a[i]);
            b.append(" +").append(a.length - n);
            if (n == 1 || width(b.toString()) <= max) return b.toString();
        }
        return s;
    }

    // Song and artists in one row: the song first, whole; then the artists there is room for.
    static String both(String title, String artist, double max) {
        if (artist.isEmpty()) return title(title, max);
        String dot = " \u00b7 ", all = title + dot + artist;
        if (max <= 0 || width(all) <= max) return all;
        String t = bare(title), a = artists(artist, max - width(t + dot));
        if (width(t + dot + a) <= max) return t + dot + a;
        a = artist.split(", ")[0];
        return width(t + dot + a) <= max ? t + dot + a : t;
    }
}
