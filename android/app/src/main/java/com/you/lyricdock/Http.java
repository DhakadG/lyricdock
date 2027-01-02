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

    // A picture at about px wide: read at a fraction of its size, so a 3000 px cover never sits in memory whole.
    static android.graphics.Bitmap picture(String url, int px) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(6000);
        c.setReadTimeout(10000);
        byte[] b = bytes(c.getInputStream());
        android.graphics.BitmapFactory.Options o = new android.graphics.BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        android.graphics.BitmapFactory.decodeByteArray(b, 0, b.length, o);
        o.inJustDecodeBounds = false;
        for (o.inSampleSize = 1; o.outWidth / (o.inSampleSize * 2) >= px; ) o.inSampleSize *= 2;
        return android.graphics.BitmapFactory.decodeByteArray(b, 0, b.length, o);
    }

    // At most max px on a side: a cover goes along with every change of a player's text.
    static android.graphics.Bitmap small(android.graphics.Bitmap b, int max) {
        int w = b.getWidth(), h = b.getHeight();
        if (Math.max(w, h) <= max) return b;
        float k = (float) max / Math.max(w, h);
        try {
            return android.graphics.Bitmap.createScaledBitmap(
                    b, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), true);
        } catch (Exception | OutOfMemoryError gone) { // the player took its picture back
            return b;
        }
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
