plugins {
    id("com.android.application") version "8.13.2"
    id("org.jetbrains.kotlin.android") version "2.2.21"
}

android {
    namespace = "com.example.shop"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.example.shop"
        minSdk = 23
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"

        // 10.0.2.2 is this computer, as the emulator sees it.
        val url = providers.gradleProperty("bugtrailUrl").getOrElse("http://10.0.2.2:8787")
        val key = providers.gradleProperty("bugtrailKey").getOrElse("")
        buildConfigField("String", "BUGTRAIL_URL", "\"$url\"")
        buildConfigField("String", "BUGTRAIL_KEY", "\"$key\"")
    }
    buildFeatures {
        buildConfig = true
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            // Only so that the example can be installed. A real app needs its own key.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

dependencies {
    implementation("io.github.pradyumna-dp:bugtrail-android:0.1.0")
}
