// SPDX-License-Identifier: GPL-3.0-or-later
package com.fastplandwg.viewer;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;

import java.util.Calendar;
import java.util.Locale;

/**
 * Festival launcher icons, on the day before a festival and on the day itself. All icons are in the
 * APK as activity aliases; exactly one of them is switched on. Works offline.
 */
final class FestivalIcon {
    static final String PREFS = "festival_icon";
    static final String KEY_TEST = "test_festival";   // debug builds only

    private static final String[][] ICONS = {   // festival, alias
            {"", "LauncherDefault"}, {"holi", "LauncherHoli"}, {"diwali", "LauncherDiwali"},
            {"eid", "LauncherEid"}, {"christmas", "LauncherChristmas"}, {"newyear", "LauncherNewYear"}
    };

    // Festivals that move. Eid depends on the moon and may be a day off.
    private static final String[][] DATES = {
            {"holi", "2027-03-22", "2028-03-11", "2029-03-01", "2030-03-20", "2031-03-09"},
            {"diwali", "2027-10-29", "2028-10-17", "2029-11-05", "2030-10-26", "2031-11-14"},
            {"eid", "2027-03-10", "2028-02-27", "2029-02-15", "2030-02-05", "2031-01-25"}
    };

    private FestivalIcon() {}

    private static String day(Calendar c) {
        return String.format(Locale.US, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }

    /** "" outside festivals. */
    static String festivalOn(Calendar date) {
        Calendar next = (Calendar) date.clone();
        next.add(Calendar.DAY_OF_MONTH, 1);
        for (String day : new String[]{day(date), day(next)}) {
            if (day.endsWith("-12-25")) return "christmas";
            if (day.endsWith("-01-01")) return "newyear";
            for (String[] row : DATES) for (int i = 1; i < row.length; i++) if (row[i].equals(day)) return row[0];
        }
        return "";
    }

    static boolean isDebug(Context ctx) {
        return (ctx.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    /** Switches to today's icon. Safe to call often. */
    static void apply(Context ctx) {
        String want = festivalOn(Calendar.getInstance());
        if (isDebug(ctx)) {
            String test = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_TEST, null);
            if (test != null) want = test;
        }
        String on = ICONS[0][1];
        for (String[] icon : ICONS) if (icon[0].equals(want)) on = icon[1];
        try {
            setEnabled(ctx, on, true);   // first, so the launcher always has an entry
            for (String[] icon : ICONS) if (!icon[1].equals(on)) setEnabled(ctx, icon[1], false);
        } catch (RuntimeException ignored) {
            // some work profiles forbid it; the normal icon stays
        }
    }

    private static void setEnabled(Context ctx, String alias, boolean on) {
        // The class part keeps the source package, also in debug builds with their own application id.
        ComponentName name = new ComponentName(ctx.getPackageName(), "com.fastplandwg.viewer." + alias);
        PackageManager pm = ctx.getPackageManager();
        int state = on ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
        if (pm.getComponentEnabledSetting(name) != state) pm.setComponentEnabledSetting(name, state, PackageManager.DONT_KILL_APP);
    }

    /** Wakes FestivalReceiver just after the next midnight. */
    static void scheduleNext(Context ctx) {
        Calendar next = Calendar.getInstance();
        next.add(Calendar.DAY_OF_MONTH, 1);
        next.set(Calendar.HOUR_OF_DAY, 0);
        next.set(Calendar.MINUTE, 1);
        next.set(Calendar.SECOND, 0);
        PendingIntent wake = PendingIntent.getBroadcast(ctx, 7301, new Intent(ctx, FestivalReceiver.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        AlarmManager alarms = ctx.getSystemService(AlarmManager.class);
        if (alarms != null) alarms.set(AlarmManager.RTC, next.getTimeInMillis(), wake);
    }
}
