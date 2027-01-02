package com.you.lyricdock;

import android.util.Log;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.Map;

// The page's only way into the app. Android shows a JavaScript interface to every frame of a page, the music video's player
// too, so every call names a key that only LyricDock's own page knows: it gets it in its address (MainActivity.makeWeb,
// assets/dock.js), which a frame from another site can't read. What can be called: MainActivity's @JavascriptInterface methods.
class DockGate {
    private final MainActivity app;
    private final String key;
    private final Map<String, Method> open = new HashMap<String, Method>();

    DockGate(MainActivity app, String key) {
        this.app = app;
        this.key = key;
        for (Method m : MainActivity.class.getMethods())
            if (m.isAnnotationPresent(JavascriptInterface.class)) open.put(m.getName(), m);
    }

    // args: a JSON list. The answer: a JSON list with the one result, {"error":...}, or null for a stranger.
    // No name: the list of what there is.
    @JavascriptInterface
    public String call(String k, String name, String args) throws Exception {
        if (k == null || !key.equals(k)) return null;
        if (name == null || name.isEmpty()) return new JSONArray(open.keySet()).toString();
        Method m = open.get(name);
        if (m == null) return null;
        JSONArray a = new JSONArray(args);
        Class<?>[] t = m.getParameterTypes();
        Object[] v = new Object[t.length];
        for (int i = 0; i < t.length; i++) v[i] = arg(a, i, t[i]);
        try {
            return new JSONArray().put(JSONObject.wrap(m.invoke(app, v))).toString();
        } catch (InvocationTargetException e) {
            Log.w("LyricDock", name, e.getCause());
            return new JSONObject().put("error", String.valueOf(e.getCause())).toString();
        }
    }

    private static Object arg(JSONArray a, int i, Class<?> t) {
        if (t == boolean.class) return a.optBoolean(i);
        if (t == int.class) return (int) a.optDouble(i, 0);
        if (t == long.class) return (long) a.optDouble(i, 0);
        if (t == float.class) return (float) a.optDouble(i, 0);
        if (t == double.class) return a.optDouble(i, 0);
        return a.isNull(i) ? null : a.optString(i);
    }
}
