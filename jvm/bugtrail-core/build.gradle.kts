plugins {
    `java-library`
    id("com.vanniktech.maven.publish")
    // Lets the lint of bugtrail-android check this code against old Android versions.
    id("com.android.lint")
}

description = "The event format, offline storage and sending shared by the Bugtrail SDKs for Android and the JVM. Installed for you with bugtrail-android"

tasks.compileJava {
    // The oldest Android versions Bugtrail supports know Java 8 only.
    options.release = 8
    options.compilerArgs.addAll(listOf("-Xlint:all", "-Xlint:-options", "-Xlint:-serial", "-Werror"))
}

lint {
    warningsAsErrors = true
    // Says that newer versions exist, which would fail builds at random.
    disable += listOf("NewerVersionAvailable", "GradleDependency")
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20261213")
}
