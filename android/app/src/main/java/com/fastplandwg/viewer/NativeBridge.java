// SPDX-License-Identifier: GPL-3.0-or-later
package com.fastplandwg.viewer;

import android.net.Uri;
import android.webkit.JavascriptInterface;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.regex.Pattern;

/**
 * Everything the page can ask for. It works with ids and fixed names only: the page can name
 * neither a file, nor a content address, nor a web address.
 */
final class NativeBridge {
    private static final Pattern ID = Pattern.compile("[a-z0-9]{8,64}");
    private static final String GITHUB = "https://github.com/Aurobindoji/";

    private final MainActivity activity;

    NativeBridge(MainActivity activity) {
        this.activity = activity;
    }

    private static boolean isId(String s) {
        return s != null && ID.matcher(s).matches();
    }

    @JavascriptInterface
    public String start() {
        try {
            return new JSONObject()
                    .put("version", AppInfo.versionName(activity))
                    .put("openedWithFile", activity.wasOpenedWithFile())
                    .toString();
        } catch (JSONException ex) {
            return "{}";
        }
    }

    @JavascriptInterface
    public void ready() {
        activity.onPageReady();
    }

    @JavascriptInterface
    public void pickFile() {
        activity.pickDrawing();
    }

    @JavascriptInterface
    public String recents() {
        return activity.store().recentsForPage();
    }

    @JavascriptInterface
    public void openRecent(String id) {
        if (isId(id)) activity.openRecent(id);
    }

    @JavascriptInterface
    public void opened(String token) {
        if (isId(token)) activity.store().remember(token);
    }

    @JavascriptInterface
    public void shareDrawing(String token) {
        DrawingStore.Drawing d = isId(token) ? activity.store().find(token) : null;
        if (d == null) {
            activity.toast(R.string.cannot_share);
            return;
        }
        Uri uri = activity.store().shareUri(d);
        activity.share(uri, DrawingStore.typeOf(d.name), d.name, null);
    }

    @JavascriptInterface
    public void shareApp() {
        activity.updates().shareApp();
    }

    @JavascriptInterface
    public void openLink(String name) {
        if (name == null) return;
        switch (name) {
            case "pdf":
                activity.openWeb(GITHUB + "FastPlanPDF/releases/latest");
                break;
            case "gps":
                activity.openWeb(GITHUB + "gps-photo-stamp/releases/latest");
                break;
            case "filesetu":
                activity.openWeb(GITHUB + "FileSetu/releases/latest");
                break;
            default:
                break;
        }
    }

    @JavascriptInterface
    public void checkUpdate() {
        activity.updates().check();
    }

    @JavascriptInterface
    public boolean installUpdate() {
        return activity.updates().download();
    }
}
