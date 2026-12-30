plugins {
    id("com.android.library")
    id("com.vanniktech.maven.publish")
}

description = "Crash and error reporting for Android apps, sent to your own self-hosted Bugtrail. Keeps crashes while offline and adds no other libraries"

android {
    namespace = "io.github.pradyumnadp.bugtrail.android"
    compileSdk = 36

    defaultConfig {
        minSdk = 23
        consumerProguardFiles("consumer-rules.pro")
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    lint {
        warningsAsErrors = true
        // Says that newer versions exist, which would fail builds at random.
        disable += listOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion", "OldTargetApi")
        // The shared code has to work on the oldest Android version too.
        checkDependencies = true
    }
}

dependencies {
    api(project(":bugtrail-core"))
}
