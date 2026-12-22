plugins {
    `java-library`
    `maven-publish`
    // Lets the lint of bugtrail-android check this code against old Android versions.
    id("com.android.lint")
}

java {
    withSourcesJar()
    withJavadocJar()
}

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
    testImplementation("org.json:json:20250517")
}

publishing {
    publications {
        register<MavenPublication>("release") {
            afterEvaluate { from(components["java"]) }
            pom {
                name = "bugtrail-core"
                description = "Shared by the Bugtrail SDKs for the JVM and Android"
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
