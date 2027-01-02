package com.you.lyricdock;

import android.app.Activity;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.IntentFilter;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ActivityInfo;
import android.os.Build;
import android.os.Bundle;
import android.view.DisplayCutout;
import android.view.KeyEvent;
import android.view.RoundedCorner;
import android.view.WindowInsets;
import android.provider.Settings;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Collections;
import java.util.concurrent.ConcurrentLinkedQueue;

// Also the UI-thread Runnable that hands queued bridge messages to the page, and the insets
// listener
// (no inner/anonymous classes - see DockServer).
public class MainActivity extends Activity
        implements Runnable, View.OnApplyWindowInsetsListener, ValueCallback<String> {
    WebView web;
    FrameLayout root;
    DockServer server;
    final ConcurrentLinkedQueue<String> inbox = new ConcurrentLinkedQueue<>();
    static volatile MainActivity current; // for MediaReceiver (notification buttons)
    static volatile boolean volKeys = true;
    android.net.wifi.WifiManager.WifiLock wifiLock;
    LoginClient login; // Spotify's sign-in page, while it is up
    boolean dev;
    volatile boolean shown; // on screen: onStart .. onStop
    private long rebuiltAt;

    // Called on the server thread.
    void deliver(String msg) {
        inbox.add(msg);
        root.post(this);
    }

    // Messages arrive from the network: pass them as a quoted string, never as raw JS.
    @Override
    public void run() {
        for (String m; web != null && (m = inbox.poll()) != null; )
            web.evaluateJavascript("dock(JSON.parse(" + JSONObject.quote(m) + "))", null);
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        current = this;
        immersive = getSharedPreferences("dock", MODE_PRIVATE).getBoolean("immersive", true);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // Draw into the camera-notch strip too (it showed as a black bar in landscape).
        if (Build.VERSION.SDK_INT >= 28)
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        CrashLog.install(
                this); // a crash on any thread is written down (shown on the next start) instead of
        // vanishing
        // Development builds only (scripts/build-apk.ps1 without -Release): page inspection over
        // adb, and the adb
        // link below. A release build has neither, so adb on the phone can't read the app's tokens
        // or drive the page.
        dev =
                (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE)
                        != 0;
        WebView.setWebContentsDebuggingEnabled(dev);
        root =
                new FrameLayout(
                        this); // hosts the dock page, and the Spotify login overlay when open
        setContentView(root);
        makeWeb();
        kiosk();
        // Keep Wi-Fi out of power-save while the dock runs: its naps stalled the WebRTC link long
        // enough to drop.
        try {
            android.net.wifi.WifiManager wm =
                    (android.net.wifi.WifiManager)
                            getApplicationContext().getSystemService(WIFI_SERVICE);
            // HIGH_PERF is deprecated (API 34) but LOW_LATENCY only exists from API 29, and minSdk
            // is 26.
            @SuppressWarnings("deprecation")
            int mode = android.net.wifi.WifiManager.WIFI_MODE_FULL_HIGH_PERF;
            wifiLock = wm.createWifiLock(mode, "lyricdock:link");
            wifiLock.setReferenceCounted(false); // held while the dock is on screen: onStart / onStop
        } catch (Exception ignored) {
        }
        if (dev) {
            server = new DockServer(this);
            server.start();
        }
        signedIn(getIntent()); // started cold by the sign-in link
    }

    ChromeClient chrome;

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        if (code == ChromeClient.MIC && chrome != null)
            chrome.answered(res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED);
    }

    // ---- "Any app on this phone" (PlayerWatch.java, phone.js). Called on the main thread.
    void phone(String json) {
        if (web != null)
            web.evaluateJavascript(
                    "window.phoneMsg&&phoneMsg(JSON.parse(" + JSONObject.quote(json) + "))", null);
    }

    // Listen's microphone (NativeEar.java): false = no permission yet (Android asks, the page tries again).
    @JavascriptInterface
    public boolean earStart(String which) {
        if (NativeEar.start(this, which)) return true;
        if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[] {android.Manifest.permission.RECORD_AUDIO}, ChromeClient.MIC);
        return false;
    }

    @JavascriptInterface
    public void earStop() {
        NativeEar.stop();
    }

    @JavascriptInterface
    public String earLevel() {
        return NativeEar.level();
    }

    @JavascriptInterface
    public String earClip(int ms) {
        return NativeEar.clip(ms);
    }

    @JavascriptInterface
    public boolean micAllowed() {
        return checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
    }

    // Listen's fingerprint to Shazam (ShazamFetch.java); the answer comes back through deliver().
    @JavascriptInterface
    public void shazam(int id, String uri, int ms) {
        new Thread(new ShazamFetch(this, id, uri, ms)).start();
    }

    // Search -> play with Spotify running nowhere (spotify.js control): Spotify's app opened on the song, so it becomes
    // a device the Web API can play on; then the dock comes back (toFront). false = no Spotify app here.
    @JavascriptInterface
    public boolean openSpotify(String uri) {
        if (uri == null || !uri.matches("spotify:(track|album|playlist|artist|show|episode):[A-Za-z0-9]{1,40}"))
            return false;
        Intent i = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(uri)).setPackage("com.spotify.music");
        if (i.resolveActivity(getPackageManager()) == null) return false;
        runOnUiThread(new UiOp(this, UiOp.OPEN_APP, 0, uri));
        return true;
    }

    @JavascriptInterface
    public void toFront() {
        runOnUiThread(new UiOp(this, UiOp.FRONT, 0, null));
    }

    void openApp(String uri) {
        if (isOwner())
            try {
                stopLockTask(); // kiosk mode pins the dock; onResume pins it again
            } catch (Exception ignored) {
            }
        try {
            startActivity(
                    new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(uri))
                            .setPackage("com.spotify.music")
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception ignored) {
        }
    }

    void toFrontNow() {
        try {
            startActivity(
                    new Intent(this, MainActivity.class)
                            .addFlags(
                                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                                            | Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception ignored) {
        }
    }

    // Where this phone's sound comes out (app.js: a lyrics delay is kept per output - Bluetooth runs late):
    // "bt:<name>", "wired" or "speaker".
    @JavascriptInterface
    public String audioRoute() {
        android.media.AudioManager am = (android.media.AudioManager) getSystemService(AUDIO_SERVICE);
        String wired = null;
        for (android.media.AudioDeviceInfo d : am.getDevices(android.media.AudioManager.GET_DEVICES_OUTPUTS)) {
            int t = d.getType();
            if (t == android.media.AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                    || (Build.VERSION.SDK_INT >= 31 && t == android.media.AudioDeviceInfo.TYPE_BLE_HEADSET))
                return "bt:" + d.getProductName();
            if (t == android.media.AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                    || t == android.media.AudioDeviceInfo.TYPE_WIRED_HEADSET
                    || t == android.media.AudioDeviceInfo.TYPE_USB_HEADSET) wired = "wired";
        }
        return wired != null ? wired : "speaker";
    }

    @JavascriptInterface
    public boolean phoneAccess() {
        return PlayerWatch.allowed(this);
    }

    @JavascriptInterface
    public void phoneResend() {
        PlayerWatch.resend();
    }

    @JavascriptInterface
    public void phoneCmd(String c, double arg) {
        PlayerWatch.cmd(c, (long) arg);
    }

    // To a song in the player's queue. Its id comes as text: a JS number can't hold every long.
    @JavascriptInterface
    public void phoneSkip(String qid) {
        try {
            PlayerWatch.cmd("skipTo", Long.parseLong(qid));
        } catch (NumberFormatException ignored) {
        }
    }

    @JavascriptInterface
    public void openPhoneAccess() {
        runOnUiThread(new UiOp(this, UiOp.ACCESS, 0, null));
    }

    // Android's notification-access switch: straight to LyricDock's own page where the phone has
    // one (11+).
    void openAccess() {
        if (isOwner())
            try {
                stopLockTask(); // kiosk mode pins the dock; onResume pins it again
            } catch (Exception ignored) {
            }
        Intent i =
                Build.VERSION.SDK_INT >= 30
                        ? new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                                .putExtra(
                                        Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                                        new android.content.ComponentName(this, PlayerWatch.class)
                                                .flattenToString())
                        : new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        try {
            startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception e) {
            startActivity(
                    new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
    }

    // ---- LyricDock sign-in (account.js). Google won't sign in inside a WebView, so the page opens
    // auth.lyricdock in
    // the phone's browser; it comes back here as lyricdock://signed-in?code=... (intent filter in
    // AndroidManifest.xml).
    static final String SIGN_IN = "https://auth.lyricdock.losthusky.qzz.io/login?";
    volatile String ssoLink;

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        signedIn(i);
    }

    void signedIn(Intent i) {
        android.net.Uri u = i == null ? null : i.getData();
        if (u == null || !"lyricdock".equals(u.getScheme()) || !"signed-in".equals(u.getHost()))
            return;
        ssoLink = u.toString(); // the code is only good with the verifier the page kept, so a
        // forged link can't sign in
        if (web != null) web.evaluateJavascript("window.Account&&Account.check()", null);
    }

    // The link once (the page also asks on start, in case it arrived before the page was ready).
    @JavascriptInterface
    public String ssoResult() {
        String s = ssoLink;
        ssoLink = null;
        return s == null ? "" : s;
    }

    // Only auth.lyricdock's sign-in page may be opened. false = no browser on the phone.
    @JavascriptInterface
    public boolean signIn(String url) {
        if (url == null || !url.startsWith(SIGN_IN) || url.length() > 300) return false;
        Intent v = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url));
        if (v.resolveActivity(getPackageManager()) == null) return false;
        runOnUiThread(new UiOp(this, UiOp.OPEN_URL, 0, url));
        return true;
    }

    // A link on the page (account.js): only to the few sites the app links to. false = not opened here.
    @JavascriptInterface
    public boolean openPage(String url) {
        if (url == null
                || url.length() > 300
                || !url.matches(
                        "https://(lyricdock\\.losthusky\\.qzz\\.io|developer\\.spotify\\.com|github\\.com/DhakadG)(/.*)?"))
            return false;
        Intent v = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url));
        if (isOwner() || v.resolveActivity(getPackageManager()) == null) return false;
        runOnUiThread(new UiOp(this, UiOp.OPEN_URL, 0, url));
        return true;
    }

    void openBrowser(String url) {
        // Kiosk mode pins the dock (lock task), which would keep the browser from opening: unpin
        // while signing in.
        // onResume pins it again when the sign-in link brings the dock back.
        if (isOwner())
            try {
                stopLockTask();
            } catch (Exception ignored) {
            }
        try {
            startActivity(
                    new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url))
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception e) {
            if (web != null) web.evaluateJavascript("window.Account&&Account.noBrowser()", null);
        }
    }

    void makeWeb() {
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true); // settings persist in localStorage
        web.getSettings()
                .setMediaPlaybackRequiresUserGesture(
                        false); // muted music-video background autoplays
        web.getSettings().setSupportZoom(false); // a dock, not a page: no pinch / double-tap zoom
        web.getSettings().setBuiltInZoomControls(false);
        web.getSettings()
                .setTextZoom(100); // ignore the system font-size zoom (layout is sized in vmin)
        web.setWebViewClient(
                new PageClient()); // serves the music-video wrapper page; recovers a dead renderer
        web.setWebChromeClient(chrome = new ChromeClient(this)); // the microphone, for listen.js
        web.setBackgroundColor(0xFF000000);
        // page -> app: this class's @JavascriptInterface methods, for our own page only (DockGate)
        String key = java.util.UUID.randomUUID().toString();
        web.addJavascriptInterface(new DockGate(this, key), "DockGate");
        web.setOnApplyWindowInsetsListener(this);
        root.addView(web, 0);
        web.loadUrl("file:///android_asset/index.html#k=" + key);
        web.requestApplyInsets();
        priority();
    }

    // ---- Off screen the page goes. It is a whole browser, by far the biggest part of the app in memory, and a dozen clocks
    // in it woke the phone every second. What is left is small and does its work alone: the notification with the lyrics
    // (MediaNotif.phone), the car (CarService). onStart builds the page again.
    static final int LOOK_MS = 30000;
    private final UiOp spareOp = new UiOp(this, UiOp.SPARE, 0, null);
    private long hiddenAt;
    private volatile boolean busy = true; // the page does something nobody else can: features.js says so
    volatile boolean notif; // Settings -> Media notification, and how it shows the lyrics: as the page last said
    volatile int notifLine;
    volatile long notifDelay;

    @JavascriptInterface
    public void pageBusy(boolean on) {
        busy = on;
        runOnUiThread(new UiOp(this, UiOp.PRIORITY, 0, null));
    }

    // Short of memory, Android may take a hidden page that isn't needed before the music or the map. (Main thread.)
    void priority() {
        if (web != null)
            web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, !busy || CarService.token() != null);
    }

    // Every half minute while the page is hidden: can it go?
    void spare() {
        if (shown || web == null || isDestroyed()) return;
        android.app.ActivityManager am = (android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE);
        android.app.ActivityManager.MemoryInfo m = new android.app.ActivityManager.MemoryInfo();
        am.getMemoryInfo(m);
        boolean car = CarService.token() != null && getSharedPreferences("car", MODE_PRIVATE).getBoolean("light", true);
        long away = android.os.SystemClock.elapsedRealtime() - hiddenAt;
        boolean longer = away >= (car || am.isLowRamDevice() ? 60000 : 5 * 60000);
        if (login == null && !NativeEar.running() && (m.lowMemory || longer) && (car || !busy)) dropPage();
        else {
            root.removeCallbacks(spareOp);
            root.postDelayed(spareOp, LOOK_MS);
        }
    }

    void dropPage() {
        WebView w = web;
        if (w == null || shown) return;
        web = null;
        inbox.clear();
        root.removeView(w);
        try {
            w.destroy();
        } catch (Exception ignored) {
        }
        NowPlaying.stopped(this);
        MediaNotif.phone(this, true);
    }

    // The page was taken away while it was needed: back after a moment, but not over and over (that is what a phone short
    // of memory can't use).
    void rebuild() {
        if (web != null || isDestroyed() || shown || CarService.token() != null) return;
        makeWeb();
        root.postDelayed(spareOp, LOOK_MS);
    }

    // The page's renderer process died (out of memory, a GPU driver fault...). Left alone, Android
    // kills the whole app
    // with it - the "it just closed" crashes. Instead: note it, throw the dead WebView away and
    // start a fresh page;
    // the bridge reconnects and the song comes back within a few seconds.
    void rendererGone(WebView dead, boolean crashed) {
        if (dead != web) return;
        if (crashed || shown) CrashLog.note(this, "renderer " + (crashed ? "crashed" : "was killed for memory"));
        boolean needed = busy;
        if (!shown) {
            dropPage();
            long now = android.os.SystemClock.elapsedRealtime();
            if (needed && (rebuiltAt == 0 || now - rebuiltAt > 15 * 60000)) {
                rebuiltAt = now;
                root.postDelayed(new UiOp(this, UiOp.REBUILD, 0, null), 20000);
            }
            return;
        }
        root.removeView(dead);
        try {
            dead.destroy();
        } catch (Exception ignored) {
        }
        makeWeb();
    }

    // What went wrong last time (the page shows a notice and hands it to the desktop's
    // diagnostics), then forgotten.
    @JavascriptInterface
    public String lastCrash() {
        return CrashLog.take(this);
    }

    @JavascriptInterface
    public void send(String json) {
        if (server != null) server.broadcast(json);
    }

    // A development build (the adb link runs): the page tells Spotify, so only then does the bridge
    // dial it.
    @JavascriptInterface
    public boolean dev() {
        return dev;
    }

    // Device name for the desktop's phone list ("Galaxy M01"), else the model.
    @JavascriptInterface
    public String model() {
        String n = Settings.Global.getString(getContentResolver(), "device_name");
        return n != null && !n.isEmpty() ? n : Build.MODEL;
    }

    // Settings -> Screen: brightness (-1 = follow Android), volume keys -> Spotify, media
    // notification, wake.
    @JavascriptInterface
    public void brightness(float v) {
        runOnUiThread(new UiOp(this, UiOp.BRIGHTNESS, v, null));
    }

    @JavascriptInterface
    public void setVolKeys(boolean on) {
        volKeys = on;
    }

    // Flip clock haptics: a short tick (5..80 ms; a basic motor needs ~30 ms to be felt), light
    // amplitude where supported.
    @JavascriptInterface
    @SuppressWarnings("deprecation")
    public void vibrate(int ms) {
        android.os.Vibrator v = (android.os.Vibrator) getSystemService(VIBRATOR_SERVICE);
        if (v == null || !v.hasVibrator()) return;
        int t = Math.max(5, Math.min(80, ms));
        if (Build.VERSION.SDK_INT >= 26)
            v.vibrate(
                    android.os.VibrationEffect.createOneShot(
                            t,
                            v.hasAmplitudeControl()
                                    ? 90
                                    : android.os.VibrationEffect.DEFAULT_AMPLITUDE));
        else v.vibrate(t);
    }

    @JavascriptInterface
    public void wake() {
        runOnUiThread(new UiOp(this, UiOp.WAKE, 0, null));
    }

    // The media notification: {id, title, artist, album, art, playing, pos, dur, line: 0 off / 1 big text / 2 under the
    // song, delay}; no title = take it away. Sent when any of it changes, not for every lyric line (MediaNotif).
    @JavascriptInterface
    public void mediaSong(String json) {
        CarSong s = new CarSong();
        int line = 0;
        long delay = 0;
        try {
            JSONObject o = new JSONObject(json);
            s.id = o.optString("id");
            s.title = o.optString("title");
            s.artist = o.optString("artist");
            s.album = o.optString("album");
            s.artUrl = o.optString("art");
            s.playing = o.optBoolean("playing");
            s.pos = o.optLong("pos");
            s.dur = o.optLong("dur");
            s.at = android.os.SystemClock.elapsedRealtime();
            line = o.optInt("line");
            delay = o.optLong("delay");
            notif = o.optBoolean("on", true);
            notifLine = line;
            notifDelay = delay;
        } catch (Exception e) {
            return;
        }
        if (Build.VERSION.SDK_INT >= 33
                && !s.title.isEmpty()
                && checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                        != PackageManager.PERMISSION_GRANTED
                && !askedNotif) {
            askedNotif = true;
            requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 1);
        }
        MediaNotif.set(this, s, line, delay);
    }

    // The lyrics on screen ([{t, e, s, w}]) for the media notification and the car.
    @JavascriptInterface
    public void songLyrics(String id, String title, String artist, String json) {
        if (id != null && title != null && artist != null && json != null) CarLyrics.fromPage(id, title, artist, json);
    }

    // Settings -> Romanization, kept for the car: there the page is usually not running.
    @JavascriptInterface
    public void carRoman(String mode) {
        if (mode == null || !mode.matches("[a-z]{1,10}")) return;
        getSharedPreferences("car", MODE_PRIVATE).edit().putString("roman", mode).apply();
        CarService.poke(false);
    }

    // What the lyrics sources need, kept for when this page is closed (CarSources).
    @JavascriptInterface
    public void carSources(String json) {
        if (json != null && json.length() < 20000) CarSources.keep(this, json);
    }

    // The Spotify sign-in, shared with the car (SpotifyApi): the page's to it, and one refreshed there back.
    @JavascriptInterface
    public void spotifyKeep(String json) {
        if (json != null) SpotifyApi.keep(this, json);
    }

    @JavascriptInterface
    public String spotifyTake() {
        return SpotifyApi.take(this);
    }

    @JavascriptInterface
    public String phoneQueue() {
        return PlayerWatch.queueJson();
    }

    void mediaSeek(long ms) {
        if (web == null) PlayerWatch.cmd("seek", ms);
        else runOnUiThread(new UiOp(this, UiOp.JS, 0, "window.mediaCmd&&mediaCmd('seek'," + Math.max(0, ms) + ")"));
    }

    private boolean askedNotif;

    // Notification / lock-screen / headset buttons -> the page. Only the known commands pass.
    void mediaCmd(String cmd) {
        if (cmd == null || !cmd.matches("toggle|play|pause|next|prev")) return;
        // (the page is gone: the player on this phone does it)
        if (web == null) PlayerWatch.cmd(cmd, 0);
        else runOnUiThread(new UiOp(this, UiOp.JS, 0, "window.mediaCmd&&mediaCmd('" + cmd + "')"));
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        if (volKeys && web != null && (k == KeyEvent.KEYCODE_VOLUME_UP || k == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (e.getAction() == KeyEvent.ACTION_DOWN)
                web.evaluateJavascript(
                        "window.volKey&&volKey(" + (k == KeyEvent.KEYCODE_VOLUME_UP ? 1 : -1) + ")",
                        null);
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    @JavascriptInterface
    public void setChannel(String ch) {
        Updater.beta = "beta".equals(ch);
    }

    // Optional Spicy Lyrics API request with the user's own key (see LyricsFetch). Inputs are
    // checked here, at the
    // boundary: a Spotify track id is 22 base62 chars, a publishable key is sl_pk_ + [A-Za-z0-9_-].
    @JavascriptInterface
    public void fetchLyrics(String id, String key) {
        if (id == null
                || key == null
                || !id.matches("[A-Za-z0-9]{22}")
                || !key.matches("sl_pk_[A-Za-z0-9_-]{8,200}")) return;
        new Thread(new LyricsFetch(this, id, key)).start();
    }

    // Spotify login overlay (LoginClient). Only Spotify's own authorize page may be opened.
    @JavascriptInterface
    public void login(String url) {
        if (url == null || !url.startsWith("https://accounts.spotify.com/authorize?")) return;
        runOnUiThread(new LoginClient(this, url));
    }

    // App updates from GitHub Releases (Updater): install=false only checks.
    @JavascriptInterface
    public void checkUpdate(boolean install) {
        new Thread(new Updater(this, install)).start();
    }

    // Home-screen widgets: the page sends the now-playing state only while one is placed
    // (NowPlaying draws it).
    @JavascriptInterface
    public boolean hasWidgets() {
        return NowPlaying.placed(this);
    }

    @JavascriptInterface
    public void nowPlaying(String json) {
        NowPlaying.push(this, json);
    }

    // Settings -> Screen -> "Show over the lock screen while playing": the dock instead of the lock
    // screen.
    @JavascriptInterface
    public void showOverLock(boolean on) {
        runOnUiThread(new UiOp(this, UiOp.OVER_LOCK, on ? 1 : 0, null));
    }

    // Settings -> Storage: the WebView's HTTP cache (still covers, artist images, fonts) lives in
    // the app's cache dir.
    @JavascriptInterface
    public long webCacheBytes() {
        return dirBytes(getCacheDir());
    }

    @JavascriptInterface
    public void clearWebCache() {
        runOnUiThread(new UiOp(this, UiOp.CLEAR_CACHE, 0, null));
    }

    static long dirBytes(java.io.File f) {
        if (f == null) return 0;
        if (f.isFile()) return f.length();
        long n = 0;
        java.io.File[] kids = f.listFiles();
        if (kids != null) for (java.io.File k : kids) n += dirBytes(k);
        return n;
    }

    @JavascriptInterface
    public String version() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "";
        }
    }

    // The quick bar's full-screen button: system bars hidden (the default, immersive) or shown.
    // Kept across restarts.
    volatile boolean immersive = true;

    @JavascriptInterface
    public void setFullscreen(boolean on) {
        immersive = on;
        getSharedPreferences("dock", MODE_PRIVATE).edit().putBoolean("immersive", on).apply();
        runOnUiThread(new UiOp(this, UiOp.BARS, 0, null));
    }

    @JavascriptInterface
    public boolean isFullscreen() {
        return immersive;
    }

    // Settings -> "Orientation": auto (all four), landscape (both), portrait (both), or one fixed
    // way (the quick bar's
    // rotate button; screen.orientation type names, same as the web shim locks).
    @JavascriptInterface
    public void setOrientation(String mode) {
        int o =
                "landscape".equals(mode)
                        ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                        : "portrait".equals(mode)
                                ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                                : "landscape-primary".equals(mode)
                                        ? ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
                                        : "portrait-primary".equals(mode)
                                                ? ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                                                : "landscape-secondary".equals(mode)
                                                        ? ActivityInfo
                                                                .SCREEN_ORIENTATION_REVERSE_LANDSCAPE
                                                        : "portrait-secondary".equals(mode)
                                                                ? ActivityInfo
                                                                        .SCREEN_ORIENTATION_REVERSE_PORTRAIT
                                                                : ActivityInfo
                                                                        .SCREEN_ORIENTATION_FULL_SENSOR;
        if (getRequestedOrientation() != o) setRequestedOrientation(o);
    }

    // Camera-cutout safe insets + rounded-corner radii in CSS px, refreshed on every insets change
    // (rotation).
    volatile String insetsJson = "{}";

    @JavascriptInterface
    public String insets() {
        return insetsJson;
    }

    @Override
    public WindowInsets onApplyWindowInsets(View v, WindowInsets in) {
        float d = getResources().getDisplayMetrics().density;
        int l = 0, t = 0, r = 0, b = 0;
        DisplayCutout cut = Build.VERSION.SDK_INT >= 28 ? in.getDisplayCutout() : null;
        if (cut != null) {
            l = cut.getSafeInsetLeft();
            t = cut.getSafeInsetTop();
            r = cut.getSafeInsetRight();
            b = cut.getSafeInsetBottom();
        }
        int[] rc = new int[4];
        if (Build.VERSION.SDK_INT >= 31) {
            int[] pos = {
                RoundedCorner.POSITION_TOP_LEFT,
                RoundedCorner.POSITION_TOP_RIGHT,
                RoundedCorner.POSITION_BOTTOM_LEFT,
                RoundedCorner.POSITION_BOTTOM_RIGHT
            };
            for (int i = 0; i < 4; i++) {
                RoundedCorner c = in.getRoundedCorner(pos[i]);
                rc[i] = c == null ? 0 : c.getRadius();
            }
        }
        insetsJson =
                String.format(
                        java.util.Locale.US,
                        "{\"l\":%.1f,\"t\":%.1f,\"r\":%.1f,\"b\":%.1f,\"rtl\":%.1f,\"rtr\":%.1f,\"rbl\":%.1f,\"rbr\":%.1f}",
                        l / d,
                        t / d,
                        r / d,
                        b / d,
                        rc[0] / d,
                        rc[1] / d,
                        rc[2] / d,
                        rc[3] / d);
        if (web != null) web.evaluateJavascript("window.setInsets&&setInsets(" + insetsJson + ")", null);
        return in;
    }

    // Phone's LAN IPv4, so the bridge can learn it (and the waiting screen can show it). "" if
    // none.
    @JavascriptInterface
    public String ip() {
        try {
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!n.isUp() || n.isLoopback()) continue;
                for (InetAddress a : Collections.list(n.getInetAddresses()))
                    if (a instanceof Inet4Address && a.isSiteLocalAddress())
                        return a.getHostAddress();
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    // Settings -> Updates -> Reopen by itself: may the dock start itself after an update / crash
    // (Reopen.java)?
    @JavascriptInterface
    public boolean canReopen() {
        return Reopen.canSelfStart(this);
    }

    @JavascriptInterface
    public void askReopen() {
        try {
            startActivity(
                    new Intent(
                            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            android.net.Uri.parse("package:" + getPackageName())));
        } catch (Exception e) {
            try {
                startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION));
            } catch (Exception ignored) {
            }
        }
    }

    // Back closes what is open on the page (features.js dockBack); with nothing open the dock goes to the background. It
    // used to end the app, also from inside Settings.
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (login != null) login.back();
        else if (web != null) web.evaluateJavascript("!!(window.dockBack&&dockBack())", this);
    }

    @Override
    public void onReceiveValue(String closed) {
        if (!"true".equals(closed) && !isOwner()) moveTaskToBack(true);
    }

    boolean overLock; // "Show over the lock screen while playing" (UiOp)

    @Override
    protected void onStart() {
        super.onStart();
        shown = true;
        if (web == null) makeWeb();
        PlayerWatch.look(); // where the song is now, not four seconds ago
        try {
            if (wifiLock != null) wifiLock.acquire();
        } catch (Exception ignored) {
        }
    }

    // Off screen: the Wi-Fi may nap again (it cost battery all day with the app merely open), and a song that woke the
    // screen (UiOp.WAKE) no longer puts the dock in front of the lock.
    @Override
    protected void onStop() {
        super.onStop();
        shown = false;
        hiddenAt = android.os.SystemClock.elapsedRealtime();
        root.removeCallbacks(spareOp);
        root.postDelayed(spareOp, LOOK_MS);
        try {
            if (wifiLock != null) wifiLock.release();
        } catch (Exception ignored) {
        }
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(overLock);
            setTurnScreenOn(false);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        Reopen.clear(this); // back on screen: the "tap to reopen" notification has done its job
        if (web != null)
            web.evaluateJavascript(
                    "document.body.classList.contains('settings-open')&&window.Settings&&Settings.render()",
                    null); // e.g. back from granting "Reopen by itself"
        applyBars();
        if (isOwner()) startLockTask();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        if (hasFocus) applyBars();
    }

    @Override
    protected void onDestroy() {
        try {
            if (server != null) server.stop(500);
        } catch (Exception ignored) {
        }
        if (current == this) {
            current = null;
            MediaNotif.set(this, new CarSong(), 0, 0); // its buttons would do nothing from now on
            NowPlaying.stopped(this);
        }
        shown = false;
        // The page would go on running without a screen, next to the new one's: both renewing the same Spotify sign-in.
        try {
            root.removeView(web);
            web.destroy();
        } catch (Exception ignored) {
        }
        try {
            if (wifiLock != null) wifiLock.release();
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }

    boolean isOwner() {
        return ((DevicePolicyManager) getSystemService(DEVICE_POLICY_SERVICE))
                .isDeviceOwnerApp(getPackageName());
    }

    // Only does anything once we're device owner (adb shell dpm set-device-owner ...)
    void kiosk() {
        if (!isOwner()) return;
        DevicePolicyManager dpm = (DevicePolicyManager) getSystemService(DEVICE_POLICY_SERVICE);
        ComponentName admin = new ComponentName(this, AdminReceiver.class);
        dpm.setLockTaskPackages(admin, new String[] {getPackageName()});
        dpm.setKeyguardDisabled(admin, true);
        dpm.setStatusBarDisabled(admin, true);
        dpm.setGlobalSetting(admin, Settings.Global.STAY_ON_WHILE_PLUGGED_IN, "7");
        // Be the home screen only in kiosk mode (a normally installed app shouldn't hijack the Home
        // button).
        getPackageManager()
                .setComponentEnabledSetting(
                        new ComponentName(this, getPackageName() + ".Home"),
                        PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                        PackageManager.DONT_KILL_APP);
        IntentFilter home = new IntentFilter(Intent.ACTION_MAIN);
        home.addCategory(Intent.CATEGORY_HOME);
        home.addCategory(Intent.CATEGORY_DEFAULT);
        dpm.addPersistentPreferredActivity(
                admin, home, new ComponentName(this, getPackageName() + ".Home"));
    }

    @JavascriptInterface
    public boolean kioskOn() {
        return isOwner();
    }

    // Settings -> Screen -> Keep the screen on: FLAG_KEEP_SCREEN_ON, and in kiosk mode also the
    // "stay on while
    // plugged in" global setting (otherwise that would keep it on regardless).
    @JavascriptInterface
    public void keepAwake(boolean on) {
        runOnUiThread(new UiOp(this, UiOp.AWAKE, on ? 1 : 0, null));
    }

    void applyAwake(boolean on) {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (isOwner())
            try {
                ((DevicePolicyManager) getSystemService(DEVICE_POLICY_SERVICE))
                        .setGlobalSetting(
                                new ComponentName(this, AdminReceiver.class),
                                Settings.Global.STAY_ON_WHILE_PLUGGED_IN,
                                on ? "7" : "0");
            } catch (Exception ignored) {
            }
    }

    // "level,charging" for Settings -> Screen -> Battery indicator.
    @JavascriptInterface
    public String battery() {
        Intent b = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (b == null) return "";
        int level = b.getIntExtra("level", -1),
                scale = b.getIntExtra("scale", 100),
                status = b.getIntExtra("status", -1);
        boolean charging =
                status == android.os.BatteryManager.BATTERY_STATUS_CHARGING
                        || status == android.os.BatteryManager.BATTERY_STATUS_FULL;
        return (level * 100 / Math.max(1, scale)) + "," + (charging ? 1 : 0);
    }

    // Settings -> Leave kiosk mode: undo everything kiosk() did and give up device owner, from the
    // phone itself
    // (no adb needed). Reinstall / setup-phone.ps1 turns it back on.
    @JavascriptInterface
    @SuppressWarnings("deprecation")
    public void leaveKiosk() {
        runOnUiThread(new UiOp(this, UiOp.KIOSK_EXIT, 0, null));
    }

    @SuppressWarnings(
            "deprecation") // clearDeviceOwnerApp has no replacement: an owner app can still drop
    // itself
    void exitKiosk() {
        if (!isOwner()) return;
        DevicePolicyManager dpm = (DevicePolicyManager) getSystemService(DEVICE_POLICY_SERVICE);
        ComponentName admin = new ComponentName(this, AdminReceiver.class);
        try {
            stopLockTask();
        } catch (Exception ignored) {
        }
        dpm.clearPackagePersistentPreferredActivities(admin, getPackageName());
        dpm.setKeyguardDisabled(admin, false);
        dpm.setStatusBarDisabled(admin, false);
        dpm.setLockTaskPackages(admin, new String[0]);
        getPackageManager()
                .setComponentEnabledSetting(
                        new ComponentName(this, getPackageName() + ".Home"),
                        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                        PackageManager.DONT_KILL_APP);
        dpm.clearDeviceOwnerApp(getPackageName());
    }

    void applyBars() {
        if (immersive) hideBars();
        else showBars();
    }

    @SuppressWarnings("deprecation")
    void showBars() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @SuppressWarnings("deprecation")
    void hideBars() {
        getWindow()
                .getDecorView()
                .setSystemUiVisibility(
                        View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                                | View.SYSTEM_UI_FLAG_FULLSCREEN
                                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
}
