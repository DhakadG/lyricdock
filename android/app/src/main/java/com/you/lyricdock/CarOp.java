package com.you.lyricdock;

import android.media.browse.MediaBrowser;
import android.service.media.MediaBrowserService;

import java.util.List;

// Small jobs of CarService, on its main or its network thread (no inner / anonymous classes - see DockServer).
final class CarOp implements Runnable {
    static final int TOKEN = 1, POLL = 2, QUEUE = 3, LIKED = 4, LIKE = 5, ART = 6, CMD = 7, PLAY = 8, SEARCH = 9, LIBRARY = 10, FRONT = 11, STOP = 12, DEVICES = 13;
    private final CarService c;
    private final int op;
    private final String s;
    private final long n;
    MediaBrowserService.Result<List<MediaBrowser.MediaItem>> result;

    CarOp(CarService c, int op, String s, long n) {
        this.c = c;
        this.op = op;
        this.s = s;
        this.n = n;
    }

    @Override
    public void run() {
        try {
            if (op == TOKEN) c.giveToken();
            else if (op == POLL) c.poll();
            else if (op == QUEUE) c.loadQueue(s);
            else if (op == LIKED) c.loadLiked(s);
            else if (op == LIKE) c.sendLike(s, n != 0);
            else if (op == ART) c.loadArt(s);
            else if (op == CMD) c.sendCmd(s, n);
            else if (op == PLAY) c.sendPlay(s);
            else if (op == SEARCH) c.sendSearch(s);
            else if (op == FRONT) c.front();
            else if (op == STOP) c.stopSelf();
            else if (op == LIBRARY || op == DEVICES) {
                List<MediaBrowser.MediaItem> l = op == LIBRARY ? c.library() : c.devices();
                if (result != null) result.sendResult(l);
                result = null;
            }
        } catch (Exception e) { // the car's screen must never take the app down
            if (result != null) result.sendResult(null); // (an unanswered list turns forever)
        }
    }
}
