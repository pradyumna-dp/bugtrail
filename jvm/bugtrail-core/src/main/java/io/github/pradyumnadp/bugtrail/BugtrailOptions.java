package io.github.pradyumnadp.bugtrail;

import java.util.LinkedHashMap;
import java.util.Map;

/** Where to send errors, and what to say about this app. */
public final class BugtrailOptions {
    final String url;
    final String key;
    String release;
    String environment;
    final Map<String, String> tags = new LinkedHashMap<>();

    /**
     * @param url the Bugtrail API URL, such as https://errors.example.com
     * @param key an ingest key, which may ship inside an app; never a read key
     */
    public BugtrailOptions(String url, String key) {
        if (url == null || key == null) throw new IllegalArgumentException("url and key are needed");
        this.url = url.replaceAll("/+$", "");
        this.key = key;
    }

    /** The version of your app. On Android this is the version name unless you set it. */
    public BugtrailOptions setRelease(String release) {
        this.release = release;
        return this;
    }

    public String getRelease() {
        return release;
    }

    /** Such as "production" or "staging". */
    public BugtrailOptions setEnvironment(String environment) {
        this.environment = environment;
        return this;
    }

    /** Added to every event. */
    public BugtrailOptions setTag(String name, String value) {
        tags.put(name, value);
        return this;
    }
}
