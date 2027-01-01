package io.github.pradyumnadp.bugtrail.spring;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.core.Ordered;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.HandlerExceptionResolver;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.ModelAndView;

/**
 * Reports errors that no one dealt with, and those that an exception handler answered with a status of
 * 500 or more. What becomes "not found" or "bad request" is no fault of the app.
 */
class BugtrailRequestFilter extends OncePerRequestFilter implements Ordered {
    private static final String SEEN = BugtrailRequestFilter.class.getName() + ".SEEN";

    private final Bugtrail bugtrail;

    BugtrailRequestFilter(Bugtrail bugtrail) {
        this.bugtrail = bugtrail;
    }

    /** Outside of all others, such as those of Spring Security, whose errors count too. */
    @Override
    public int getOrder() {
        return Ordered.HIGHEST_PRECEDENCE + 10;
    }

    /** An asynchronous request ends in a second pass. */
    @Override
    protected boolean shouldNotFilterAsyncDispatch() {
        return false;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        try {
            chain.doFilter(request, response);
        } catch (Throwable error) {
            if (!isGone(error)) report(request, error);
            throw error;
        }
        Object seen = request.getAttribute(SEEN);
        if (seen instanceof Throwable error && response.getStatus() >= 500 && !isGone(error)) {
            report(request, error);
        }
    }

    private void report(HttpServletRequest request, Throwable error) {
        Map<String, Object> facts = new LinkedHashMap<>();
        facts.put("method", request.getMethod());
        // Without the query, which often holds something private.
        facts.put("path", request.getRequestURI());
        Object route = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        if (route != null) facts.put("route", route.toString());
        bugtrail.report(error, Collections.emptyMap(), facts);
    }

    /** The person closed the page before the answer was there. */
    private static boolean isGone(Throwable error) {
        for (Throwable one = error; one != null && one.getCause() != one; one = one.getCause()) {
            String name = one.getClass().getSimpleName();
            if (name.equals("ClientAbortException") || name.equals("AsyncRequestNotUsableException")) {
                return true;
            }
        }
        return false;
    }

    /** Hears of every error first, and leaves it to the handlers of the app. */
    static class Listener implements HandlerExceptionResolver, Ordered {
        @Override
        public int getOrder() {
            return Ordered.HIGHEST_PRECEDENCE;
        }

        @Override
        public ModelAndView resolveException(
                HttpServletRequest request, HttpServletResponse response, Object handler, Exception error) {
            request.setAttribute(SEEN, error);
            return null;
        }
    }
}
