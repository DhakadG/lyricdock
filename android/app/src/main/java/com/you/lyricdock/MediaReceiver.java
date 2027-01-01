package com.you.lyricdock;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

// Notification (MediaNotif) and widget (NowPlaying) buttons -> the running app. Not running: open
// it, since the
// app is what talks to Spotify.
public class MediaReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        MainActivity a = MainActivity.current;
        if (a != null) {
            a.mediaCmd(intent.getStringExtra("cmd"));
            return;
        }
        // Without the page: straight to the player on this phone, if the widget shows its music (not the computer's or
        // another device's).
        String cmd = intent.getStringExtra("cmd");
        if (cmd != null && NowPlaying.onPhone(ctx, PlayerWatch.song())) {
            PlayerWatch.cmd(cmd, 0);
            return;
        }
        try {
            ctx.startActivity(
                    new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception ignored) {
        }
    }
}
