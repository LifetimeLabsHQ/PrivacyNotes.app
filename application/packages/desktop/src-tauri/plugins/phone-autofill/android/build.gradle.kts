import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

// AutofillService and CredentialProviderService are enabled by default;
// set PN_ENABLE_PHONE_AUTOFILL=0 to disable them in the merged manifest.
val enablePhoneAutofill = System.getenv("PN_ENABLE_PHONE_AUTOFILL") != "0"

android {
    namespace = "app.privacynotes.phoneautofill"
    compileSdk = 37
    compileSdkMinor = 1
    sourceSets["main"].resources.srcDir("../../../ios-autofill/Core/Sources/PhoneAutofillCore/Resources")

    defaultConfig {
        minSdk = 24
        consumerProguardFiles("consumer-rules.pro")
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        resValue("bool", "pn_autofill_flag", enablePhoneAutofill.toString())
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }

    buildFeatures {
        resValues = true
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
    implementation("androidx.appcompat:appcompat:1.6.0")
    implementation("androidx.biometric:biometric:1.1.0")
    implementation("androidx.autofill:autofill:1.3.0")
    // providerevents 1.0.0-beta01 (Android Credential Transfer) needs credentials 1.6.0.
    implementation("androidx.credentials:credentials:1.6.0")
    implementation("androidx.credentials.providerevents:providerevents:1.0.0-beta01")
    implementation("androidx.credentials.providerevents:providerevents-play-services:1.0.0-beta01")
    implementation("com.google.crypto.tink:tink-android:1.15.0")
    implementation(project(":tauri-android"))

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20261213")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test:runner:1.5.2")
}
