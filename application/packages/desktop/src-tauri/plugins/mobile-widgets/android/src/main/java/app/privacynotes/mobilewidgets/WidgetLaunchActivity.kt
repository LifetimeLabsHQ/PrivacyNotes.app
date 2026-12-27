package app.privacynotes.mobilewidgets

import android.app.Activity
import android.os.Bundle

class WidgetLaunchActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            if (savedInstanceState != null) return
            val kind = intent.getStringExtra("kind")
            val noteId = intent.getStringExtra("noteId")
            if (kind == "openNote") {
                val data = WidgetStore(dataDir).view().content ?: return
                if (data.getString("contentEpoch") != intent.getStringExtra("contentEpoch")) return
            }
            val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return
            if (WidgetActionBus.post(kind, noteId)) startActivity(launch)
        } finally {
            finish()
        }
    }
}
