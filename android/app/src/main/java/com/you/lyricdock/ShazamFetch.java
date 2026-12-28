package com.you.lyricdock;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.UUID;

// One question to Shazam for Listen (listen.js), on a background thread: the fingerprint goes to the endpoint Shazam's own
// apps use (unofficial, no key: it can change or refuse without notice), the answer back to the page as
// {"type":"shazam","id","status","wait","text"}. Asked from the phone, as Shazam's app does: from LyricDock's server the
// question shares an address with other Cloudflare users and can be refused because of them. A page can't ask itself (CORS).
class ShazamFetch implements Runnable {
    private final MainActivity app;
    private final int id, ms;
    private final String uri;

    ShazamFetch(MainActivity app, int id, String uri, int ms) {
        this.app = app;
        this.id = id;
        this.uri = uri;
        this.ms = ms;
    }

    @Override
    public void run() {
        int status = 0;
        String text = "", wait = "";
        HttpURLConnection c = null;
        try {
            long now = System.currentTimeMillis();
            byte[] body =
                    new JSONObject()
                            .put(
                                    "geolocation",
                                    new JSONObject().put("altitude", 300).put("latitude", 45).put("longitude", 2))
                            .put(
                                    "signature",
                                    new JSONObject().put("samplems", ms).put("timestamp", now).put("uri", uri))
                            .put("timestamp", now)
                            .put("timezone", "Europe/Paris")
                            .toString()
                            .getBytes("UTF-8");
            c =
                    (HttpURLConnection)
                            new URL(
                                            "https://amp.shazam.com/discovery/v5/en/US/android/-/tag/"
                                                    + UUID.randomUUID().toString().toUpperCase(java.util.Locale.ROOT)
                                                    + "/"
                                                    + UUID.randomUUID()
                                                    + "?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&video=v3")
                                    .openConnection();
            c.setConnectTimeout(5000);
            c.setReadTimeout(8000);
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(body.length);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Content-Language", "en_US");
            try (OutputStream out = c.getOutputStream()) {
                out.write(body);
            }
            int code = c.getResponseCode();
            String after = c.getHeaderField("Retry-After");
            if (after != null && after.matches("\\d{1,9}")) wait = after;
            else { // or a date
                long at = c.getHeaderFieldDate("Retry-After", 0);
                if (at > now) wait = String.valueOf((at - now) / 1000 + 1);
            }
            if (code == 200)
                try (InputStream in = c.getInputStream()) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buf = new byte[16384];
                    for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                    text = out.toString("UTF-8");
                }
            status = code; // only now: an answer cut off half-way is no answer
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.disconnect();
        }
        try {
            app.deliver(
                    new JSONObject()
                            .put("type", "shazam")
                            .put("id", id)
                            .put("status", status)
                            .put("wait", wait)
                            .put("text", text)
                            .toString());
        } catch (Exception ignored) {
        }
    }
}
