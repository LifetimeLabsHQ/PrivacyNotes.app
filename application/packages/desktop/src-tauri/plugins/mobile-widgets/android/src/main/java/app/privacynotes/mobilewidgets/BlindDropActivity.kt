package app.privacynotes.mobilewidgets

import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.RadioGroup
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import java.lang.ref.WeakReference

class BlindDropActivity : AppCompatActivity() {
    companion object {
        @Volatile
        private var active = WeakReference<BlindDropActivity>(null)

        internal fun shouldDismissForSession(activeEpoch: String?, currentEpoch: String?): Boolean =
            currentEpoch == null || currentEpoch != activeEpoch

        fun dismissActive(currentEpoch: String? = null) {
            val current = active.get() ?: return
            if (!shouldDismissForSession(current.sessionEpoch, currentEpoch)) return
            current.runOnUiThread {
                current.clearDraft()
                if (!current.isFinishing && !current.isDestroyed) current.finish()
            }
        }
    }

    private var titleInput: EditText? = null
    private var textInput: EditText? = null
    @Volatile
    private var sessionEpoch: String? = null

    private fun clearDraft() {
        titleInput?.text?.clear()
        textInput?.text?.clear()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        super.onCreate(savedInstanceState)
        active = WeakReference(this)
        if (Build.VERSION.SDK_INT >= 30) {
            window.decorView.importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
        }
        setContentView(R.layout.widget_blind_drop)
        val store = WidgetStore(dataDir)
        val epoch = store.account()
        sessionEpoch = epoch
        val target = findViewById<RadioGroup>(R.id.widget_target)
        val title = findViewById<EditText>(R.id.widget_drop_title)
        val text = findViewById<EditText>(R.id.widget_drop_text)
        titleInput = title
        textInput = text
        val message = findViewById<TextView>(R.id.widget_message)
        val drop = findViewById<Button>(R.id.widget_drop)
        findViewById<Button>(R.id.widget_cancel).setOnClickListener {
            clearDraft()
            finish()
        }
        if (epoch == null) {
            for (view in listOf(target, title, text, drop)) view.visibility = View.GONE
            message.setText(R.string.widget_drop_sign_in)
            message.visibility = View.VISIBLE
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
            return
        }
        text.requestFocus()
        drop.setOnClickListener {
            val kind = when (target.checkedRadioButtonId) {
                R.id.widget_task -> "task"
                R.id.widget_journal -> "journal"
                else -> "note"
            }
            val error = when (store.drop(epoch, kind, title.text.toString(), text.text.toString())) {
                WidgetStore.Result.SAVED -> {
                    clearDraft()
                    WidgetActionBus.outboxChanged()
                    finish()
                    return@setOnClickListener
                }
                WidgetStore.Result.INVALID_TITLE -> R.string.widget_title_limit
                WidgetStore.Result.INVALID_TEXT -> R.string.widget_text_limit
                WidgetStore.Result.SIGN_IN -> R.string.widget_drop_sign_in
                WidgetStore.Result.FULL -> R.string.widget_full
                else -> R.string.widget_failed
            }
            message.setText(error)
            message.visibility = View.VISIBLE
        }
    }

    override fun onStop() {
        super.onStop()
        // Drop unsubmitted drafts on backgrounding or device lock so they cannot survive lock/sign-out.
        if (!isChangingConfigurations) {
            clearDraft()
            if (!isFinishing) finish()
        }
    }

    override fun onDestroy() {
        clearDraft()
        if (active.get() === this) active = WeakReference(null)
        titleInput = null
        textInput = null
        super.onDestroy()
    }
}
