package io.github.pradyumnadp.bugtrail;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;

/**
 * Sends stored events from one background thread. A failing server or network gets a few more tries
 * with growing waits, then peace until the app gives a new reason to try.
 */
final class Sender {
    private static final long[] RETRY_MS = {5_000, 30_000, 120_000};
    private static final long DEFAULT_WAIT_MS = 60_000;
    private static final long MAX_WAIT_MS = 3_600_000;
    private static final int TIMEOUT_MS = 10_000;
    private static final long MIN_GAP_MS = 2_000;
    private static final int UNREACHABLE = 0;
    private static final long GIVE_UP = -1;

    private final String endpoint;
    private final String key;
    private final EventStore store;
    final ScheduledThreadPoolExecutor executor;

    // These are only used on the background thread.
    private int failures;
    private long notBefore;
    private ScheduledFuture<?> plannedRetry;
    private boolean wasUnreachable;
    private long lastTry;

    Sender(String url, String key, EventStore store) {
        this.endpoint = url + "/api/v1/events";
        this.key = key;
        this.store = store;
        executor =
                new ScheduledThreadPoolExecutor(
                        1,
                        task -> {
                            Thread thread = new Thread(task, "bugtrail");
                            // Does not keep a program running that has finished.
                            thread.setDaemon(true);
                            thread.setPriority(Thread.MIN_PRIORITY);
                            return thread;
                        });
        executor.setKeepAliveTime(10, TimeUnit.SECONDS);
        executor.allowCoreThreadTimeOut(true);
    }

    /** Sends whatever is stored, soon. A wait for the network ends here, but not one for the server. */
    void wake() {
        executor.execute(
                () -> {
                    if (wasUnreachable && now() - lastTry >= MIN_GAP_MS) {
                        if (plannedRetry != null) plannedRetry.cancel(false);
                        plannedRetry = null;
                        notBefore = 0;
                    }
                    drain();
                });
    }

    void drain() {
        if (plannedRetry != null || (notBefore != 0 && now() < notBefore)) return;
        for (File file : store.list()) {
            byte[] body = EventStore.read(file);
            long wait = body == null ? 0 : send(body);
            if (wait != 0) {
                pause(wait);
                return;
            }
            failures = 0;
            file.delete();
        }
    }

    /**
     * Returns how long to wait before trying again, or 0 when the server has dealt with it. GIVE_UP
     * means that enough was tried until the app gives a new reason.
     */
    private long send(byte[] body) {
        HttpURLConnection connection = null;
        int status = UNREACHABLE;
        long asked = 0;
        lastTry = now();
        String lost = store.readLost();
        body = withLost(body, lost);
        try {
            connection = (HttpURLConnection) new URL(endpoint).openConnection();
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("X-Bugtrail-Key", key);
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(body);
            }
            status = connection.getResponseCode();
            asked = connection.getHeaderFieldInt("Retry-After", 0) * 1000L;
        } catch (IOException | RuntimeException e) {
            // No network, or an address that makes no sense. Both look the same from here.
            status = UNREACHABLE;
        } finally {
            if (connection != null) connection.disconnect();
        }
        wasUnreachable = status == UNREACHABLE;
        if (status == 429) return Math.min(asked > 0 ? asked : DEFAULT_WAIT_MS, MAX_WAIT_MS);
        // A refusal such as 401 will not change on a retry, so the event is dropped.
        if (status != UNREACHABLE && status < 500) {
            if (status >= 400) store.lose(1);
            else if (lost != null) store.told(Long.parseLong(lost.substring(0, lost.indexOf(' '))));
            return 0;
        }
        int failure = failures++;
        return failure < RETRY_MS.length ? RETRY_MS[failure] : GIVE_UP;
    }

    /** Adds how many events were dropped to a stored body, which is a JSON object. */
    static byte[] withLost(byte[] body, String lost) {
        if (lost == null || body.length == 0 || body[0] != '{') return body;
        int space = lost.indexOf(' ');
        String report =
                "{\"dropped\":{\"count\":"
                        + lost.substring(0, space)
                        + ",\"since\":\""
                        + lost.substring(space + 1)
                        + "\"},";
        byte[] start = report.getBytes(StandardCharsets.US_ASCII);
        byte[] all = Arrays.copyOf(start, start.length + body.length - 1);
        System.arraycopy(body, 1, all, start.length, body.length - 1);
        return all;
    }

    private void pause(long wait) {
        if (wait == GIVE_UP) {
            notBefore = now() + DEFAULT_WAIT_MS;
            return;
        }
        long spread = wait + (long) (wait * 0.2 * ThreadLocalRandom.current().nextDouble());
        notBefore = now() + spread;
        plannedRetry =
                executor.schedule(
                        () -> {
                            plannedRetry = null;
                            drain();
                        },
                        spread,
                        TimeUnit.MILLISECONDS);
    }

    private static long now() {
        return System.nanoTime() / 1_000_000;
    }
}
