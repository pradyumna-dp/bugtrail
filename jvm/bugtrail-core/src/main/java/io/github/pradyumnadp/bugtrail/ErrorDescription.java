package io.github.pradyumnadp.bugtrail;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Turns a Throwable into the "error" of an event. */
final class ErrorDescription {
    private static final int MAX_FRAMES = 50;
    private static final int MAX_CAUSES = 20;
    private static final int MAX_MESSAGE = 4096;
    private static final int MAX_NAME = 200;

    private ErrorDescription() {}

    /**
     * The first cause. Frameworks wrap what an app throws, often in the same exception for every
     * failure, so the outermost one says little and would group unrelated errors together.
     */
    static Throwable rootOf(Throwable thrown) {
        Throwable root = thrown;
        // Causes can form a circle.
        for (int i = 0; i < MAX_CAUSES && root.getCause() != null; i++) root = root.getCause();
        return root;
    }

    static Map<String, Object> describe(Throwable root) {
        Map<String, Object> error = new LinkedHashMap<>();
        error.put("type", cut(root.getClass().getName(), MAX_NAME));
        String message = root.getMessage();
        error.put("message", message == null ? "" : cut(message, MAX_MESSAGE));
        List<Object> frames = new ArrayList<>();
        for (StackTraceElement element : root.getStackTrace()) {
            if (frames.size() == MAX_FRAMES) break;
            Map<String, Object> frame = new LinkedHashMap<>();
            frame.put("function", element.getClassName() + "." + element.getMethodName());
            if (element.getFileName() != null) frame.put("file", element.getFileName());
            // Negative for native code and for unknown lines.
            if (element.getLineNumber() >= 0) frame.put("line", element.getLineNumber());
            frames.add(frame);
        }
        error.put("frames", frames);
        return error;
    }

    static String cut(String text, int length) {
        return text.length() <= length ? text : text.substring(0, length);
    }
}
