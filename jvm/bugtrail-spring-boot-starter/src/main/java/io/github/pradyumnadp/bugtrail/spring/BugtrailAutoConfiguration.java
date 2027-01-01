package io.github.pradyumnadp.bugtrail.spring;

import io.github.pradyumnadp.bugtrail.BugtrailClient;
import io.github.pradyumnadp.bugtrail.BugtrailOptions;
import java.io.File;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.info.BuildProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

/** Starts reporting once {@code bugtrail.url} and {@code bugtrail.key} are set. */
@AutoConfiguration
@ConditionalOnProperty(prefix = "bugtrail", name = {"url", "key"})
@EnableConfigurationProperties(BugtrailProperties.class)
public class BugtrailAutoConfiguration {
    private static final long FLUSH_MS = 5_000;

    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(prefix = "bugtrail", name = "enabled", matchIfMissing = true)
    Bugtrail bugtrail(
            BugtrailProperties properties, Environment environment, ObjectProvider<BuildProperties> build) {
        BugtrailOptions options = new BugtrailOptions(properties.getUrl(), properties.getKey());
        BuildProperties info = build.getIfAvailable();
        String release = properties.getRelease();
        options.setRelease(release != null || info == null ? release : info.getVersion());
        String[] profiles = environment.getActiveProfiles();
        String stage = properties.getEnvironment();
        options.setEnvironment(stage != null || profiles.length == 0 ? stage : profiles[0]);
        properties.getTags().forEach(options::setTag);

        String name = environment.getProperty("spring.application.name", "app");
        Map<String, Object> facts = new LinkedHashMap<>();
        facts.put("service", name);
        facts.put("runtime", "java " + Runtime.version().feature());
        facts.put("os", System.getProperty("os.name"));

        File folder = properties.getFolder();
        if (folder == null) {
            String safe = name.replaceAll("[^A-Za-z0-9_-]", "_");
            // Another project gets its own, so that no error goes to the wrong one.
            String project = Integer.toHexString((properties.getUrl() + properties.getKey()).hashCode());
            folder = new File(System.getProperty("java.io.tmpdir"), "bugtrail-" + safe + "-" + project);
        }
        return new Bugtrail(new BugtrailClient(options, "java", folder, null, facts));
    }

    /** Sends what waited at the start, and at the end what still waits. */
    @Bean
    @ConditionalOnProperty(prefix = "bugtrail", name = "enabled", matchIfMissing = true)
    BugtrailLifecycle bugtrailLifecycle(Bugtrail bugtrail, BugtrailProperties properties) {
        return new BugtrailLifecycle(bugtrail, properties.isUncaught());
    }

    static class BugtrailLifecycle implements DisposableBean {
        private final Bugtrail bugtrail;
        private final Thread.UncaughtExceptionHandler before = Thread.getDefaultUncaughtExceptionHandler();
        private final Thread.UncaughtExceptionHandler own;

        BugtrailLifecycle(Bugtrail bugtrail, boolean uncaught) {
            this.bugtrail = bugtrail;
            own = uncaught ? this::uncaught : null;
            if (own != null) Thread.setDefaultUncaughtExceptionHandler(own);
            bugtrail.sendWaiting();
        }

        private void uncaught(Thread thread, Throwable error) {
            try {
                bugtrail.reportCrash(thread, error);
            } catch (Throwable e) {
                // Out of memory, for example. What follows must still happen.
            }
            if (before != null) {
                before.uncaughtException(thread, error);
            } else {
                // What Java does by itself without a handler.
                System.err.print("Exception in thread \"" + thread.getName() + "\" ");
                error.printStackTrace();
            }
        }

        @Override
        public void destroy() {
            // Something else may have taken over since.
            if (own != null && Thread.getDefaultUncaughtExceptionHandler() == own) {
                Thread.setDefaultUncaughtExceptionHandler(before);
            }
            bugtrail.flush(FLUSH_MS);
        }
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
    @ConditionalOnClass(name = "org.springframework.web.servlet.HandlerExceptionResolver")
    @ConditionalOnProperty(prefix = "bugtrail", name = "enabled", matchIfMissing = true)
    static class Web {
        @Bean
        BugtrailRequestFilter bugtrailRequestFilter(Bugtrail bugtrail) {
            return new BugtrailRequestFilter(bugtrail);
        }

        @Bean
        BugtrailRequestFilter.Listener bugtrailExceptionListener() {
            return new BugtrailRequestFilter.Listener();
        }
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnClass(name = "ch.qos.logback.classic.LoggerContext")
    @ConditionalOnProperty(prefix = "bugtrail", name = "logs", matchIfMissing = true)
    static class Logs {
        @Bean
        @ConditionalOnProperty(prefix = "bugtrail", name = "enabled", matchIfMissing = true)
        BugtrailLogAppender bugtrailLogAppender(Bugtrail bugtrail) {
            return new BugtrailLogAppender(bugtrail);
        }
    }
}
