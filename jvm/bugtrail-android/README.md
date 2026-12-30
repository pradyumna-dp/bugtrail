<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-android</h1>

<p><strong>Crashes from your users’ phones, in your own error tracker.</strong></p>

<p>
<a href="https://central.sonatype.com/artifact/io.github.pradyumna-dp/bugtrail-android"><img src="https://img.shields.io/maven-central/v/io.github.pradyumna-dp/bugtrail-android?color=2c5bf2" alt="Version on Maven Central"></a>
<img src="https://img.shields.io/badge/Android-6%2B-3ddc84" alt="Android 6 and newer">
<a href="https://github.com/pradyumna-dp/bugtrail/blob/main/LICENSE"><img src="https://img.shields.io/badge/licence-Apache%202.0-green" alt="Licence: Apache 2.0"></a>
</p>

<p>
<a href="https://github.com/pradyumna-dp/bugtrail#readme">What is Bugtrail?</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#get-started">Get started</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#packages">All packages</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail/issues">Report a problem</a>
</p>

</div>

> Part of [Bugtrail](https://github.com/pradyumna-dp/bugtrail), open-source error tracking that runs in your own cloud. Your errors stay with you.

- **Crashes are kept** on the device and sent at the next start.
- **Works offline,** and adds no other libraries.
- **Readable with R8:** upload the mapping and see your own classes and lines.
- **Kotlin or Java,** Android 6 and newer.

## Set up

```kotlin
implementation("io.github.pradyumna-dp:bugtrail-android:0.2.0")
```

```kotlin
class ShopApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Bugtrail.init(
            this,
            BugtrailOptions("https://errors.example.com", "bt_ingest_…").setEnvironment("production"),
        )
    }
}
```

Use an ingest key that has no web addresses set. Remember `android:name=".ShopApp"` in the manifest. The release is
your app's version name unless you set another one.

Report an error you caught yourself, and say who was affected:

```kotlin
Bugtrail.captureException(error, mapOf("feature" to "checkout"))
Bugtrail.setUser("u-1882")
```

`Bugtrail.getInstallId()` gives the random ID sent with this installation's errors. When someone asks you to delete
their data and you set no user ID, delete by this ID under Settings > Delete data.

Anyone can take the key out of your app. To stop it being reused by accident or without effort, give the app its own
ingest key and set its package name on it, under Settings > Keys.

## What to expect

- A crash is stored on the device and sent when the app next starts. Other error reporters still see it.
- Up to 100 events or 1 MB wait while the device is offline. After that, new ones replace the oldest.
- The first cause of an exception is reported, because frameworks often wrap everything in the same one.
- Native crashes and "app not responding" are not reported yet.
- **With R8, upload the mapping** to see your own names and lines. See below.

## Readable stack traces with R8

This is optional. A release build made with R8 reports short names such as `a.b.onClick`. R8 writes what they stand
for to `app/build/outputs/mapping/release/mapping.txt`. Upload it after each release build, from the folder of your
Bugtrail install:

```sh
npx bugtrail mappings upload path/to/mapping.txt --release 1.0.0 --remote
```

- `--release` has to be the same as in the app's events: your `versionName`, unless you set a release yourself.
- Build the same release twice and the names can differ, so give each published build its own version.
- New crashes are translated as they arrive; earlier ones stay as they were.
- A very large mapping takes more processing per crash. Cloudflare's free plan allows little of it, so if events
  go missing there, look at the Worker's logs for "exceeded CPU time limit".
- `sourcemaps list` and `sourcemaps delete <release>` cover mappings too. An unused one expires with its issues.

## Privacy

An event holds the error, the Android version, the device model, your app's version and a random ID for the
installation, which is not made from anything about the device. In Google Play's data safety form, declare "Crash logs"
and "Device or other IDs".
