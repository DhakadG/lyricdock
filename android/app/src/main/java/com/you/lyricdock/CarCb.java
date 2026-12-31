package com.you.lyricdock;

import android.media.session.MediaSession;
import android.os.Bundle;

// The car's buttons (Android Auto, steering wheel, Assistant) -> CarService.
class CarCb extends MediaSession.Callback {
    private final CarService c;

    CarCb(CarService c) {
        this.c = c;
    }

    @Override
    public void onPlay() {
        c.cmd("play", 0);
    }

    @Override
    public void onPause() {
        c.cmd("pause", 0);
    }

    @Override
    public void onStop() {
        c.cmd("pause", 0);
    }

    @Override
    public void onSkipToNext() {
        c.cmd("next", 0);
    }

    @Override
    public void onSkipToPrevious() {
        c.cmd("prev", 0);
    }

    @Override
    public void onSeekTo(long pos) {
        c.cmd("seek", pos);
    }

    @Override
    public void onSkipToQueueItem(long id) {
        c.queueItem(id);
    }

    @Override
    public void onPlayFromMediaId(String id, Bundle extras) {
        c.picked(id);
    }

    @Override
    public void onPlayFromSearch(String query, Bundle extras) {
        c.search(query);
    }

    @Override
    public void onCustomAction(String action, Bundle extras) {
        c.picked(action);
    }
}
