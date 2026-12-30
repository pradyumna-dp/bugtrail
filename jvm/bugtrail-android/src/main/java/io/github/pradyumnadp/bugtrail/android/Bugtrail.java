package io.github.pradyumnadp.bugtrail.android;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import io.github.pradyumnadp.bugtrail.BugtrailClient;
import io.github.pradyumnadp.bugtrail.BugtrailOptions;
import java.io.File;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Reports crashes and caught errors of this app.
 *
 * <p>Call {@link #init} once, in {@code Application.onCreate}. A crash is stored on the device and
 * sent when the app next starts.
 */
public final class Bugtrail {
    private static final String TAG = "Bugtrail";

    private static volatile BugtrailClient client;

    private Bugtrail() {}

    /** Starts reporting. Later calls do nothing. */
    public static synchronized void init(Context context, BugtrailOptions options) {
        if (client != null) return;
        try {
            start((Application) context.getApplicationContext(), options);
        } catch (RuntimeException e) {
            // An app must start even if its error reporting does not.
            Log.e(TAG, "Could not start", e);
        }
    }

    private static void start(Application app, BugtrailOptions options) {
        String appVersion = versionName(app);
        if (options.getRelease() == null) options.setRelease(appVersion);

        Map<String, Object> facts = new LinkedHashMap<>();
        facts.put("osVersion", Build.VERSION.RELEASE);
        facts.put("sdkInt", Build.VERSION.SDK_INT);
        facts.put("device", Build.MANUFACTURER + " " + Build.MODEL);
        facts.put("app", app.getPackageName());
        if (appVersion != null) facts.put("appVersion", appVersion);

        // Not backed up, so a restored phone neither shares an ID nor sends old events again.
        File folder = new File(app.getNoBackupFilesDir(), "bugtrail");
        BugtrailClient started =
                new BugtrailClient(
                        options, "android", new File(folder, "events"), InstallId.read(folder), facts);
        client = started;

        Thread.UncaughtExceptionHandler next = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(
                (thread, error) -> {
                    try {
                        started.captureCrash(thread, error);
                    } catch (Throwable e) {
                        // Out of memory, for example. The crash itself must still go on.
                        Log.e(TAG, "Could not store a crash", e);
                    }
                    if (next != null) next.uncaughtException(thread, error);
                });
        app.registerActivityLifecycleCallbacks(new SendOnReturn(started));
        started.sendWaiting();
    }

    /** Reports an error you caught yourself. Returns at once and never throws. */
    public static void captureException(Throwable error) {
        captureException(error, Collections.emptyMap());
    }

    /** Reports an error you caught yourself, with tags to find it by. */
    public static void captureException(Throwable error, Map<String, String> tags) {
        BugtrailClient current = client;
        if (current != null) current.captureException(error, tags);
        else Log.w(TAG, "Not reported, because Bugtrail.init was not called", error);
    }

    /** Who uses the app, or null. An ID says enough; avoid names and emails. */
    public static void setUser(String userId) {
        BugtrailClient current = client;
        if (current != null) current.setUser(userId);
    }

    /**
     * The random ID of this installation that is sent with its events, or null before {@link #init}.
     * Events can be deleted by it, for someone who asks and has no user ID.
     */
    public static String getInstallId() {
        BugtrailClient current = client;
        return current != null ? current.getInstallId() : null;
    }

    private static String versionName(Context context) {
        try {
            PackageInfo info =
                    context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return info.versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
    }

    /** People come back to an app after they were offline, so that is a good moment to try again. */
    private static final class SendOnReturn implements Application.ActivityLifecycleCallbacks {
        private final BugtrailClient client;

        SendOnReturn(BugtrailClient client) {
            this.client = client;
        }

        @Override
        public void onActivityStarted(Activity activity) {
            client.sendWaiting();
        }

        @Override
        public void onActivityCreated(Activity activity, Bundle state) {}

        @Override
        public void onActivityResumed(Activity activity) {}

        @Override
        public void onActivityPaused(Activity activity) {}

        @Override
        public void onActivityStopped(Activity activity) {}

        @Override
        public void onActivitySaveInstanceState(Activity activity, Bundle state) {}

        @Override
        public void onActivityDestroyed(Activity activity) {}
    }
}
