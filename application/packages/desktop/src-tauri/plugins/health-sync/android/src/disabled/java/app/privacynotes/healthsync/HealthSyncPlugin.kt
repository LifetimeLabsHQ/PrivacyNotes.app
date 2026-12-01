package app.privacynotes.healthsync

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

/**
 * Disabled stub compiled when PN_ENABLE_HEALTH_SYNC != 1.
 * Pulls zero Health Connect SDK classes or manifest permissions.
 * Spec: docs/internal/plans/health-sync.md (section 5.1)
 */
@TauriPlugin
class HealthSyncPlugin(activity: Activity) : Plugin(activity) {

    @Command
    fun status(invoke: Invoke) {
        val ret = JSObject()
        ret.put("available", false)
        ret.put("platform", "android")
        ret.put("reason", "disabled")
        invoke.resolve(ret)
    }

    @Command
    fun requestHealthPermissions(invoke: Invoke) {
        invoke.reject("Health sync is disabled in this build", "disabled")
    }

    @Command
    fun readDays(invoke: Invoke) {
        invoke.reject("Health sync is disabled in this build", "disabled")
    }

    @Command
    fun openSettings(invoke: Invoke) {
        invoke.reject("Health sync is disabled in this build", "disabled")
    }
}
