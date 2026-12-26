// SPDX-License-Identifier: GPL-3.0-or-later
package com.fastplandwg.viewer;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/** Hands single files to apps that were given permission for exactly that address. Read only. */
abstract class ReadOnlyFileProvider extends ContentProvider {
    /** The file behind an address, or null for anything that is not offered. */
    abstract File fileFor(Uri uri);

    abstract String nameOf(File file);

    private File existing(Uri uri) throws FileNotFoundException {
        File f = fileFor(uri);
        if (f == null || !f.isFile()) throw new FileNotFoundException("Not available");
        return f;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("Read only");
        return ParcelFileDescriptor.open(existing(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        String[] columns = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        try {
            File f = existing(uri);
            MatrixCursor.RowBuilder row = cursor.newRow();
            for (String c : columns) {
                if (OpenableColumns.DISPLAY_NAME.equals(c)) row.add(nameOf(f));
                else if (OpenableColumns.SIZE.equals(c)) row.add(f.length());
                else row.add(null);
            }
        } catch (FileNotFoundException ignored) {
            // an empty answer
        }
        return cursor;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Read only");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] args) {
        throw new UnsupportedOperationException("Read only");
    }

    @Override
    public int delete(Uri uri, String selection, String[] args) {
        throw new UnsupportedOperationException("Read only");
    }
}
