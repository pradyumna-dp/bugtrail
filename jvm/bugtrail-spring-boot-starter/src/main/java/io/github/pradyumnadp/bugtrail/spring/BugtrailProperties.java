package io.github.pradyumnadp.bugtrail.spring;

import java.io.File;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** What can be set in application.properties or application.yaml. */
@ConfigurationProperties("bugtrail")
public class BugtrailProperties {
    private String url;
    private String key;
    private String release;
    private String environment;
    private boolean logs = true;
    private boolean uncaught = true;
    private File folder;
    private Map<String, String> tags = new LinkedHashMap<>();

    /** The address of your Bugtrail, such as https://errors.example.com. */
    public String getUrl() {
        return url;
    }

    public void setUrl(String url) {
        this.url = url;
    }

    /** An ingest key that has no web addresses set. */
    public String getKey() {
        return key;
    }

    public void setKey(String key) {
        this.key = key;
    }

    /** The version of your app. By default, the one from the build info. */
    public String getRelease() {
        return release;
    }

    public void setRelease(String release) {
        this.release = release;
    }

    /** Such as "production". By default, the first active profile. */
    public String getEnvironment() {
        return environment;
    }

    public void setEnvironment(String environment) {
        this.environment = environment;
    }

    /** Whether to report what is logged as an error with an exception. */
    public boolean isLogs() {
        return logs;
    }

    public void setLogs(boolean logs) {
        this.logs = logs;
    }

    /** Whether to report what ends a thread. */
    public boolean isUncaught() {
        return uncaught;
    }

    public void setUncaught(boolean uncaught) {
        this.uncaught = uncaught;
    }

    /** Where errors wait until they are sent. */
    public File getFolder() {
        return folder;
    }

    public void setFolder(File folder) {
        this.folder = folder;
    }

    /** Added to every error. */
    public Map<String, String> getTags() {
        return tags;
    }

    public void setTags(Map<String, String> tags) {
        this.tags = tags;
    }
}
