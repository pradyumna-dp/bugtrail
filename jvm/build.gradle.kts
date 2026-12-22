plugins {
    id("com.android.library") version "8.13.2" apply false
    id("com.android.lint") version "8.13.2" apply false
}

subprojects {
    group = "io.github.pradyumna-dp"
    // Keep this the same as the version of the npm packages.
    version = "0.1.0"
}
