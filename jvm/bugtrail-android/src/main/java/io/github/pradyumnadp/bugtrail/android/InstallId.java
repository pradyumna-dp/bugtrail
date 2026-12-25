package io.github.pradyumnadp.bugtrail.android;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/**
 * A random ID for this installation, to count how many people an issue affects. It says nothing about
 * the device, and a new installation gets a new one.
 */
final class InstallId {
    private static final int LENGTH = 36;

    private InstallId() {}

    static String read(File folder) {
        File file = new File(folder, "install-id");
        byte[] saved = new byte[LENGTH];
        try (InputStream in = new FileInputStream(file)) {
            if (in.read(saved) == LENGTH) return new String(saved, StandardCharsets.US_ASCII);
        } catch (IOException e) {
            // The first start.
        }
        String created = UUID.randomUUID().toString();
        if (!folder.isDirectory() && !folder.mkdirs()) return created;
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(created.getBytes(StandardCharsets.US_ASCII));
        } catch (IOException e) {
            // The next start makes another one.
        }
        return created;
    }
}
