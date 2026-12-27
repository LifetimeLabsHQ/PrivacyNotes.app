package app.privacynotes.healthsync

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.result.ActivityResult
import app.privacynotes.biometrickey.SecretPromptState
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

@InvokeArg
class RequestPermissionsArgs {
    var metrics: Array<String> = emptyArray()
    var includeHistory: Boolean = false
}

@InvokeArg
class ReadDaysArgs {
    var fromDay: String = ""
    var toDay: String = ""
    var metrics: Array<String> = emptyArray()
}

/**
 * Health Connect plugin, compiled when PN_ENABLE_HEALTH_SYNC=1. Health Connect and
 * java.time types stay in `@RequiresApi(28) HealthConnectBridge` so API 24-27 devices
 * return `unsupported-device` without verifier failures. Reached from Rust (`src/health_sync.rs`) only.
 */
@TauriPlugin
class HealthSyncPlugin(private val activity: Activity) : Plugin(activity) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Command
    fun status(invoke: Invoke) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            invoke.resolve(unsupportedStatus())
            return
        }
        scope.launch {
            try {
                invoke.resolve(HealthConnectBridge.status(activity))
            } catch (e: HealthConnectBridge.BridgeFailure) {
                invoke.reject("Health Connect status failed", e.code)
            } catch (e: Exception) {
                invoke.reject("Health Connect status failed", "io")
            }
        }
    }

    @Command
    fun requestHealthPermissions(invoke: Invoke) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            invoke.resolve(unsupportedStatus())
            return
        }
        val args = invoke.parseArgs(RequestPermissionsArgs::class.java)
        scope.launch {
            try {
                val statusNow = HealthConnectBridge.status(activity)
                if (!statusNow.optBoolean("available", false)) {
                    invoke.resolve(statusNow)
                    return@launch
                }
                val missing = HealthConnectBridge.missingPermissions(
                    activity,
                    args.metrics.toList(),
                    args.includeHistory,
                )
                if (missing.isEmpty()) {
                    invoke.resolve(statusNow)
                    return@launch
                }
                val intent = HealthConnectBridge.buildPermissionIntent(activity, missing)
                activity.runOnUiThread {
                    if (SecretPromptState.open) {
                        invoke.reject("Health Connect permission request failed", "busy")
                        return@runOnUiThread
                    }
                    try {
                        startActivityForResult(invoke, intent, "onPermissionsResult")
                    } catch (e: Exception) {
                        invoke.reject("Could not open Health Connect permission sheet", "io")
                    }
                }
            } catch (e: HealthConnectBridge.BridgeFailure) {
                invoke.reject("Health Connect permission request failed", e.code)
            } catch (e: Exception) {
                invoke.reject("Health Connect permission request failed", "io")
            }
        }
    }

    @ActivityCallback
    fun onPermissionsResult(invoke: Invoke, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            invoke.resolve(unsupportedStatus())
            return
        }
        scope.launch {
            try {
                invoke.resolve(HealthConnectBridge.status(activity))
            } catch (e: HealthConnectBridge.BridgeFailure) {
                invoke.reject("Health Connect status failed", e.code)
            } catch (e: Exception) {
                invoke.reject("Health Connect status failed", "io")
            }
        }
    }

    @Command
    fun readDays(invoke: Invoke) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            invoke.reject("Health Connect requires Android 9 or newer", "unsupported")
            return
        }
        val args = invoke.parseArgs(ReadDaysArgs::class.java)
        scope.launch {
            try {
                val result = HealthConnectBridge.readDays(
                    activity,
                    args.fromDay,
                    args.toDay,
                    args.metrics.toList(),
                )
                invoke.resolve(result)
            } catch (e: HealthConnectBridge.BridgeFailure) {
                invoke.reject("Health Connect read failed", e.code)
            } catch (e: Exception) {
                invoke.reject("Health Connect read failed", "io")
            }
        }
    }

    @Command
    fun openSettings(invoke: Invoke) {
        activity.runOnUiThread {
            if (SecretPromptState.open) {
                invoke.reject("Health Connect settings unavailable", "busy")
                return@runOnUiThread
            }
            val opened = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                if (HealthConnectBridge.needsProviderUpdate(activity)) {
                    openHealthConnectPlayStore()
                } else {
                    openHealthConnectSettings(HealthConnectBridge.isAvailable(activity))
                }
            } else {
                false
            }
            if (!opened) {
                runCatching {
                    activity.startActivity(
                        Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.fromParts("package", activity.packageName, null),
                        )
                    )
                }
            }
            invoke.resolve(JSObject())
        }
    }

    private fun openHealthConnectPlayStore(): Boolean {
        val pkg = "com.google.android.apps.healthdata"
        val marketIntent = Intent(
            Intent.ACTION_VIEW,
            Uri.parse("market://details?id=$pkg"),
        ).setPackage("com.android.vending")
        if (runCatching { activity.startActivity(marketIntent); true }.getOrDefault(false)) {
            return true
        }
        val webIntent = Intent(
            Intent.ACTION_VIEW,
            Uri.parse("https://play.google.com/store/apps/details?id=$pkg"),
        )
        return runCatching { activity.startActivity(webIntent); true }.getOrDefault(false)
    }

    private fun openHealthConnectSettings(available: Boolean): Boolean = runCatching {
        val target = healthSettingsTarget(
            available = available,
            sdk = Build.VERSION.SDK_INT,
            provider = HealthConnectBridge.PROVIDER_PACKAGE,
        ) { action, flags ->
            activity.packageManager.queryIntentActivities(Intent(action), flags)
                .firstOrNull { it.activityInfo?.exported == true }
                ?.activityInfo?.let { it.packageName to it.name }
        } ?: return false
        val intent = Intent(target.action).addFlags(target.flags)
        if (target.component == null) intent.setPackage(target.pkg)
        else intent.setClassName(target.pkg, target.component)
        activity.startActivity(intent)
        true
    }.getOrDefault(false)

    private fun unsupportedStatus(): JSObject = JSObject().apply {
        put("available", false)
        put("platform", "android")
        put("reason", "unsupported-device")
    }
}
