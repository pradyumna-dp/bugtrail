package com.example.shop;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.sun.net.httpserver.HttpServer;
import io.github.pradyumnadp.bugtrail.spring.Bugtrail;
import java.io.File;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Predicate;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.slf4j.LoggerFactory;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Runs a real app against a stand-in for Bugtrail. */
public class StarterTest {
    @Rule public final TemporaryFolder folder = new TemporaryFolder();

    private final List<String> events = new CopyOnWriteArrayList<>();
    private HttpServer bugtrail;
    private ConfigurableApplicationContext app;

    @Before
    public void startBugtrail() throws Exception {
        bugtrail = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        bugtrail.createContext(
                "/api/v1/events",
                exchange -> {
                    String key = exchange.getRequestHeaders().getFirst("x-bugtrail-key");
                    byte[] body = exchange.getRequestBody().readAllBytes();
                    events.add(key + " " + new String(body, StandardCharsets.UTF_8));
                    byte[] answer = "{\"accepted\":1,\"rejected\":[]}".getBytes(StandardCharsets.UTF_8);
                    exchange.sendResponseHeaders(202, answer.length);
                    exchange.getResponseBody().write(answer);
                    exchange.close();
                });
        bugtrail.start();
    }

    @After
    public void stop() {
        if (app != null) app.close();
        bugtrail.stop(0);
    }

    private void startApp(String... more) throws Exception {
        File waiting = folder.newFolder();
        String[] args = {
            "--server.port=0",
            "--spring.application.name=shop",
            "--spring.profiles.active=staging",
            "--spring.main.banner-mode=off",
            "--bugtrail.url=http://127.0.0.1:" + bugtrail.getAddress().getPort(),
            "--bugtrail.key=bt_ingest_test",
            "--bugtrail.release=1.4.0",
            "--bugtrail.tags.region=eu",
            "--bugtrail.folder=" + waiting.getAbsolutePath(),
        };
        String[] all = new String[args.length + more.length];
        System.arraycopy(args, 0, all, 0, args.length);
        System.arraycopy(more, 0, all, args.length, more.length);
        app = SpringApplication.run(Shop.class, all);
    }

    private int get(String path) throws Exception {
        String port = app.getEnvironment().getProperty("local.server.port");
        HttpRequest request =
                HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).build();
        return HttpClient.newHttpClient()
                .send(request, HttpResponse.BodyHandlers.discarding())
                .statusCode();
    }

    private String waitFor(Predicate<String> wanted) throws Exception {
        for (int i = 0; i < 150; i++) {
            for (String event : events) if (wanted.test(event)) return event;
            Thread.sleep(100);
        }
        throw new AssertionError("It did not arrive. These did: " + events);
    }

    private static void assertHas(String event, String... parts) {
        for (String part : parts) assertTrue(part + " is missing in " + event, event.contains(part));
    }

    @Test
    public void reportsAnUnhandledErrorWithItsRequest() throws Exception {
        startApp();
        assertEquals(500, get("/orders/17?token=abc"));
        String event = waitFor(text -> text.contains("no order 17"));
        assertHas(
                event,
                "bt_ingest_test ",
                "\"platform\":\"java\"",
                "\"release\":\"1.4.0\"",
                "\"environment\":\"staging\"",
                "\"type\":\"java.lang.IllegalStateException\"",
                "StarterTest$Shop.order",
                "\"method\":\"GET\"",
                "\"path\":\"/orders/17\"",
                "\"route\":\"/orders/{id}\"",
                "\"service\":\"shop\"",
                "\"region\":\"eu\"");
        assertFalse(event.contains("token"));
        // The server also writes it to the log.
        Thread.sleep(2500);
        assertEquals(1, events.size());
    }

    @Test
    public void tellsFaultsOfTheAppFromOthers() throws Exception {
        startApp();
        assertEquals(404, get("/nothing"));
        assertEquals(404, get("/gone"));
        assertEquals(400, get("/handled/400"));
        assertEquals(503, get("/handled/503"));
        assertEquals(500, get("/later"));
        waitFor(text -> text.contains("handled as 503"));
        waitFor(text -> text.contains("failed later"));
        assertEquals(2, events.size());
    }

    @Test
    public void reportsWhatNoRequestWaitsFor() throws Exception {
        startApp();
        LoggerFactory.getLogger("jobs").error("Nightly job failed", new RuntimeException("no stock"));
        LoggerFactory.getLogger("jobs").warn("Only a warning", new RuntimeException("fine"));
        assertHas(waitFor(text -> text.contains("no stock")), "\"log\":\"Nightly job failed\"");

        Thread thread =
                new Thread(
                        () -> {
                            throw new IllegalArgumentException("thread over");
                        });
        thread.start();
        thread.join();
        assertHas(waitFor(text -> text.contains("thread over")), "\"uncaught\":true");

        app.getBean(Bugtrail.class)
                .captureException(new RuntimeException("dealt with"), Map.of("feature", "orders"));
        assertHas(waitFor(text -> text.contains("dealt with")), "\"feature\":\"orders\"");
        assertFalse(events.toString().contains("fine"));
    }

    @Test
    public void staysAwayWhenItIsOffOrHasNoAddress() throws Exception {
        startApp("--bugtrail.enabled=false");
        assertEquals(500, get("/orders/17"));
        assertEquals(0, app.getBeanNamesForType(Bugtrail.class).length);
        app.close();
        app = SpringApplication.run(Shop.class, "--server.port=0", "--spring.main.banner-mode=off");
        assertEquals(0, app.getBeanNamesForType(Bugtrail.class).length);
        assertEquals(500, get("/orders/17"));
        Thread.sleep(500);
        assertTrue(events.isEmpty());
    }

    @SpringBootApplication
    @RestController
    static class Shop {
        static class Refused extends RuntimeException {
            final int status;

            Refused(int status) {
                super("handled as " + status);
                this.status = status;
            }
        }

        @GetMapping("/orders/{id}")
        String order(@PathVariable("id") String id) {
            throw new IllegalStateException("no order " + id);
        }

        @GetMapping("/gone")
        String gone() {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "gone");
        }

        @GetMapping("/handled/{status}")
        String handled(@PathVariable("status") int status) {
            throw new Refused(status);
        }

        @GetMapping("/later")
        Callable<String> later() {
            return () -> {
                throw new IllegalStateException("failed later");
            };
        }

        @ExceptionHandler(Refused.class)
        ResponseEntity<String> refused(Refused error) {
            return ResponseEntity.status(error.status).body("sorry");
        }
    }
}
