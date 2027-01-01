package com.you.lyricdock;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

// Update install results (Updater) and "we were just updated" -> relaunch the dock.
public class InstallReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
            String v = "";
            try {
                v =
                        " to v"
                                + ctx.getPackageManager()
                                        .getPackageInfo(ctx.getPackageName(), 0)
                                        .versionName;
            } catch (Exception ignored) {
            }
            Reopen.now(
                    ctx,
                    "LyricDock updated" + v,
                    "Tap to reopen the dock"); // Android 10+ blocks a plain startActivity here
            return;
        }
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -1);
        // Cancelled, no room, another signature: the page would say "installing" for good.
        if (status > PackageInstaller.STATUS_SUCCESS) {
            Updater.failed(
                    status == PackageInstaller.STATUS_FAILURE_ABORTED
                            ? "cancelled"
                            : String.valueOf(
                                    intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)));
            return;
        }
        // Not device owner: Android wants the user to confirm the install.
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            @SuppressWarnings("deprecation") // the typed overload is API 33+, minSdk is 26
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) ctx.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
    }
}
