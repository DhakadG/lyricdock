package com.you.lyricdock;

import android.media.MediaDescription;

import java.util.List;

// The queue CarService read on its network thread, back on the main one.
final class CarQueue implements Runnable {
    private final CarService c;
    private final String id;
    private final List<MediaDescription> l;

    CarQueue(CarService c, String id, List<MediaDescription> l) {
        this.c = c;
        this.id = id;
        this.l = l;
    }

    @Override
    public void run() {
        c.setQueue(id, l);
    }
}
