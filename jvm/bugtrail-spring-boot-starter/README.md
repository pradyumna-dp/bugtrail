# Bugtrail for Spring Boot

Reports the errors of a Spring Boot app to your own [Bugtrail](https://github.com/pradyumna-dp/bugtrail), without writing code. For
Spring Boot 3.5 and 4, on Java 17 or newer.

## Set up

```kotlin
implementation("io.github.pradyumna-dp:bugtrail-spring-boot-starter:0.7.0")
```

With Maven:

```xml
<dependency>
  <groupId>io.github.pradyumna-dp</groupId>
  <artifactId>bugtrail-spring-boot-starter</artifactId>
  <version>0.7.0</version>
</dependency>
```

Then in `application.yaml`, with an ingest key that has no web addresses set:

```yaml
bugtrail:
  url: https://errors.example.com
  key: bt_ingest_…
```

That is all. To see it work, throw an exception in a controller and open its page.

## What is reported

- **Requests** that end in an error nobody dealt with, or that an `@ExceptionHandler` answered with a status of 500 or more. "Not
  found" and "bad request" are left out. The method, the path and the route come with it, and never the query.
- **Errors in the log** that have an exception, such as `log.error("Nightly job failed", e)`. Spring logs those of scheduled tasks
  and message listeners this way. Needs Logback, which Spring Boot uses by default.
- **Threads** that end because of an error.

One error is reported once, also when it passes several of these. What you catch yourself, you can report:

```java
@Service
class Orders {
    private final Bugtrail bugtrail; // io.github.pradyumnadp.bugtrail.spring.Bugtrail

    Orders(Bugtrail bugtrail) {
        this.bugtrail = bugtrail;
    }

    void send(Order order) {
        try {
            shipping.send(order);
        } catch (ShippingException e) {
            bugtrail.captureException(e, Map.of("feature", "shipping"));
        }
    }
}
```

## Settings

| Property               | What it is                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| `bugtrail.url`, `key`  | Where to report. Without them, nothing happens                                                            |
| `bugtrail.release`     | The version of your app. By default the one from the build info, which `springBoot { buildInfo() }` makes |
| `bugtrail.environment` | By default the first active profile                                                                       |
| `bugtrail.tags.*`      | Added to every error                                                                                      |
| `bugtrail.enabled`     | `false` turns everything off, such as in tests                                                            |
| `bugtrail.logs`        | `false` leaves the log out                                                                                |
| `bugtrail.uncaught`    | `false` leaves threads out                                                                                |
| `bugtrail.folder`      | Where errors wait until they are sent, up to 100. By default a folder in the system's temporary one       |

Errors are sent in the background, and again later when Bugtrail cannot be reached. It is for apps with Spring MVC; of one with
WebFlux, only what is in the log is reported.
