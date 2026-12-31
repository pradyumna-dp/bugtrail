package io.github.pradyumnadp.bugtrail;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class BugtrailClientTest {
    @Rule public final TemporaryFolder temporary = new TemporaryFolder();

    private final List<JSONObject> received = new CopyOnWriteArrayList<>();
    private final List<JSONObject> bodies = new CopyOnWriteArrayList<>();
    private final List<String> keys = new CopyOnWriteArrayList<>();
    private volatile int status = 202;
    private HttpServer server;
    private String url;
    private File folder;

    @Before
    public void startServer() throws Exception {
        startServer(0);
    }

    private void startServer(int port) throws Exception {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), port), 0);
        server.createContext(
                "/api/v1/events",
                exchange -> {
                    ByteArrayOutputStream body = new ByteArrayOutputStream();
                    byte[] buffer = new byte[4096];
                    InputStream in = exchange.getRequestBody();
                    for (int n = in.read(buffer); n > 0; n = in.read(buffer)) body.write(buffer, 0, n);
                    String text = new String(body.toByteArray(), StandardCharsets.UTF_8);
                    bodies.add(new JSONObject(text));
                    received.add(new JSONObject(text).getJSONArray("events").getJSONObject(0));
                    keys.add(exchange.getRequestHeaders().getFirst("X-Bugtrail-Key"));
                    exchange.sendResponseHeaders(status, -1);
                    exchange.close();
                });
        server.start();
        url = "http://127.0.0.1:" + server.getAddress().getPort() + "/";
        folder = new File(temporary.getRoot(), "events");
    }

    @After
    public void stopServer() {
        server.stop(0);
    }

    private BugtrailClient start(String address) {
        BugtrailOptions options =
                new BugtrailOptions(address, "bt_ingest_x").setRelease("2.4.1").setTag("app", "shop");
        return new BugtrailClient(
                options, "android", folder, "install-1", Collections.singletonMap("sdkInt", 36));
    }

    private int stored() {
        return new EventStore(folder).list().length;
    }

    @Test
    public void sendsACaughtError() throws Exception {
        BugtrailClient client = start(url);
        client.setUser("u1");
        client.captureException(
                new IllegalStateException("Cart \"7\" is\nclosed \ud83d\ude00 \u2028"),
                Collections.singletonMap("feature", "checkout"));
        assertTrue(client.flush(5000));

        assertEquals(1, received.size());
        assertEquals("bt_ingest_x", keys.get(0));
        JSONObject event = received.get(0);
        assertTrue(event.getString("eventId").matches("[0-9a-f-]{36}"));
        assertTrue(event.getString("timestamp").matches("\\d{4}-\\d\\d-\\d\\dT[\\d:]{8}\\.\\d{3}Z"));
        assertEquals("android", event.getString("platform"));
        assertEquals("2.4.1", event.getString("release"));
        assertEquals("u1", event.getString("userId"));
        assertEquals("install-1", event.getString("installId"));
        assertEquals(36, event.getJSONObject("context").getInt("sdkInt"));
        assertEquals("shop", event.getJSONObject("tags").getString("app"));
        assertEquals("checkout", event.getJSONObject("tags").getString("feature"));
        JSONObject error = event.getJSONObject("error");
        assertEquals("java.lang.IllegalStateException", error.getString("type"));
        assertEquals("Cart \"7\" is\nclosed \ud83d\ude00 \u2028", error.getString("message"));
        JSONObject frame = error.getJSONArray("frames").getJSONObject(0);
        assertEquals(getClass().getName() + ".sendsACaughtError", frame.getString("function"));
        assertEquals("BugtrailClientTest.java", frame.getString("file"));
        assertTrue(frame.getInt("line") > 0);
        assertEquals(0, stored());
    }

    @Test
    public void reportsTheFirstCause() throws Exception {
        BugtrailClient client = start(url);
        Exception cause = new NullPointerException();
        client.captureException(
                new RuntimeException("Unable to start activity", new Exception(cause)),
                Collections.emptyMap());
        client.flush(5000);
        JSONObject error = received.get(0).getJSONObject("error");
        assertEquals("java.lang.NullPointerException", error.getString("type"));
        assertEquals("", error.getString("message"));
        assertEquals(
                "java.lang.RuntimeException",
                received.get(0).getJSONObject("context").getString("wrappedBy"));
    }

    @Test
    public void keepsACrashUntilTheNextStart() throws Exception {
        start(url).captureCrash(Thread.currentThread(), new OutOfMemoryError("gone"));
        assertEquals(0, received.size());
        assertEquals(1, stored());

        BugtrailClient next = start(url);
        next.sendWaiting();
        next.flush(5000);
        assertEquals("gone", received.get(0).getJSONObject("error").getString("message"));
        assertTrue(received.get(0).getJSONObject("context").getBoolean("uncaught"));
        assertEquals(0, stored());
    }

    @Test
    public void keepsEventsWhileOffline() throws Exception {
        int port = server.getAddress().getPort();
        server.stop(0);
        BugtrailClient client = start("http://127.0.0.1:" + port);
        client.captureException(new Exception("one"), Collections.emptyMap());
        client.captureException(new Exception("two"), Collections.emptyMap());
        client.flush(5000);
        assertEquals(2, stored());

        // Back online. The app says so, for example because someone opened it again.
        Thread.sleep(2100);
        startServer(port);
        client.sendWaiting();
        client.flush(5000);
        assertEquals(2, received.size());
        assertEquals(0, stored());
    }

    @Test
    public void waitsWhenTheServerFailsOrIsBusy() throws Exception {
        for (int answer : new int[] {503, 429}) {
            received.clear();
            status = answer;
            BugtrailClient client = start(url);
            client.captureException(new Exception("one"), Collections.emptyMap());
            client.captureException(new Exception("two"), Collections.emptyMap());
            client.sendWaiting();
            client.flush(5000);
            assertEquals(1, received.size());
        }
        assertEquals(4, stored());
    }

    @Test
    public void dropsWhatTheServerRefuses() throws Exception {
        status = 401;
        BugtrailClient client = start(url);
        client.captureException(new Exception("one"), Collections.emptyMap());
        client.captureException(new Exception("two"), Collections.emptyMap());
        client.flush(5000);
        assertEquals(2, received.size());
        assertEquals(0, stored());
    }

    @Test
    public void saysOnceHowManyEventsWereLost() throws Exception {
        status = 401;
        BugtrailClient client = start(url);
        client.captureException(new Exception("one"), Collections.emptyMap());
        client.captureException(new Exception("two"), Collections.emptyMap());
        client.flush(5000);
        assertFalse(bodies.get(0).has("dropped"));

        // Also after the app starts again.
        status = 202;
        BugtrailClient next = start(url);
        next.captureException(new Exception("three"), Collections.emptyMap());
        next.captureException(new Exception("four"), Collections.emptyMap());
        next.flush(5000);
        JSONObject dropped = bodies.get(2).getJSONObject("dropped");
        assertEquals(2, dropped.getInt("count"));
        assertTrue(dropped.getString("since").matches("\\d{4}-\\d\\d-\\d\\dT[\\d:]{8}\\.\\d{3}Z"));
        assertEquals("three", received.get(2).getJSONObject("error").getString("message"));
        assertFalse(bodies.get(3).has("dropped"));
    }

    @Test
    public void neverThrows() throws Exception {
        File file = temporary.newFile();
        BugtrailClient client =
                new BugtrailClient(
                        new BugtrailOptions("not a url", "k"),
                        "android",
                        new File(file, "events"),
                        null,
                        Collections.emptyMap());
        client.captureException(null, Collections.emptyMap());
        client.captureException(new Exception(), Collections.emptyMap());
        client.captureCrash(Thread.currentThread(), new Exception());
        assertTrue(client.flush(5000));
    }

    @Test
    public void makesRoomForNewerEvents() throws Exception {
        EventStore store = new EventStore(folder);
        for (int i = 0; i < EventStore.MAX_EVENTS + 5; i++) {
            store.add(String.format("%03d", i), new byte[] {'x'});
        }
        File[] files = store.list();
        assertEquals(EventStore.MAX_EVENTS, files.length);
        assertTrue(files[files.length - 1].getName().endsWith("104.json"));
        assertTrue(store.readLost().startsWith("5 "));

        store.add("large", new byte[(int) EventStore.MAX_BYTES - 10]);
        assertTrue(store.list().length <= 11);
        store.add("too-large", new byte[(int) EventStore.MAX_BYTES + 1]);
        for (File file : store.list()) assertFalse(file.getName().contains("too-large"));
    }

    @Test
    public void copesWithCausesInACircle() {
        Exception a = new Exception("a");
        Exception b = new Exception("b", a);
        a.initCause(b);
        assertTrue(ErrorDescription.rootOf(a) instanceof Exception);
    }
}
