import com.vanniktech.maven.publish.MavenPublishBaseExtension

plugins {
    id("com.android.library") version "8.13.2" apply false
    id("com.android.lint") version "8.13.2" apply false
    id("com.vanniktech.maven.publish") version "0.37.0" apply false
}

subprojects {
    group = "io.github.pradyumna-dp"
    // Keep this the same as the version of the npm packages.
    version = "0.4.0"

    plugins.withId("com.vanniktech.maven.publish") {
        configure<MavenPublishBaseExtension> {
            publishToMavenCentral()
            // Maven Central needs signatures. Copies on this computer and in CI do not.
            if (providers.gradleProperty("signingInMemoryKey").isPresent) signAllPublications()
            pom {
                name = project.name
                description = provider { project.description }
                url = "https://github.com/pradyumna-dp/bugtrail/tree/main/jvm/${project.name}"
                licenses {
                    license {
                        name = "Apache-2.0"
                        url = "https://www.apache.org/licenses/LICENSE-2.0.txt"
                    }
                }
                developers {
                    developer {
                        id = "pradyumna-dp"
                        name = "Pradyumna DP"
                        url = "https://github.com/pradyumna-dp"
                    }
                }
                scm {
                    url = "https://github.com/pradyumna-dp/bugtrail"
                    connection = "scm:git:https://github.com/pradyumna-dp/bugtrail.git"
                }
            }
        }
    }
}
