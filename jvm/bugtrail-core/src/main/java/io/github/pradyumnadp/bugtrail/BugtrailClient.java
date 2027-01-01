package io.github.pradyumnadp.bugtrail;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Collections;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/** Turns errors into events, stores them and sends them. The SDKs for each platform build on it. */
public final class BugtrailClient {
    private final BugtrailOptions options;
    private final String platform;
    private final String installId;
    private final Map<String, Object> context;
    private final EventStore store;
    private final Sender sender;
    private volatile String userId;

    /**
     * @param folder where events wait until they are sent
     * @param installId a random ID of this installation, or null
     * @param context facts that are the same for every event, such as the device
     */
    public BugtrailClient(
            BugtrailOptions options,
            String platform,
            File folder,
            String installId,
            Map<String, ?> context) {
        this.options = options;
        this.platform = platform;
        this.installId = installId;
        this.context = new LinkedHashMap<>(context);
        store = new EventStore(folder);
        sender = new Sender(options.url, options.key, store);
    }

    /** Who uses the app, or null. An ID says enough; avoid names and emails. */
    public void setUser(String userId) {
        this.userId = userId;
    }

    /** The random ID of this installation that is sent with its events, or null. */
    public String getInstallId() {
        return installId;
    }

    /** Reports an error you caught yourself. Returns at once and never throws. */
    public void captureException(Throwable error, Map<String, String> tags) {
        captureException(error, tags, Collections.emptyMap());
    }

    /**
     * The same, with facts about this one error, such as the request it happened in. A fact is a text, a
     * number or a boolean.
     */
    public void captureException(Throwable error, Map<String, String> tags, Map<String, ?> facts) {
        try {
            Map<String, Object> event = describe(error, tags, facts);
            sender.executor.execute(
                    () -> {
                        save(event);
                        sender.drain();
                    });
        } catch (RuntimeException e) {
            // Reporting an error must never cause another one in the app.
        }
    }

    /**
     * Stores an error that is about to end the process, before this returns. It is sent the next time
     * the app starts.
     */
    public void captureCrash(Thread thread, Throwable error) {
        Map<String, Object> extra = new LinkedHashMap<>();
        extra.put("uncaught", true);
        extra.put("thread", thread.getName());
        save(describe(error, Collections.emptyMap(), extra));
    }

    /** Sends events that are still waiting. Call it when the network may be back. */
    public void sendWaiting() {
        sender.wake();
    }

    /** Waits until the events captured so far have been tried once. Not for the main thread. */
    public boolean flush(long timeoutMs) throws InterruptedException {
        java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        sender.executor.execute(done::countDown);
        return done.await(timeoutMs, TimeUnit.MILLISECONDS);
    }

    private void save(Map<String, Object> event) {
        List<Object> events = Collections.singletonList(event);
        String body = Json.write(Collections.singletonMap("events", events));
        try {
            store.add((String) event.get("eventId"), body.getBytes(StandardCharsets.UTF_8));
        } catch (java.io.IOException | RuntimeException e) {
            // A full or read-only disk. There is nowhere left to put it.
        }
    }

    private Map<String, Object> describe(
            Throwable error, Map<String, String> tags, Map<String, ?> extra) {
        Throwable root = ErrorDescription.rootOf(error);
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("eventId", UUID.randomUUID().toString());
        event.put("timestamp", timestamp());
        event.put("platform", platform);
        putShort(event, "release", options.release);
        putShort(event, "environment", options.environment);
        putShort(event, "userId", userId);
        putShort(event, "installId", installId);
        event.put("error", ErrorDescription.describe(root));

        Map<String, Object> facts = new LinkedHashMap<>(context);
        if (root != error) facts.put("wrappedBy", error.getClass().getName());
        facts.putAll(extra);
        event.put("context", facts);

        Map<String, String> allTags = new LinkedHashMap<>(options.tags);
        allTags.putAll(tags);
        if (!allTags.isEmpty()) event.put("tags", allTags);
        return event;
    }

    private static void putShort(Map<String, Object> event, String name, String value) {
        if (value != null && !value.isEmpty()) event.put(name, ErrorDescription.cut(value, 200));
    }

    static String timestamp() {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(new Date());
    }
}
