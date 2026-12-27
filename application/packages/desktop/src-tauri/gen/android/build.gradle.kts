buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        classpath("com.android.tools.build:gradle:9.5.0")
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.4.21")
    }
}

allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

// The Tauri crates' Android modules (and our two plugins) set their own compileSdk,
// today 36, and take AGP's default Build-Tools. finalizeDsl runs after their build
// scripts, so every library uses the app's platform and Build-Tools, and the SDK
// needs one of each, not one per crate.
subprojects {
    // Upgrade Tauri's Jackson (2.15.3) and Health Connect's Guava (31.1-android)
    // across all Android subprojects to close runtime APK advisories while
    // leaving AGP's JRE lint-tool Guava untouched.
    configurations.configureEach {
        resolutionStrategy.eachDependency {
            if (requested.group == "com.fasterxml.jackson.core" ||
                requested.group == "com.fasterxml.jackson.datatype" ||
                (requested.group == "com.fasterxml.jackson" && requested.name == "jackson-bom")
            ) {
                useVersion("2.18.13")
                because("Close runtime Jackson advisories in Tauri Android dependencies")
            } else if (requested.group == "com.google.guava" &&
                requested.name == "guava" &&
                requested.version?.endsWith("-android") == true
            ) {
                useVersion("33.8.0-android")
                because("Close runtime Guava advisories in Health Connect dependencies")
            }
        }
    }
    pluginManager.withPlugin("com.android.library") {
        extensions.configure<com.android.build.api.variant.LibraryAndroidComponentsExtension> {
            finalizeDsl {
                it.compileSdk = 37
                it.compileSdkMinor = 1
                it.buildToolsVersion = "37.0.0"
            }
        }
    }
}

tasks.register("clean").configure {
    delete("build")
}

