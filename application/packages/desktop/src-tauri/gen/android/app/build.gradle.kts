import com.android.build.api.instrumentation.FramesComputationMode
import com.android.build.api.instrumentation.InstrumentationScope
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// Direct-APK builds (VITE_ANDROID_DIST=direct) sign with the dedicated direct-channel
// keystore; Play builds (flag unset) sign with the Play upload keystore. One env var
// drives BOTH the JS build flavor and the signing key, so they can never mismatch.
// The direct channel has no Play App Signing safety net: its key must stay the same
// forever or sideloaded users cannot update in place.
val isDirectBuild = System.getenv("VITE_ANDROID_DIST") == "direct"
val keystoreProperties = Properties().apply {
    val propFile = rootProject.file(if (isDirectBuild) "keystore.direct.properties" else "keystore.properties")
    if (isDirectBuild && !propFile.exists()) {
        throw GradleException("keystore.direct.properties missing - refusing to sign a direct-channel APK with the Play upload key")
    }
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// Read the same Chromium target that Vite compiles the app for.
val webDir = rootProject.layout.projectDirectory.dir("../../../../web")
val chromeTarget = Regex("""\btarget:\s*\[[^\]]*?['"]chrome([0-9]+)['"]""")
    .find(providers.fileContents(webDir.file("vite.config.ts")).asText.get())
    ?.groupValues?.get(1) ?: error("Missing Vite Chromium target")

android {
    // Android 17 is API 37.1: a minor SDK level, platform folder android-37.1.
    // targetSdk stays 36 until Android 17's behavior changes are tested on a phone.
    compileSdk = 37
    compileSdkMinor = 1
    // AGP 9.5 defaults to Build-Tools 36.0.0 and downloads it when it is missing.
    buildToolsVersion = "37.0.0"
    namespace = "app.privacynotes"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "app.privacynotes"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        minSdk = 24
        buildConfigField("int", "MIN_WEBVIEW_MAJOR", chromeTarget)
        targetSdk = 36
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
        // Own storage's native side, as the Cargo feature `own-storage` (Gradle starts before
        // Cargo, so the build passes it twice: ORG_GRADLE_PROJECT_ownStorage=true). The patched
        // notification plugin reads it (no reply box) and the biometric-key plugin's secret sheet
        // refuses to open without it, so a build with only the Cargo feature fails closed.
        resValue("bool", "privacynotes_own_storage", (project.findProperty("ownStorage") != "false").toString())
    }
    signingConfigs {
        create("release") {
            keyAlias = keystoreProperties["keyAlias"] as String?
            keyPassword = keystoreProperties["password"] as String?
            storeFile = keystoreProperties["storeFile"]?.let { file(it) }
            storePassword = keystoreProperties["password"] as String?
        }
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = true
            proguardFiles(
                *fileTree(".") { include("**/*.pro") }
                    .plus(getDefaultProguardFile("proguard-android-optimize.txt"))
                    .toList().toTypedArray()
            )
        }
    }
    // AGP 9 compiles Java for 11 by default; Kotlin below targets 1.8, and the two must match.
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
        // The resValue above (own storage's flag); AGP 9 leaves custom resource values off by default.
        resValues = true
    }
}

androidComponents.onVariants { variant ->
    val strings = tasks.register<WebViewStrings>("generate${variant.name.replaceFirstChar { it.uppercase() }}WebViewStrings") {
        catalogs.from(webDir.dir("src/locales").asFileTree.matching { include("*/common.json", "*/auth.json") })
    }
    variant.sources.res?.addGeneratedSourceDirectory(strings, WebViewStrings::outputDir)
    variant.instrumentation.transformClassesWith(JacksonCompat::class.java, InstrumentationScope.ALL) {}
    variant.instrumentation.setAsmFramesComputationMode(FramesComputationMode.COMPUTE_FRAMES_FOR_INSTRUMENTED_METHODS)
}

// The compilerOptions form, which Kotlin 2 requires.
kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_1_8)
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test:runner:1.5.2")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = "tauri.build.gradle.kts")