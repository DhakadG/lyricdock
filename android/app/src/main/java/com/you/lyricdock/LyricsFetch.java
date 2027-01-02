package com.you.lyricdock;

import org.json.JSONObject;

// One Spicy Lyrics API request (GET /v1/lyrics/{id}) on a background thread. Native, so no Origin
// header is sent:
// the user's publishable key needs "No origin header" allowed. The answer goes back to the page as
// {"type":"api","id","status","text"}. Top-level class: the Gradle-free build can't dex
// inner/anonymous ones.
class LyricsFetch implements Runnable {
    private final MainActivity app;
    private final String id, key;

    LyricsFetch(MainActivity app, String id, String key) {
        this.app = app;
        this.id = id;
        this.key = key;
    }

    @Override
    public void run() {
        int status = 0, retry = 0;
        String text = "";
        try {
            Http r = Http.send("GET", "https://api.spicylyrics.org/v1/lyrics/" + id, key, null, null);
            status = r.status;
            text = r.text;
            retry = r.retryAfter;
        } catch (Exception ignored) {
        }
        try {
            app.deliver(
                    new JSONObject()
                            .put("type", "api")
                            .put("id", id)
                            .put("status", status)
                            .put("text", text)
                            .put("retry", retry)
                            .toString());
        } catch (Exception ignored) {
        }
    }
}
