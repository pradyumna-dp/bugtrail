package io.github.pradyumnadp.bugtrail;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Locale;

/**
 * Events waiting to be sent, one file each, so they survive a crash and a device without a network.
 * The oldest ones make room when it is full.
 */
final class EventStore {
    static final int MAX_EVENTS = 100;
    static final long MAX_BYTES = 1_000_000;
    private static final String DONE = ".json";
    private static final String LOST = "lost";

    private final File folder;

    EventStore(File folder) {
        this.folder = folder;
    }

    synchronized void add(String eventId, byte[] body) throws IOException {
        if (body.length > MAX_BYTES) {
            lose(1);
            return;
        }
        if (!folder.isDirectory() && !folder.mkdirs() && !folder.isDirectory()) {
            throw new IOException("Cannot create " + folder);
        }
        makeRoom(body.length);
        // The time comes first, so names sort from old to new.
        String name = String.format(Locale.ROOT, "%015d-%s", System.currentTimeMillis(), eventId);
        File unfinished = new File(folder, name + ".tmp");
        try (OutputStream out = new FileOutputStream(unfinished)) {
            out.write(body);
        }
        // Renamed when complete, so half an event is never sent.
        if (!unfinished.renameTo(new File(folder, name + DONE))) {
            unfinished.delete();
            throw new IOException("Cannot store " + name);
        }
    }

    private void makeRoom(long bytes) {
        File[] files = list();
        long total = bytes;
        for (File file : files) total += file.length();
        for (int i = 0; i < files.length; i++) {
            if (files.length - i < MAX_EVENTS && total <= MAX_BYTES) return;
            total -= files[i].length();
            if (files[i].delete()) lose(1);
        }
    }

    /** Counts events that will never arrive, until a send that works can say so. */
    synchronized void lose(int count) {
        String known = readLost();
        long before = known == null ? 0 : Long.parseLong(known.substring(0, known.indexOf(' ')));
        String since = known == null ? BugtrailClient.timestamp() : known.substring(known.indexOf(' ') + 1);
        writeLost(before + count, since);
    }

    /** Forgets events that the server has been told about. More may have been lost since. */
    synchronized void told(long count) {
        String known = readLost();
        if (known == null) return;
        long left = Long.parseLong(known.substring(0, known.indexOf(' '))) - count;
        writeLost(left, known.substring(known.indexOf(' ') + 1));
    }

    /** The count, a space and the time of the first one, or null when nothing was lost. */
    synchronized String readLost() {
        byte[] saved = read(new File(folder, LOST));
        if (saved == null) return null;
        String text = new String(saved, StandardCharsets.US_ASCII);
        return text.matches("[1-9]\\d{0,9} [\\dT:.Z-]+") ? text : null;
    }

    private void writeLost(long count, String since) {
        File file = new File(folder, LOST);
        if (count <= 0) {
            file.delete();
            return;
        }
        try (OutputStream out = new FileOutputStream(file)) {
            out.write((count + " " + since).getBytes(StandardCharsets.US_ASCII));
        } catch (IOException e) {
            // Only a statistic.
        }
    }

    /** From old to new. */
    synchronized File[] list() {
        File[] files = folder.listFiles((dir, name) -> name.endsWith(DONE));
        if (files == null) return new File[0];
        Arrays.sort(files);
        return files;
    }

    /** Returns null when the file is gone, because newer events took its place. */
    static byte[] read(File file) {
        try (InputStream in = new FileInputStream(file)) {
            byte[] body = new byte[(int) file.length()];
            int length = 0;
            while (length < body.length) {
                int read = in.read(body, length, body.length - length);
                if (read < 0) break;
                length += read;
            }
            return length == body.length && length > 0 ? body : null;
        } catch (IOException e) {
            return null;
        }
    }
}
