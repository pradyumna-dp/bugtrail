plugins {
    `java-library`
    id("com.vanniktech.maven.publish")
}

description = "Reports the errors of a Spring Boot app to your own self-hosted Bugtrail, without code. For Spring Boot 3 and 4"

// What the tests run on. It is compiled against the oldest line that is supported, so that it works on both.
val oldest = "3.5.0"
val tested = providers.gradleProperty("springBoot").getOrElse(oldest)

tasks.compileJava {
    options.release = 17
}

dependencies {
    api(project(":bugtrail-core"))
    // Every Spring Boot app brings these itself, in its own version.
    compileOnly(platform("org.springframework.boot:spring-boot-dependencies:$oldest"))
    compileOnly("org.springframework.boot:spring-boot-autoconfigure")
    compileOnly("org.springframework:spring-webmvc")
    compileOnly("jakarta.servlet:jakarta.servlet-api")
    compileOnly("ch.qos.logback:logback-classic")

    testImplementation(platform("org.springframework.boot:spring-boot-dependencies:$tested"))
    testImplementation("org.springframework.boot:spring-boot-starter-web")
    testImplementation("junit:junit:4.13.2")
}
