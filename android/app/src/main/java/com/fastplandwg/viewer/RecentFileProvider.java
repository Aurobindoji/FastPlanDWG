// SPDX-License-Identifier: GPL-3.0-or-later
package com.fastplandwg.viewer;

import android.content.Context;
import android.net.Uri;

import java.io.File;
import java.util.List;

/** Shares the private copy of a drawing: content://&lt;app&gt;.files/recents/&lt;copy&gt; */
public final class RecentFileProvider extends ReadOnlyFileProvider {
    static Uri uriFor(Context ctx, String copy) {
        return new Uri.Builder().scheme("content").authority(ctx.getPackageName() + ".files")
                .appendPath(DrawingStore.DIR).appendPath(copy).build();
    }

    @Override
    File fileFor(Uri uri) {
        List<String> path = uri.getPathSegments();
        if (path.size() != 2 || !DrawingStore.DIR.equals(path.get(0)) || !DrawingStore.isPlainFileName(path.get(1))) return null;
        return new File(new File(getContext().getFilesDir(), DrawingStore.DIR), path.get(1));
    }

    @Override
    String nameOf(File file) {
        return DrawingStore.get(getContext()).nameOfCopy(file.getName());
    }

    @Override
    public String getType(Uri uri) {
        return DrawingStore.typeOf(String.valueOf(uri.getLastPathSegment()));
    }
}
