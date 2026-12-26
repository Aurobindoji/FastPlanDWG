// SPDX-License-Identifier: GPL-3.0-or-later
package com.fastplandwg.viewer;

import android.content.Context;
import android.net.Uri;

import java.io.File;

/** Offers exactly two files: the verified update (to the installer) and this app's own APK (to share). */
public final class UpdateApkProvider extends ReadOnlyFileProvider {
    private static final String UPDATE = "update.apk";
    private static final String SHARE = "app.apk";

    static File updateFile(Context ctx) {
        return new File(new File(ctx.getCacheDir(), "updates"), UPDATE);
    }

    static File shareFile(Context ctx) {
        return new File(new File(ctx.getCacheDir(), "share"), SHARE);
    }

    static Uri updateUri(Context ctx) {
        return uri(ctx, UPDATE);
    }

    static Uri shareUri(Context ctx) {
        return uri(ctx, SHARE);
    }

    private static Uri uri(Context ctx, String name) {
        return new Uri.Builder().scheme("content").authority(ctx.getPackageName() + ".update").appendPath(name).build();
    }

    @Override
    File fileFor(Uri uri) {
        String path = uri.getPath();
        if (("/" + UPDATE).equals(path)) return updateFile(getContext());
        if (("/" + SHARE).equals(path)) return shareFile(getContext());
        return null;
    }

    @Override
    String nameOf(File file) {
        return "FastPlanDWG-" + (file.getName().equals(SHARE) ? AppInfo.versionName(getContext()) : "update") + ".apk";
    }

    @Override
    public String getType(Uri uri) {
        return "application/vnd.android.package-archive";
    }
}
