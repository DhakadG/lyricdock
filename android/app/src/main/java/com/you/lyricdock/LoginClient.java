package com.you.lyricdock;

import android.graphics.Color;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

// Spotify login (Authorization Code + PKCE) shown in a second WebView over the dock. Spotify
// redirects to
// http://127.0.0.1:8976/callback?code=...; that navigation is intercepted here (something listens on
// the port only while Google's sign-in runs in the browser: LoginPort)
// and handed to the page as {"type":"auth","url":...}. Close button = cancelled ({"url":""}).
// Also the Runnable that opens/closes the overlay on the UI thread. Top-level: the Gradle-free
// build can't
// dex inner/anonymous classes.
class LoginClient extends WebViewClient implements Runnable, View.OnClickListener {
    static final String REDIRECT = "http://127.0.0.1:8976/callback";

    private final MainActivity app;
    private final String url;
    private FrameLayout overlay;
    private WebView page;
    private volatile boolean done;
    private LoginPort port; // the browser's way back, once Google's sign-in had to go there

    LoginClient(MainActivity app, String url) {
        this.app = app;
        this.url = url;
    }

    @Override
    public void run() {
        if (overlay != null) {
            ((ViewGroup) overlay.getParent()).removeView(overlay);
            overlay = null;
            page.destroy();
            page = null;
            if (app.login == this) app.login = null;
            return;
        }
        if (done) return;
        overlay = new FrameLayout(app);
        overlay.setBackgroundColor(Color.BLACK);
        WebView w = page = new WebView(app);
        app.login = this;
        w.getSettings().setJavaScriptEnabled(true);
        w.getSettings().setDomStorageEnabled(true);
        w.setWebViewClient(this);
        overlay.addView(w, new FrameLayout.LayoutParams(-1, -1));
        Button close = new Button(app);
        close.setText("✕");
        close.setContentDescription("Close the Spotify sign-in");
        close.setOnClickListener(this);
        overlay.addView(close, new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.END));
        app.root.addView(overlay, new FrameLayout.LayoutParams(-1, -1));
        w.loadUrl(url);
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        String u = r.getUrl().toString();
        // Google signs nobody in inside an app's window. The same sign-in starts again in the phone's browser.
        if ("accounts.google.com".equals(r.getUrl().getHost()) && port == null) {
            new Thread(port = new LoginPort(this)).start();
            Toast.makeText(app, "Google signs in through your browser. Come back here when it is done.", Toast.LENGTH_LONG)
                    .show();
            app.openBrowser(url);
            return true;
        }
        if (!u.startsWith(REDIRECT)) return "accounts.google.com".equals(r.getUrl().getHost());
        finish(u);
        return true;
    }

    @Override
    public void onClick(View v) {
        finish("");
    }

    // Android's back button: a page back inside the sign-in, then out of it.
    void back() {
        if (page != null && page.canGoBack()) page.goBack();
        else finish("");
    }

    synchronized void finish(String result) {
        if (done) return;
        done = true;
        if (port != null) port.close();
        try {
            app.deliver(new JSONObject().put("type", "auth").put("url", result).toString());
        } catch (Exception ignored) {
        }
        app.runOnUiThread(this); // removes the overlay
    }
}
