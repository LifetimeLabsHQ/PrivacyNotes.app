plugins {
    `kotlin-dsl`
}

gradlePlugin {
    plugins {
        create("pluginsForCoolKids") {
            id = "rust"
            implementationClass = "RustPlugin"
        }
    }
}

repositories {
    google()
    mavenCentral()
}

// Align AGP 9.5's transitive kotlin-gradle-plugin (2.2.10) with root build.gradle.kts (2.4.21)
// so buildSrc does not shadow the root Kotlin plugin or pull vulnerable 2.2.10 artifacts.
configurations.configureEach {
    resolutionStrategy.eachDependency {
        if (requested.group == "org.jetbrains.kotlin" &&
            requested.name.startsWith("kotlin-gradle-plugin") &&
            requested.version == "2.2.10"
        ) {
            useVersion("2.4.21")
            because("Match root build.gradle.kts kotlin-gradle-plugin 2.4.21")
        }
    }
}

dependencies {
    compileOnly(gradleApi())
    implementation("com.android.tools.build:gradle:9.5.0")
    implementation("org.jetbrains.kotlin:kotlin-gradle-plugin:2.4.21")
}

