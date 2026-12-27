package app.privacynotes.mobilewidgets

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.widget.Toast
import org.json.JSONObject

class WidgetActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val raw = intent.getStringExtra("action") ?: return
        val result = runCatching { WidgetStore(context.dataDir).tap(JSONObject(raw)) }
            .getOrDefault(WidgetStore.Result.FAILED)
        when (result) {
            WidgetStore.Result.SAVED -> WidgetActionBus.outboxChanged()
            WidgetStore.Result.STALE -> Unit
            WidgetStore.Result.FULL -> Toast.makeText(context, R.string.widget_full, Toast.LENGTH_LONG).show()
            else -> Toast.makeText(context, R.string.widget_failed, Toast.LENGTH_SHORT).show()
        }
        WidgetProviders.reload(context)
    }
}
