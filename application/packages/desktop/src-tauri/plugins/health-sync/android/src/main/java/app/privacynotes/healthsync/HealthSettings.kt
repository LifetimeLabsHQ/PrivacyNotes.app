package app.privacynotes.healthsync

import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

internal data class HealthSettingsTarget(val action: String, val pkg: String, val component: String? = null) {
    val flags = Intent.FLAG_ACTIVITY_NEW_TASK
}

// Android 14 moves Health Connect into the OS. Only a system component can
// take its place, never an implicit fallback. See HealthSettingsTest.
internal fun healthSettingsTarget(
    available: Boolean,
    sdk: Int,
    provider: String,
    findSystem: (String, Int) -> Pair<String, String>?,
): HealthSettingsTarget? {
    if (!available) return null
    if (sdk < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        return HealthSettingsTarget("androidx.health.ACTION_HEALTH_CONNECT_SETTINGS", provider)
    }
    val action = "android.health.connect.action.HEALTH_HOME_SETTINGS"
    val (pkg, name) = findSystem(action, PackageManager.MATCH_SYSTEM_ONLY or PackageManager.MATCH_DEFAULT_ONLY) ?: return null
    return HealthSettingsTarget(action, pkg, name)
}
