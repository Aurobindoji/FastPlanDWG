// SPDX-License-Identifier: GPL-3.0-or-later
package com.fastplandwg.viewer;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** The one screen: a WebView with the bundled page, and the wiring between page and Android. */
public final class MainActivity extends Activity {
    private static final int PICK_DRAWING = 2042;
    private static final int BACKGROUND = Color.rgb(11, 16, 24);

    private WebView webView;
    private DrawingStore store;
    private UpdateManager updates;

    // Calls into the page that came before its scripts were running. UI thread only.
    private final List<String> waitingCalls = new ArrayList<>();
    private boolean pageReady;
    private volatile boolean openedWithFile;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        store = DrawingStore.get(this);
        updates = new UpdateManager(this);
        FestivalIcon.scheduleNext(getApplicationContext());

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(BACKGROUND);
        root.setOnApplyWindowInsetsListener(MainActivity::keepClearOfSystemBars);
        try {
            webView = new WebView(this);
        } catch (RuntimeException noWebView) {   // missing, disabled or being updated right now
            toast(R.string.no_webview);
            finish();
            return;
        }
        setUpWebView();
        root.addView(webView, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        // Android 16 no longer calls onBackPressed() for apps that target it.
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }

        openedWithFile = openFrom(getIntent());
        webView.loadUrl(PageClient.ORIGIN + "/index.html");
    }

    private void setUpWebView() {
        webView.setBackgroundColor(BACKGROUND);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setWebViewClient(new PageClient(this, store));
        webView.addJavascriptInterface(new NativeBridge(this), "FastPlanNative");
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debuggable);
    }

    @SuppressWarnings("deprecation")
    private static WindowInsets keepClearOfSystemBars(View v, WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
        } else {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
        }
        return insets;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        openFrom(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (updates != null) updates.onResume();
    }

    @Override
    protected void onStop() {
        super.onStop();
        FestivalIcon.apply(getApplicationContext());   // only while in the background: it may restart the launcher
    }

    @Override
    protected void onDestroy() {
        if (updates != null) updates.close();
        if (webView != null) {
            ((FrameLayout) webView.getParent()).removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    // ---- page ----

    /** Calls fastPlan.&lt;name&gt;(args) in the page, now or as soon as it is ready. Any thread. */
    void callPage(String name, String... args) {
        StringBuilder js = new StringBuilder("fastPlan.").append(name).append('(');
        for (int i = 0; i < args.length; i++) js.append(i > 0 ? "," : "").append(JSONObject.quote(args[i]));
        String call = js.append(')').toString();
        runOnUiThread(() -> {
            if (webView == null) return;
            if (pageReady) webView.evaluateJavascript(call, null);
            else waitingCalls.add(call);
        });
    }

    void onPageReady() {
        runOnUiThread(() -> {
            if (webView == null) return;
            pageReady = true;
            for (String call : waitingCalls) webView.evaluateJavascript(call, null);
            waitingCalls.clear();
        });
    }

    /** The WebView's process died, usually because a huge drawing used up the memory. */
    void onPageCrashed() {
        toast(R.string.page_crashed);
        setIntent(new Intent(this, MainActivity.class));   // do not open the same drawing again
        recreate();
    }

    boolean wasOpenedWithFile() {
        return openedWithFile;
    }

    // ---- drawings ----

    private boolean openFrom(Intent intent) {
        Uri uri = DrawingStore.uriFrom(intent);
        if (uri == null) return false;
        if (!store.isAllowedFromOutside(uri)) {
            toast(R.string.cannot_open);
            return false;
        }
        openUri(uri, intent.getFlags());
        return true;
    }

    private void openUri(Uri uri, int flags) {
        store.open(uri, flags, new DrawingStore.OpenListener() {
            @Override
            public void onOpen(String token, String name) {
                callPage("open", token, name);
            }

            @Override
            public void onFailed() {
                callPage("openFailed");
            }
        });
    }

    void openRecent(String id) {
        store.openRecent(id, new DrawingStore.OpenListener() {
            @Override
            public void onOpen(String token, String name) {
                callPage("open", token, name);
            }

            @Override
            public void onFailed() {
                callPage("openFailed");
            }
        });
    }

    void pickDrawing() {
        runOnUiThread(() -> {
            Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*")   // most phones know no MIME type for .dwg and would grey it out
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            try {
                startActivityForResult(pick, PICK_DRAWING);
            } catch (ActivityNotFoundException ex) {
                toast(R.string.no_file_picker);
            }
        });
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK_DRAWING || result != RESULT_OK || data == null || data.getData() == null) return;
        if (store.isAllowedFromOutside(data.getData())) openUri(data.getData(), data.getFlags());
        else toast(R.string.cannot_open);
    }

    // ---- sharing and links ----

    /** Opens the system share sheet for one readable content:// address. */
    void share(Uri uri, String type, String title, String text) {
        runOnUiThread(() -> {
            Intent send = new Intent(Intent.ACTION_SEND)
                    .setType(type)
                    .putExtra(Intent.EXTRA_STREAM, uri)
                    .putExtra(Intent.EXTRA_SUBJECT, title)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (text != null) send.putExtra(Intent.EXTRA_TEXT, text);
            send.setClipData(ClipData.newRawUri(title, uri));
            launch(Intent.createChooser(send, getString(R.string.share)));
        });
    }

    void openWeb(String url) {
        runOnUiThread(() -> launch(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)));
    }

    private void launch(Intent intent) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException | SecurityException ex) {
            toast(R.string.no_app);
        }
    }

    UpdateManager updates() {
        return updates;
    }

    DrawingStore store() {
        return store;
    }

    void toast(int text) {
        runOnUiThread(() -> Toast.makeText(this, text, Toast.LENGTH_LONG).show());
    }

    // ---- back ----

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        goBack();
    }

    /** The page closes what is open (sheet, search, drawing). With nothing left the app steps back. */
    private void goBack() {
        if (webView == null || !pageReady) {
            moveTaskToBack(true);
            return;
        }
        webView.evaluateJavascript("fastPlan.back()", answer -> {
            if (!"\"handled\"".equals(answer)) moveTaskToBack(true);
        });
    }
}
