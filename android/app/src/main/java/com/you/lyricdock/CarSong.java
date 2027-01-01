package com.you.lyricdock;

import android.graphics.Bitmap;

// The playing song as the car and the media player show it (CarService), wherever it came from.
final class CarSong {
    String id = "", title = "", artist = "", album = "", artUrl = "";
    Bitmap art;
    long dur, pos, at; // pos: ms into the song at elapsedRealtime `at`
    float speed = 1f; // 0: loading, the clock stands
    boolean playing, web; // web: from the Spotify account (SpotifyApi), not a player on this phone

    // The Spotify track, when the player names one ("" otherwise).
    String spotifyId() {
        return id.matches("[A-Za-z0-9]{22}") ? id : "";
    }

    long now() {
        long p = playing ? pos + (long) ((android.os.SystemClock.elapsedRealtime() - at) * speed) : pos;
        return Math.max(0, dur > 0 ? Math.min(p, dur) : p);
    }
}
