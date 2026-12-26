// SPDX-License-Identifier: GPL-3.0-or-later
package com.fastplandwg.viewer;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.HttpsURLConnection;

/**
 * Updates from this project's GitHub releases, only when the user asks. An APK reaches the Android
 * installer only if its size, SHA-256, package, version and signing key are all right; a release
 * that names no SHA-256 is never installed from here.
 */
final class UpdateManager {
    private static final String LATEST = "https://api.github.com/repos/Aurobindoji/FastPlanDWG/releases/latest";
    private static final String DOWNLOADS = "https://github.com/Aurobindoji/FastPlanDWG/releases/download/";
    private static final String APK = "application/vnd.android.package-archive";
    private static final int MAX_ANSWER = 1 << 20;
    private static final long MAX_APK = 100L << 20;
    private static final int MAX_REDIRECTS = 5;

    /** What one update check found. Never changed, so url, hash and size always belong together. */
    private static final class Release {
        final String url;
        final String sha256;
        final long size;

        Release(String url, String sha256, long size) {
            this.url = url;
            this.sha256 = sha256;
            this.size = size;
        }
    }

    /** The file came, but it is not what it should be. */
    private static final class RejectedException extends Exception {
        RejectedException(String why) {
            super(why);
        }
    }

    private final MainActivity activity;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean();
    private volatile Release release;
    private boolean askedForPermission;   // UI thread only

    UpdateManager(MainActivity activity) {
        this.activity = activity;
        io.execute(() -> UpdateApkProvider.updateFile(activity).delete());
    }

    void close() {
        io.shutdownNow();
    }

    // ---- check ----

    void check() {
        io.execute(() -> {
            JSONObject answer = new JSONObject();
            try {
                JSONObject latest = new JSONObject(readText(LATEST));
                release = usableRelease(latest.optJSONArray("assets"));
                answer.put("ok", true).put("tag", latest.getString("tag_name")).put("installable", release != null);
            } catch (IOException | JSONException | RuntimeException ex) {
                answer = new JSONObject();
            }
            activity.callPage("updateFound", answer.toString());
        });
    }

    private static Release usableRelease(JSONArray assets) {
        for (int i = 0; assets != null && i < assets.length(); i++) {
            JSONObject a = assets.optJSONObject(i);
            if (a == null || !a.optString("name").toLowerCase(Locale.ROOT).endsWith(".apk")) continue;
            String url = a.optString("browser_download_url");
            String digest = a.optString("digest").toLowerCase(Locale.ROOT);
            long size = a.optLong("size", -1);
            boolean good = url.startsWith(DOWNLOADS) && !url.contains("..") && digest.matches("sha256:[0-9a-f]{64}") && size > 0 && size <= MAX_APK;
            if (good) return new Release(url, digest.substring(7), size);
        }
        return null;
    }

    // ---- download ----

    /** False when nothing was found to install or a download is already running. */
    boolean download() {
        Release r = release;
        if (r == null || !busy.compareAndSet(false, true)) return false;
        io.execute(() -> {
            File file = UpdateApkProvider.updateFile(activity);
            try {
                step("download", 0);
                fetch(r, file);
                step("verify", -1);
                verify(file);
                activity.runOnUiThread(this::install);
            } catch (RejectedException ex) {
                file.delete();
                busy.set(false);
                step("rejected", -1);
            } catch (IOException | RuntimeException ex) {
                file.delete();
                busy.set(false);
                step("failed", -1);
            }
        });
        return true;
    }

    private void step(String name, int percent) {
        try {
            JSONObject o = new JSONObject().put("step", name);
            if (percent >= 0) o.put("percent", percent);
            activity.callPage("updateStep", o.toString());
        } catch (JSONException ignored) {
            // cannot happen with these values
        }
    }

    private void fetch(Release r, File file) throws IOException, RejectedException {
        File dir = file.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new IOException("No room");
        MessageDigest digest = AppInfo.sha256();
        HttpsURLConnection conn = connect(r.url);
        long done = 0;
        try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(file)) {
            byte[] buf = new byte[64 * 1024];
            int shown = 0;
            for (int n; (n = in.read(buf)) > 0; ) {
                done += n;
                if (done > r.size) throw new RejectedException("size");
                out.write(buf, 0, n);
                digest.update(buf, 0, n);
                int percent = (int) (done * 100 / r.size);
                if (percent != shown) step("download", shown = percent);
            }
        } finally {
            conn.disconnect();
        }
        if (done < r.size) throw new IOException("Connection lost");
        if (!AppInfo.hex(digest.digest()).equals(r.sha256)) throw new RejectedException("sha256");
    }

    private String readText(String address) throws IOException {
        HttpsURLConnection conn = connect(address);
        try (InputStream in = conn.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) {
                out.write(buf, 0, n);
                if (out.size() > MAX_ANSWER) throw new IOException("Answer too long");
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            conn.disconnect();
        }
    }

    /** Follows redirects itself, so that every hop is https and GitHub. */
    private HttpsURLConnection connect(String address) throws IOException {
        URL url = new URL(address);
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            String host = url.getHost().toLowerCase(Locale.ROOT);
            boolean github = host.equals("github.com") || host.equals("api.github.com") || host.endsWith(".githubusercontent.com");
            if (!"https".equals(url.getProtocol()) || !github) throw new IOException("Unexpected server");
            HttpsURLConnection conn = (HttpsURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            // GitHub has several addresses; one that does not answer must not hold things up for long.
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(20000);
            conn.setRequestProperty("User-Agent", "FastPlanDWG-Android");
            int code = conn.getResponseCode();
            if (code == 200) return conn;
            String next = conn.getHeaderField("Location");
            conn.disconnect();
            if (code < 300 || code > 399 || next == null) throw new IOException("HTTP " + code);
            url = new URL(url, next);
        }
        throw new IOException("Too many redirects");
    }

    // ---- verify ----

    @SuppressWarnings("deprecation")
    private void verify(File file) throws RejectedException {
        PackageManager pm = activity.getPackageManager();
        // Android 9 fills in the certificates of an APK file only when the old flag is set as well.
        int flags = PackageManager.GET_SIGNATURES | (Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : 0);
        PackageInfo mine;
        try {
            mine = pm.getPackageInfo(activity.getPackageName(), flags);
        } catch (PackageManager.NameNotFoundException ex) {
            throw new RejectedException("self");
        }
        PackageInfo next = pm.getPackageArchiveInfo(file.getPath(), flags);
        if (next == null || !activity.getPackageName().equals(next.packageName)) throw new RejectedException("package");
        if (AppInfo.versionCode(next) <= AppInfo.versionCode(mine)) throw new RejectedException("version");
        Set<String> theirs = signers(next, true);
        // Not every Android can read them from a file; its installer checks the same key again anyway.
        if (!theirs.isEmpty() && !theirs.containsAll(signers(mine, false))) throw new RejectedException("signer");
    }

    @SuppressWarnings("deprecation")
    private static Set<String> signers(PackageInfo info, boolean withHistory) {
        Signature[] found = null;
        if (Build.VERSION.SDK_INT >= 28 && info.signingInfo != null) {
            found = withHistory && !info.signingInfo.hasMultipleSigners()
                    ? info.signingInfo.getSigningCertificateHistory()
                    : info.signingInfo.getApkContentsSigners();
        }
        if (found == null) found = info.signatures;
        Set<String> out = new HashSet<>();
        if (found != null) for (Signature s : found) out.add(AppInfo.hex(AppInfo.sha256().digest(s.toByteArray())));
        return out;
    }

    // ---- install (UI thread) ----

    private void install() {
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            step("permission", -1);
            try {
                activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName())));
                askedForPermission = true;
            } catch (ActivityNotFoundException ex) {
                busy.set(false);
                step("denied", -1);
            }
            return;
        }
        busy.set(false);
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(UpdateApkProvider.updateUri(activity), APK)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
            step("installer", -1);
            // Android ends this app when the update lands. Were it still visible behind the installer,
            // Android would start it again before the user has tapped "Open".
            activity.moveTaskToBack(true);
        } catch (ActivityNotFoundException ex) {
            step("failed", -1);
        }
    }

    /** Back from the permission screen. */
    void onResume() {
        if (!askedForPermission) return;
        askedForPermission = false;
        if (Build.VERSION.SDK_INT < 26 || activity.getPackageManager().canRequestPackageInstalls()) {
            install();
        } else {
            busy.set(false);
            step("denied", -1);
        }
    }

    // ---- share the app itself ----

    void shareApp() {
        io.execute(() -> {
            String title = "FastPlanDWG-" + AppInfo.versionName(activity) + ".apk";
            File file = UpdateApkProvider.shareFile(activity);
            File dir = file.getParentFile();
            if (dir != null) dir.mkdirs();
            try (InputStream in = new FileInputStream(activity.getApplicationInfo().sourceDir); OutputStream out = new FileOutputStream(file)) {
                byte[] buf = new byte[64 * 1024];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            } catch (IOException ex) {
                file.delete();
                activity.toast(R.string.cannot_share);
                return;
            }
            activity.share(UpdateApkProvider.shareUri(activity), APK, title, "https://github.com/Aurobindoji/FastPlanDWG/releases/latest");
        });
    }
}
