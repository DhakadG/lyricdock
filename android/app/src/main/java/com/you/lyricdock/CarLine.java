package com.you.lyricdock;

// One lyric line: from t to e (ms into the song).
final class CarLine implements Comparable<CarLine> {
    final long t;
    long e;
    final String s;

    CarLine(long t, long e, String s) {
        this.t = t;
        this.e = e;
        this.s = s;
    }

    @Override
    public int compareTo(CarLine o) {
        return Long.compare(t, o.t);
    }
}
