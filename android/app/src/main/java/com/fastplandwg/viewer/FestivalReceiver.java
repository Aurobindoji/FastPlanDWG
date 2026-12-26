// SPDX-License-Identifier: GPL-3.0-or-later
package com.fastplandwg.viewer;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Checks the festival icon after a restart, an app update, a clock change and every midnight. */
public final class FestivalReceiver extends BroadcastReceiver {
    /**
     * Debug builds only (see src/debug/AndroidManifest.xml):
     * adb shell am broadcast -a com.fastplandwg.viewer.FESTIVAL_TEST --es festival diwali
     *     -n com.fastplandwg.viewer.debug/com.fastplandwg.viewer.FestivalReceiver
     * "none" shows the normal icon, "auto" goes back to the calendar.
     */
    private static final String TEST = "com.fastplandwg.viewer.FESTIVAL_TEST";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent != null && TEST.equals(intent.getAction()) && FestivalIcon.isDebug(ctx)) {
            String festival = intent.getStringExtra("festival");
            ctx.getSharedPreferences(FestivalIcon.PREFS, Context.MODE_PRIVATE).edit()
                    .putString(FestivalIcon.KEY_TEST, "auto".equals(festival) ? null : festival).apply();
        }
        FestivalIcon.apply(ctx);
        FestivalIcon.scheduleNext(ctx);
    }
}
