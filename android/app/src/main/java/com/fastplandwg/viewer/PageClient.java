// SPDX-License-Identifier: GPL-3.0-or-later
package com.fastplandwg.viewer;

import android.annotation.TargetApi;
import android.net.Uri;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Answers every request of the page from the APK or from an opened drawing. Nothing ever reaches
 * the network: any other address is refused here, and by the page's Content-Security-Policy.
 */
final class PageClient extends WebViewClient {
    private static final String HOST = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + HOST;

    private static final String PAGE_POLICY = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; "
            + "img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    // LibreDWG's loader builds small call wrappers with new Function(). Only the worker, which has
    // neither the Android bridge nor a page, may do that.
    private static final String WORKER_POLICY = "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'";
    private static final String WORKER = "src/worker/parse-worker.js";
    private static final String DRAWING = "/drawing/";
    private static final Pattern SAFE_PATH = Pattern.compile("[A-Za-z0-9_-]+(?:[./][A-Za-z0-9_-]+)*");

    private final MainActivity activity;
    private final DrawingStore store;

    PageClient(MainActivity activity, DrawingStore store) {
        this.activity = activity;
        this.store = store;
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return !isOurs(request.getUrl());
    }

    private static boolean isOurs(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) && HOST.equals(uri.getAuthority());
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (!isOurs(uri) || !"GET".equals(request.getMethod())) return failure(403, "Forbidden");
        String path = uri.getPath();
        if (path == null) return failure(404, "Not Found");
        try {
            if (path.startsWith(DRAWING)) return drawing(path.substring(DRAWING.length()));
            return asset(path.equals("/") ? "index.html" : path.substring(1));
        } catch (DrawingStore.TooLargeException ex) {
            return failure(413, "Too Large");
        } catch (IOException | RuntimeException ex) {
            return failure(404, "Not Found");
        }
    }

    private WebResourceResponse drawing(String token) throws IOException {
        return answer("application/octet-stream", null, store.stream(token), new HashMap<>());
    }

    private WebResourceResponse asset(String name) throws IOException {
        if (!SAFE_PATH.matcher(name).matches()) throw new FileNotFoundException(name);
        InputStream in = activity.getAssets().open("www/" + name);
        String type = typeOf(name);
        Map<String, String> headers = new HashMap<>();
        if (type.equals("text/html")) headers.put("Content-Security-Policy", PAGE_POLICY);
        else if (name.equals(WORKER)) headers.put("Content-Security-Policy", WORKER_POLICY);
        return answer(type, type.startsWith("text/") ? "utf-8" : null, in, headers);
    }

    private static WebResourceResponse answer(String type, String encoding, InputStream in, Map<String, String> headers) {
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put("Cache-Control", "no-store");
        headers.put("Referrer-Policy", "no-referrer");
        WebResourceResponse response = new WebResourceResponse(type, encoding, in);
        response.setResponseHeaders(headers);
        return response;
    }

    private static WebResourceResponse failure(int code, String reason) {
        return new WebResourceResponse("text/plain", "utf-8", code, reason, new HashMap<>(), new ByteArrayInputStream(new byte[0]));
    }

    private static String typeOf(String name) {
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".js")) return "text/javascript";
        if (name.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    @Override
    @TargetApi(26)
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        activity.onPageCrashed();
        return true;   // without this Android would close the whole app
    }
}
