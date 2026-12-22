plugins {
    id("com.android.library")
    `maven-publish`
}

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
    publishing {
        singleVariant("release") {
            withSourcesJar()
        }
    }
}

dependencies {
    api(project(":bugtrail-core"))
}

publishing {
    publications {
        register<MavenPublication>("release") {
            afterEvaluate { from(components["release"]) }
            pom {
                name = "bugtrail-android"
                description = "Bugtrail error reporting for Android apps"
                url = "https://github.com/pradyumna-dp/bugtrail"
                licenses {
                    license {
                        name = "MIT"
                        url = "https://opensource.org/license/mit"
                    }
                }
                developers {
                    developer { id = "pradyumna-dp" }
                }
                scm { url = "https://github.com/pradyumna-dp/bugtrail" }
            }
        }
    }
}
