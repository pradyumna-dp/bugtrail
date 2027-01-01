package io.github.pradyumnadp.bugtrail.spring;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.ThrowableProxy;
import ch.qos.logback.core.AppenderBase;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.InitializingBean;

/**
 * Reports what is logged as an error together with an exception. That is how Spring tells about errors
 * that no request waits for, such as in scheduled tasks and message listeners.
 */
class BugtrailLogAppender extends AppenderBase<ILoggingEvent>
        implements InitializingBean, DisposableBean {
    private final Bugtrail bugtrail;

    BugtrailLogAppender(Bugtrail bugtrail) {
        this.bugtrail = bugtrail;
        setName("bugtrail");
    }

    @Override
    public void afterPropertiesSet() {
        // The app may have put another logger in place of Logback.
        if (!(LoggerFactory.getILoggerFactory() instanceof LoggerContext context)) return;
        setContext(context);
        start();
        context.getLogger(Logger.ROOT_LOGGER_NAME).addAppender(this);
    }

    @Override
    public void destroy() {
        if (LoggerFactory.getILoggerFactory() instanceof LoggerContext context) {
            context.getLogger(Logger.ROOT_LOGGER_NAME).detachAppender(this);
        }
        stop();
    }

    @Override
    protected void append(ILoggingEvent event) {
        if (!event.getLevel().isGreaterOrEqual(Level.ERROR)) return;
        if (!(event.getThrowableProxy() instanceof ThrowableProxy proxy)) return;
        Map<String, Object> facts = new LinkedHashMap<>();
        facts.put("logger", event.getLoggerName());
        facts.put("log", event.getFormattedMessage());
        bugtrail.report(proxy.getThrowable(), Collections.emptyMap(), facts);
    }
}
