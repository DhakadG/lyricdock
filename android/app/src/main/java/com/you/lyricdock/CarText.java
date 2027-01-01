package com.you.lyricdock;

import java.util.List;

// What a media player shows for a song: its two rows of text, with the line being sung in one of them. Used by the car
// (CarService) and the phone's own player (MediaNotif), so both read the same. The car cuts what is too wide for a row.
final class CarText {
    static final double BIG = 30, SMALL = 40; // what fits in a row on a small card of Android Auto (CarFit.width)
    static final int OFF = 0, TOP = 1, UNDER = 2; // the line: nowhere, in the big row, in the small row

    final String top, under;
    final long next; // ms until the text changes by itself (at most 1000)

    private CarText(String top, String under, long next) {
        this.top = top;
        this.under = under;
        this.next = next;
    }

    // delay: lyrics this many ms later (sound over Bluetooth or the car arrives late).
    static CarText of(CarSong s, List<CarLine> l, int mode, long delay, double size) {
        double big = BIG * size, small = SMALL * size; // size 0: as long as it is
        long p = s.now() - delay;
        int i = mode == OFF ? -1 : CarLyrics.at(l, p);
        long next = 1000;
        for (int k = 0; mode != OFF && l != null && k < l.size(); k++) {
            CarLine x = l.get(k);
            if (x.t > p) next = Math.min(next, x.t - p + 5);
            if (x.e + 1500 > p) next = Math.min(next, x.e + 1505 - p);
            if (x.t > p) break;
        }
        next = Math.max(30, next);
        if (i < 0) return new CarText(CarFit.title(s.title, big), CarFit.artists(s.artist, small), next);
        String line = l.get(i).s;
        if (mode == UNDER) return new CarText(CarFit.title(s.title, big), line, next);
        return new CarText(line, CarFit.both(s.title, s.artist, small), next);
    }
}
