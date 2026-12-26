// SPDX-License-Identifier: GPL-3.0-or-later
package com.fastplandwg.viewer;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;

/**
 * Passes a drawing on to the page and writes a private copy of the same bytes on the way, so the
 * source is read once. The copy only replaces an older one after the last byte has arrived.
 */
final class CopyingInputStream extends InputStream {
    private final InputStream source;
    private final File target;
    private final long limit;
    private File part;
    private FileOutputStream out;
    private long total;

    CopyingInputStream(InputStream source, File target, long limit) {
        this.source = source;
        this.target = target;
        this.limit = limit;
        try {
            File dir = target.getParentFile();
            if (dir != null && !dir.isDirectory()) dir.mkdirs();
            part = File.createTempFile("part", ".tmp", dir);
            out = new FileOutputStream(part);
        } catch (IOException ex) {
            dropCopy();   // storage full: opening still works
        }
    }

    @Override
    public int read() throws IOException {
        byte[] one = new byte[1];
        int n = read(one, 0, 1);
        return n < 0 ? -1 : one[0] & 0xff;
    }

    @Override
    public int read(byte[] b, int off, int len) throws IOException {
        int n = source.read(b, off, len);
        if (n < 0) {
            keepCopy();
            return n;
        }
        total += n;
        if (total > limit) {
            dropCopy();
            throw new DrawingStore.TooLargeException();
        }
        if (out != null) {
            try {
                out.write(b, off, n);
            } catch (IOException ex) {
                dropCopy();
            }
        }
        return n;
    }

    @Override
    public int available() throws IOException {
        return source.available();
    }

    @Override
    public void close() throws IOException {
        dropCopy();   // does nothing once the copy is complete
        source.close();
    }

    private void keepCopy() {
        if (out == null) return;
        try {
            out.close();
            out = null;
            if (total > 0 && part.renameTo(target)) part = null;
        } catch (IOException ignored) {
            // handled below
        }
        dropCopy();
    }

    private void dropCopy() {
        if (out != null) {
            try {
                out.close();
            } catch (IOException ignored) {
                // it is deleted anyway
            }
            out = null;
        }
        if (part != null) part.delete();
        part = null;
    }
}
