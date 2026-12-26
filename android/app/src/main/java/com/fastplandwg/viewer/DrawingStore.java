// SPDX-License-Identifier: GPL-3.0-or-later
package com.fastplandwg.viewer;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ProviderInfo;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigInteger;
import java.security.SecureRandom;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Opened drawings and the Recent Files list. A private copy is made while the page reads a drawing,
 * so recent files still open after WhatsApp or a file manager has taken its permission back.
 */
final class DrawingStore {
    static final String DIR = "recents";
    static final long MAX_FILE = 256L << 20;
    private static final long MAX_COPIES = 384L << 20;
    private static final int MAX_RECENTS = 20;
    private static final int MAX_OPEN = 4;
    private static final long FRESH_MS = 10 * 60 * 1000;
    // Same names as in version 1, so an update keeps the user's list.
    private static final String PREFS = "fastplandwg_recents";
    private static final String KEY = "recents_json";

    static final class TooLargeException extends IOException {
        TooLargeException() {
            super("Drawing too large");
        }
    }

    interface OpenListener {
        void onOpen(String token, String name);

        void onFailed();
    }

    static final class Drawing {
        final String token;
        final Uri uri;
        final String name;
        final String copy;   // file name inside DIR
        final long size;

        Drawing(String token, Uri uri, String name, String copy, long size) {
            this.token = token;
            this.uri = uri;
            this.name = name;
            this.copy = copy;
            this.size = size;
        }
    }

    private static DrawingStore instance;

    static synchronized DrawingStore get(Context ctx) {
        if (instance == null) instance = new DrawingStore(ctx.getApplicationContext());
        return instance;
    }

    private final Context ctx;
    private final ContentResolver resolver;
    private final SecureRandom random = new SecureRandom();
    // A cloud provider may take seconds to answer; that must hold up neither the UI nor the next file.
    private final ExecutorService io = Executors.newFixedThreadPool(3);
    private final AtomicInteger newest = new AtomicInteger();
    private final Map<String, Drawing> open = new LinkedHashMap<>();

    private DrawingStore(Context ctx) {
        this.ctx = ctx;
        this.resolver = ctx.getContentResolver();
    }

    // ---- which addresses are accepted ----

    /** The file of an "Open with" or "Share" intent, or null. */
    @SuppressWarnings("deprecation")
    static Uri uriFrom(Intent intent) {
        if (intent == null) return null;
        try {
            if (Intent.ACTION_VIEW.equals(intent.getAction())) return intent.getData();
            if (Intent.ACTION_SEND.equals(intent.getAction())) return intent.getParcelableExtra(Intent.EXTRA_STREAM);
        } catch (RuntimeException ex) {
            return null;   // extras made to break the receiver
        }
        return null;
    }

    /**
     * Only content:// of other apps. A file:// address, or one of this app's own providers, would let
     * another app use our rights to read our private files.
     */
    boolean isAllowedFromOutside(Uri uri) {
        if (!ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()) || uri.getAuthority() == null) return false;
        String authority = uri.getAuthority();
        authority = authority.substring(authority.lastIndexOf('@') + 1);   // "0@authority" names a user, too
        if (authority.startsWith(ctx.getPackageName())) return false;
        ProviderInfo provider = ctx.getPackageManager().resolveContentProvider(authority, 0);
        return provider == null || !ctx.getPackageName().equals(provider.packageName);
    }

    // ---- opening ----

    void open(Uri uri, int flags, OpenListener listener) {
        int request = newest.incrementAndGet();
        io.execute(() -> {
            if ((flags & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) {
                try {
                    resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (RuntimeException ignored) {
                    // fine: the private copy covers later openings
                }
            }
            String name = null;
            long size = -1;
            try (Cursor c = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    int s = c.getColumnIndex(OpenableColumns.SIZE);
                    if (n >= 0) name = c.getString(n);
                    if (s >= 0 && !c.isNull(s)) size = c.getLong(s);
                }
            } catch (RuntimeException ignored) {
                // some providers do not support queries
            }
            if (name == null || name.trim().isEmpty()) name = uri.getLastPathSegment();
            Drawing d = register(uri, cleanName(name), null, size);
            if (request == newest.get()) listener.onOpen(d.token, d.name);
        });
    }

    void openRecent(String id, OpenListener listener) {
        int request = newest.incrementAndGet();
        io.execute(() -> {
            JSONObject item = null;
            JSONArray list = load();
            for (int i = 0; i < list.length() && item == null; i++) {
                JSONObject it = list.optJSONObject(i);
                if (it != null && id.equals(idOf(it))) item = it;
            }
            if (request != newest.get()) return;
            if (item == null) {
                listener.onFailed();
                return;
            }
            String copy = item.optString("localFile", "");
            Drawing d = register(Uri.parse(item.optString("uri")), cleanName(item.optString("name")), copy.isEmpty() ? null : copy, item.optLong("size", -1));
            listener.onOpen(d.token, d.name);
        });
    }

    private Drawing register(Uri uri, String name, String copy, long size) {
        String token = new BigInteger(160, random).toString(36) + "00000000";
        String file = copy != null && isPlainFileName(copy) ? copy : copyNameFor(uri, name);
        Drawing d = new Drawing(token, uri, name, file, size);
        synchronized (open) {
            open.put(token, d);
            Iterator<String> oldest = open.keySet().iterator();
            while (open.size() > MAX_OPEN) {
                oldest.next();
                oldest.remove();
            }
        }
        return d;
    }

    Drawing find(String token) {
        synchronized (open) {
            return open.get(token);
        }
    }

    /** The drawing's bytes: from where it came, else from the private copy. */
    InputStream stream(String token) throws IOException {
        Drawing d = find(token);
        if (d == null) throw new FileNotFoundException("Unknown drawing");
        if (d.size > MAX_FILE) throw new TooLargeException();
        File copy = copyFile(d);
        if (isAllowedFromOutside(d.uri)) {
            try {
                InputStream source = resolver.openInputStream(d.uri);
                if (source != null) return new CopyingInputStream(source, copy, MAX_FILE);
            } catch (IOException | RuntimeException ignored) {
                // moved, deleted or no longer permitted
            }
        }
        if (!copy.isFile()) throw new FileNotFoundException("Drawing is gone");
        copy.setLastModified(System.currentTimeMillis());
        return new FileInputStream(copy);
    }

    /** Shares our own copy when there is one: the original may not be ours to pass on. */
    Uri shareUri(Drawing d) {
        return copyFile(d).isFile() ? RecentFileProvider.uriFor(ctx, d.copy) : d.uri;
    }

    // ---- names ----

    private File copyFile(Drawing d) {
        return new File(new File(ctx.getFilesDir(), DIR), d.copy);
    }

    static boolean isPlainFileName(String s) {
        return !s.isEmpty() && !s.startsWith(".") && s.indexOf('/') < 0 && s.indexOf('\\') < 0 && s.indexOf('\0') < 0;
    }

    private static String cleanName(String raw) {
        String s = raw == null ? "" : raw;
        s = s.substring(s.lastIndexOf('/') + 1).replaceAll("\\p{Cntrl}", "").trim();
        if (s.length() > 160) s = s.substring(s.length() - 160);
        return s.isEmpty() ? "Drawing.dwg" : s;
    }

    private static String copyNameFor(Uri uri, String name) {
        return AppInfo.hash(uri + "\n" + name).substring(0, 32) + (isDxf(name) ? ".dxf" : ".dwg");
    }

    static boolean isDxf(String name) {
        return name.toLowerCase(Locale.ROOT).endsWith(".dxf");
    }

    static String typeOf(String name) {
        return isDxf(name) ? "application/dxf" : "application/acad";
    }

    // ---- recent files ----

    private static String idOf(JSONObject item) {
        return AppInfo.hash(item.optString("uri") + "\n" + item.optString("name")).substring(0, 32);
    }

    private SharedPreferences prefs() {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private JSONArray load() {
        try {
            return new JSONArray(prefs().getString(KEY, "[]"));
        } catch (JSONException ex) {
            return new JSONArray();
        }
    }

    String recentsForPage() {
        JSONArray out = new JSONArray();
        JSONArray list = load();
        try {
            for (int i = 0; i < list.length() && i < MAX_RECENTS; i++) {
                JSONObject it = list.optJSONObject(i);
                if (it == null) continue;
                out.put(new JSONObject().put("id", idOf(it)).put("name", it.optString("name"))
                        .put("size", it.optLong("size", 0)).put("time", it.optLong("ts", 0)));
            }
        } catch (JSONException ex) {
            return "[]";
        }
        return out.toString();
    }

    /** Real name behind a private copy, for apps that receive it. */
    String nameOfCopy(String copy) {
        synchronized (open) {
            for (Drawing d : open.values()) if (d.copy.equals(copy)) return d.name;
        }
        JSONArray list = load();
        for (int i = 0; i < list.length(); i++) {
            JSONObject it = list.optJSONObject(i);
            if (it != null && copy.equals(it.optString("localFile"))) return it.optString("name", copy);
        }
        return copy;
    }

    /** Puts a drawing that could be read on top of the list. */
    void remember(String token) {
        Drawing d = find(token);
        if (d != null) io.execute(() -> save(d));
    }

    private synchronized void save(Drawing d) {
        try {
            File copy = copyFile(d);
            long size = d.size > 0 ? d.size : copy.length();
            JSONArray next = new JSONArray();
            next.put(new JSONObject().put("uri", d.uri.toString()).put("name", d.name).put("size", size)
                    .put("ts", System.currentTimeMillis()).put("localFile", d.copy));
            JSONArray old = load();
            for (int i = 0; i < old.length(); i++) {
                JSONObject it = old.optJSONObject(i);
                if (it == null || isSame(it, d, size)) continue;
                if (next.length() < MAX_RECENTS) next.put(it);
                else release(it.optString("uri"));
            }
            prefs().edit().putString(KEY, next.toString()).apply();
            deleteOldCopies(next);
        } catch (JSONException ignored) {
            // the list is a convenience
        }
    }

    /** The same address, or the same file received again under a new one. */
    private static boolean isSame(JSONObject it, Drawing d, long size) {
        if (d.uri.toString().equals(it.optString("uri"))) return true;
        return size > 0 && size == it.optLong("size", -1) && d.name.equals(it.optString("name"));
    }

    private void release(String uri) {
        try {
            resolver.releasePersistableUriPermission(Uri.parse(uri), Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (RuntimeException ignored) {
            // was never granted for good
        }
    }

    private void deleteOldCopies(JSONArray list) {
        File dir = new File(ctx.getFilesDir(), DIR);
        Set<String> keep = new HashSet<>();
        long total = 0;
        for (int i = 0; i < list.length(); i++) {
            JSONObject it = list.optJSONObject(i);
            String name = it == null ? "" : it.optString("localFile");
            if (name.isEmpty() || !isPlainFileName(name)) continue;
            total += new File(dir, name).length();
            if (i == 0 || total <= MAX_COPIES) keep.add(name);
        }
        File[] files = dir.listFiles();
        if (files == null) return;
        long now = System.currentTimeMillis();
        for (File f : files) {
            boolean beingWritten = now - f.lastModified() < FRESH_MS;
            if (!keep.contains(f.getName()) && !beingWritten) f.delete();
        }
    }
}
