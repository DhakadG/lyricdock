package com.you.lyricdock;

// Which lyrics win without the page: Settings -> Lyrics sources, like Lyrics.rank in lyrics.js. Most wanted first, a '-' in
// front = switched off. 0 = never shown.
final class CarRank {
    private static final String KNOWN = ",Apple Music,Spicy Lyrics,Blend,Spotify,LRCLIB,NetEase,Kugou,QQ Music,";

    static double of(String[] order, String source, String kind) {
        if (order.length == 0) return 1; // the page hasn't told us yet
        if (KNOWN.contains("," + source + ",")) {
            for (int i = 0; i < order.length; i++) if (order[i].equals(source + ":" + kind)) return order.length - i;
            return 0;
        }
        for (int i = 0; i < order.length; i++)
            if (order[i].endsWith(":" + kind) && !order[i].startsWith("-")) return order.length - i - 0.5;
        return 0.5;
    }

    // The best a source could do with timed lyrics.
    static double top(String[] order, String source) {
        return Math.max(of(order, source, "word"), of(order, source, "line"));
    }

    // The source's name from Spicy Lyrics' own (PROVIDERS in lyrics.js).
    static String name(String src) {
        String s = src.toLowerCase(java.util.Locale.ROOT);
        String[] by = {
            "spicy_lyrics", "Spicy Lyrics", "apple_music", "Apple Music", "spotify", "Spotify", "spl", "Spicy Lyrics",
            "aml", "Apple Music", "spt", "Spotify", "ldb", "Local DB"
        };
        for (int i = 0; i < by.length; i += 2) if (s.contains(by[i])) return by[i + 1];
        return "Unknown source";
    }
}
