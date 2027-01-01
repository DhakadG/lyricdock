package com.you.lyricdock;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;

// Spotify sign-in in the phone's own browser: Google lets nobody sign in inside an app's window, so "Continue with Google"
// goes on there (LoginClient). Spotify then sends the browser to http://127.0.0.1:8976/callback?code=..., which this
// answers: on this phone only, for at most ten minutes, and the code is worth nothing without the page's own secret (PKCE).
class LoginPort implements Runnable {
    private final LoginClient login;
    private volatile ServerSocket server;
    private volatile boolean closed;

    LoginPort(LoginClient login) {
        this.login = login;
    }

    void close() {
        closed = true;
        try {
            if (server != null) server.close();
        } catch (Exception ignored) {
        }
    }

    @Override
    public void run() {
        long until = System.currentTimeMillis() + 600000;
        try {
            server = new ServerSocket(8976, 4, InetAddress.getByName("127.0.0.1"));
            while (!closed) {
                server.setSoTimeout((int) Math.max(1, until - System.currentTimeMillis()));
                Socket s = server.accept();
                try {
                    if (answer(s)) return;
                } catch (Exception ignored) { // that visitor hung up: wait for the next
                } finally {
                    s.close();
                }
            }
        } catch (Exception ignored) { // closed, or nobody came
        } finally {
            close();
        }
    }

    private boolean answer(Socket s) throws Exception {
        s.setSoTimeout(5000);
        BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), "US-ASCII"));
        String line = in.readLine();
        String[] p = line == null ? new String[0] : line.split(" ");
        boolean ours = p.length > 1 && p[0].equals("GET") && p[1].startsWith("/callback?") && p[1].length() < 4000;
        byte[] body =
                (ours
                                ? "<!doctype html><meta name=viewport content='width=device-width'><title>LyricDock</title><body"
                                        + " style='font:18px system-ui;background:#0b0b0e;color:#eee;display:grid;place-items:center;min-height:90vh;text-align:center'><p>Done."
                                        + " Go back to LyricDock.</p>"
                                : "")
                        .getBytes("UTF-8");
        s.getOutputStream()
                .write(
                        ("HTTP/1.1 "
                                        + (ours ? "200 OK" : "404 Not Found")
                                        + "\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Length: "
                                        + body.length
                                        + "\r\nConnection: close\r\n\r\n")
                                .getBytes("US-ASCII"));
        s.getOutputStream().write(body);
        s.getOutputStream().flush();
        if (ours) login.finish(LoginClient.REDIRECT + p[1].substring("/callback".length()));
        return ours;
    }
}
