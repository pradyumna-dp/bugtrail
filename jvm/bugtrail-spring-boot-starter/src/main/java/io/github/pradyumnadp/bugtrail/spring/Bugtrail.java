package io.github.pradyumnadp.bugtrail.spring;

import io.github.pradyumnadp.bugtrail.BugtrailClient;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import java.util.WeakHashMap;

/** Reports errors. Have Spring give it to your classes, to report those that you catch yourself. */
public class Bugtrail {
    private static final int MAX_CAUSES = 20;

    private final BugtrailClient client;

    /** One error can pass the request filter and the log. Forgotten as soon as the error itself is. */
    private final Set<Throwable> reported =
            Collections.synchronizedSet(Collections.newSetFromMap(new WeakHashMap<>()));

    Bugtrail(BugtrailClient client) {
        this.client = client;
    }

    /** Reports an error you caught yourself. Returns at once and never throws. */
    public void captureException(Throwable error) {
        captureException(error, Collections.emptyMap());
    }

    /** Reports an error you caught yourself, with tags to find it by. */
    public void captureException(Throwable error, Map<String, String> tags) {
        report(error, tags, Collections.emptyMap());
    }

    /** Does nothing when this error was reported before. */
    void report(Throwable error, Map<String, String> tags, Map<String, ?> facts) {
        if (error != null && isNew(error)) client.captureException(error, tags, facts);
    }

    /** Stores the error before it returns, because the process may be about to end. */
    void reportCrash(Thread thread, Throwable error) {
        if (!isNew(error)) return;
        client.captureCrash(thread, error);
        client.sendWaiting();
    }

    private boolean isNew(Throwable error) {
        Throwable root = error;
        // Frameworks wrap it on its way. Causes can form a circle.
        for (int i = 0; i < MAX_CAUSES && root.getCause() != null; i++) root = root.getCause();
        return reported.add(root);
    }

    void sendWaiting() {
        client.sendWaiting();
    }

    void flush(long timeoutMs) {
        try {
            client.flush(timeoutMs);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
