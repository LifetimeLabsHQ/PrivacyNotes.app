import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

// Health Connect SDK, permissions, and rationale activities are enabled by
// default; set PN_ENABLE_HEALTH_SYNC=0 to compile the zero-dep stub instead.
val enableHealthSync = System.getenv("PN_ENABLE_HEALTH_SYNC") != "0"

android {
    namespace = "app.privacynotes.healthsync"
    compileSdk = 37
    compileSdkMinor = 1

    defaultConfig {
        minSdk = 24
        consumerProguardFiles("consumer-rules.pro")
    }

    sourceSets {
        getByName("main") {
            manifest.srcFile(
                if (enableHealthSync) "src/enabled/AndroidManifest.xml"
                else "src/main/AndroidManifest.xml"
            )
            java.srcDir(if (enableHealthSync) "src/enabled/java" else "src/disabled/java")
            if (enableHealthSync) {
                res.srcDir("src/enabled/res")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_1_8)
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation(project(":tauri-android"))

    if (enableHealthSync) {
        implementation(project(":tauri-plugin-biometric-key"))
        implementation("androidx.health.connect:connect-client:1.1.0")
        implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    }

    testImplementation("junit:junit:4.13.2")
}
