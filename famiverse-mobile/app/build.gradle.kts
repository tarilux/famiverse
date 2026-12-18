import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// Clé de signature propre à l'appli mobile : la même clé est nécessaire pour chaque mise à jour sur les téléphones.
val signing = Properties().apply {
    val f = rootProject.file("signing/keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}
// Adresse Tailscale de FAMIVERSE (décision de Papa du 18 déc. 2026 : toujours Tailscale). Gardée hors du code publié.
val server: String = Properties().run {
    val f = rootProject.file("signing/server.properties")
    if (f.exists()) f.inputStream().use { load(it) }
    getProperty("server") ?: "https://famiverse.example.invalid"
}

android {
    namespace = "com.famiverse.mobile"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.famiverse.mobile"
        minSdk = 26 // Android 8 et plus
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "SERVER", "\"$server\"")
    }

    signingConfigs {
        create("famiverse") {
            if (signing.isNotEmpty()) {
                storeFile = rootProject.file(signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("keyPassword")
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            if (signing.isNotEmpty()) signingConfig = signingConfigs.getByName("famiverse")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true; buildConfig = true }
    testOptions {
        unitTests.isReturnDefaultValues = true
        unitTests.isIncludeAndroidResources = true
        // Captures des écrans d'avertissement, dessinées sur le PC (Robolectric) : dossier app/screenshots/
        unitTests.all {
            it.systemProperty("roborazzi.test.record", "true")
            if (it.name.contains("Release")) it.exclude("**/ScreensTest*") // besoin de la version « debug »
        }
    }
}

dependencies {
    val bom = platform("androidx.compose:compose-bom:2024.09.03")
    implementation(bom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.activity:activity-compose:1.9.2")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.6")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303") // org.json réel pour les tests (Android ne le fournit qu'à l'exécution)
    testImplementation("org.robolectric:robolectric:4.13")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.26.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.26.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
