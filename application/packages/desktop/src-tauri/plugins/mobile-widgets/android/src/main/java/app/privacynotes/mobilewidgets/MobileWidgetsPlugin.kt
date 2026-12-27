package app.privacynotes.mobilewidgets

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.webkit.WebView
import androidx.core.content.edit
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import java.lang.ref.WeakReference
import java.security.SecureRandom

@TauriPlugin
class MobileWidgetsPlugin(private val activity: Activity) : Plugin(activity) {
    companion object {
        private var lastAccountEpoch: String? = null
        private var lastState: WidgetStore.State? = null

        // Clear all pending launch actions on sign-out, entering lock, or account switch;
        // on DISABLED or reloading an already-locked vault, drop only openNote so fresh shortcut taps survive (WidgetStoreTest).
        @Synchronized
        internal fun reconcileReload(store: WidgetStore, dismissBlindDrop: (String?) -> Unit) {
            val account = store.account()
            val state = store.view().state
            val switched = account != null && lastAccountEpoch != null && lastAccountEpoch != account
            val enteringLock = state == WidgetStore.State.LOCKED && lastState == WidgetStore.State.READY
            if (account == null || state == WidgetStore.State.SIGN_IN || switched || enteringLock) {
                WidgetActionBus.clear()
            } else if (state == WidgetStore.State.DISABLED || state == WidgetStore.State.LOCKED) {
                WidgetActionBus.clearOpenNote()
            }
            lastAccountEpoch = account
            lastState = if (account == null) null else state
            dismissBlindDrop(account)
        }
    }

    override fun load(webView: WebView) {
        WidgetActionBus.webView = WeakReference(webView)
    }

    @Command
    fun reloadWidgets(invoke: Invoke) {
        reconcileReload(WidgetStore(activity.dataDir)) { account ->
            BlindDropActivity.dismissActive(account)
        }
        WidgetProviders.reload(activity)
        invoke.resolve(JSObject())
    }

    @Command
    fun takeAction(invoke: Invoke) {
        val result = JSObject()
        WidgetActionBus.take()?.let { result.put("action", it) }
        invoke.resolve(result)
    }

    @Command
    fun setShortcuts(invoke: Invoke) {
        val success = runCatching {
            WidgetShortcuts.update(activity, invoke.getArgs().getJSONArray("shortcuts"))
        }.getOrDefault(false)
        if (success) invoke.resolve(JSObject()) else invoke.reject("shortcuts_failed")
    }
}

object WidgetShortcuts {
    private const val ACTION = "app.privacynotes.action.WIDGET_SHORTCUT"
    private val discreet = setOf("LauncherAltPlainPage", "LauncherAltMinimalFold", "LauncherAltJournal",
        "LauncherAltWeather", "LauncherAltUtilities", "LauncherAltCamera")

    internal fun hidesShortcuts(alias: String) = alias.substringAfterLast('.') in discreet

    private fun prefs(context: Context) = context.getSharedPreferences("pn-widget-shortcuts", Context.MODE_PRIVATE)

    internal fun verified(action: String?, token: String?, expected: String?, kind: String?) =
        action == ACTION && !expected.isNullOrEmpty() && token == expected && kind in WidgetActionBus.shortcuts

    fun handle(context: Context, intent: Intent?) {
        if (Build.VERSION.SDK_INT < 25 || intent?.action != ACTION) return
        val kind = intent.getStringExtra("kind")
        if (verified(intent.action, intent.getStringExtra("token"), prefs(context).getString("token", null), kind)) {
            WidgetActionBus.post(kind)
        }
    }

    fun rebind(context: Context, activeAlias: ComponentName) {
        runCatching { update(context, null, activeAlias) }
    }

    @Synchronized
    internal fun update(context: Context, items: JSONArray?, alias: ComponentName? = null): Boolean {
        if (Build.VERSION.SDK_INT < 25) return true
        val activeAlias = alias ?: context.packageManager.getLaunchIntentForPackage(context.packageName)?.component
        val hidden = activeAlias == null || hidesShortcuts(activeAlias.className)
        val prefs = prefs(context)
        if (items != null && (!hidden || items.length() > 0)) {
            prefs.edit { putString("items", items.toString()) }
        }
        val list = if (hidden) null else items ?: JSONArray(prefs.getString("items", "[]"))
        if (activeAlias == null || list == null || list.length() == 0) {
            ShortcutManagerCompat.removeAllDynamicShortcuts(context)
            return true
        }
        val token = prefs.getString("token", null) ?: ByteArray(16).also { SecureRandom().nextBytes(it) }
            .joinToString("") { "%02x".format(it) }.also { prefs.edit { putString("token", it) } }
        val shortcuts = (0 until list.length()).map { index ->
            val item = list.getJSONObject(index)
            val kind = item.getString("kind")
            require(kind in WidgetActionBus.shortcuts)
            val intent = Intent(ACTION).setComponent(activeAlias).putExtra("kind", kind).putExtra("token", token)
            ShortcutInfoCompat.Builder(context, "pn-$kind")
                .setActivity(activeAlias)
                .setShortLabel(item.getString("title"))
                .setIcon(IconCompat.createWithResource(context, WidgetProviders.icon(kind)))
                .setRank(index)
                .setIntent(intent)
                .build()
        }
        return ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts)
    }
}
