package com.you.lyricdock;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

// One small HTTPS request. Never on the main thread.
final class Http {
    int status;
    String text = "";
    int retryAfter;

    static byte[] bytes(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
        in.close();
        return out.toByteArray();
    }

    // Throws when there is no connection; any answer, a refusal too, comes back with its status.
    static Http send(String method, String url, String bearer, String type, String body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(6000);
            c.setReadTimeout(8000);
            c.setRequestMethod(method);
            c.setRequestProperty("Accept", "application/json");
            if (bearer != null) c.setRequestProperty("Authorization", "Bearer " + bearer);
            if (!"GET".equals(method) && !"DELETE".equals(method)) {
                byte[] b = body == null ? new byte[0] : body.getBytes("UTF-8");
                if (type != null) c.setRequestProperty("Content-Type", type);
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(b.length);
                c.getOutputStream().write(b);
            }
            Http r = new Http();
            r.status = c.getResponseCode();
            r.retryAfter = c.getHeaderFieldInt("Retry-After", 0);
            InputStream in = r.status < 400 ? c.getInputStream() : c.getErrorStream();
            if (in != null) r.text = new String(bytes(in), "UTF-8");
            return r;
        } finally {
            c.disconnect();
        }
    }

    // The body, or null for "not found" and other refusals.
    static String get(String url) throws Exception {
        Http r = send("GET", url, null, null, null);
        if (r.status >= 500 || r.status == 429) throw new java.io.IOException("HTTP " + r.status);
        return r.status == 200 ? r.text : null;
    }
}
