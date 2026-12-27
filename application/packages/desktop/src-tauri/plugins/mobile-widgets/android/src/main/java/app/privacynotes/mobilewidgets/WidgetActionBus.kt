package app.privacynotes.mobilewidgets

import android.os.SystemClock
import android.webkit.WebView
import org.json.JSONObject
import java.lang.ref.WeakReference

internal object WidgetActionBus {
    private const val TTL_MS = 60_000L
    val shortcuts = setOf("note", "task", "journal", "voice")
    private var pending: JSONObject? = null
    private var postedAt = 0L
    @Volatile var webView = WeakReference<WebView>(null)

    @Synchronized
    fun post(kind: String?, noteId: String? = null, now: Long = SystemClock.elapsedRealtime()): Boolean {
        if (kind !in shortcuts && kind != "checkIn" && kind != "search" &&
            !(kind == "openNote" && WidgetStore.isId(noteId))) return false
        pending = JSONObject().put("kind", kind).apply {
            if (kind == "openNote") put("noteId", noteId)
        }
        postedAt = now
        notify("pn-widget-action")
        return true
    }

    @Synchronized
    fun take(now: Long = SystemClock.elapsedRealtime()): JSONObject? {
        val action = pending
        pending = null
        return action?.takeIf { now - postedAt in 0 until TTL_MS }
    }

    @Synchronized
    fun clear() {
        pending = null
        postedAt = 0L
    }

    @Synchronized
    fun clearOpenNote() {
        if (pending?.optString("kind") == "openNote") {
            pending = null
            postedAt = 0L
        }
    }

    fun outboxChanged() = notify("pn-widget-outbox")

    private fun notify(event: String) {
        val web = webView.get() ?: return
        web.post {
            if (web === webView.get()) web.evaluateJavascript("window.dispatchEvent(new Event('$event'))", null)
        }
    }
}
