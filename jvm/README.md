# Bugtrail for the JVM

| Module                                                       | What it does                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------------- |
| [bugtrail-android](bugtrail-android)                         | Reports crashes and caught errors from Android apps            |
| [bugtrail-spring-boot-starter](bugtrail-spring-boot-starter) | Reports errors from Spring Boot apps                           |
| [bugtrail-core](bugtrail-core)                               | The event format, storing and sending. Java 8, no dependencies |

All are on [Maven Central](https://central.sonatype.com/namespace/io.github.pradyumna-dp). An app needs only
`bugtrail-android` or `bugtrail-spring-boot-starter`, which bring `bugtrail-core` with them.

## Develop

You need JDK 17 or newer and the Android SDK, with `ANDROID_HOME` pointing to it.

```sh
./gradlew check                  # tests, and lint against the oldest supported Android version
./gradlew publishToMavenLocal    # to try it in an app on this computer
```

[examples/android](../examples/android) is an app that uses the modules from this folder.

If Gradle stops with "Unable to establish loopback connection" on Windows, Java cannot use your temp folder. Set
`JAVA_TOOL_OPTIONS=-Djdk.net.unixdomain.tmpdir=C:/some/short/folder`.
