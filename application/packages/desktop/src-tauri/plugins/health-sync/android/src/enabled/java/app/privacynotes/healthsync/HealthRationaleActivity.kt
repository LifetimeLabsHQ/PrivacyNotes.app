package app.privacynotes.healthsync

import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Native Health Connect privacy rationale activity required by Google Play and
 * Android 14+ (ACTION_SHOW_PERMISSIONS_RATIONALE / VIEW_PERMISSION_USAGE).
 *
 * Strictly informational: touches no vault data, starts no webview, makes zero
 * network requests, and links only to the canonical privacy policy URL.
 * Spec: docs/internal/plans/health-sync.md (section 5.4)
 */
class HealthRationaleActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val pad = dp(24)
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            clipToPadding = false
            setPadding(pad, dp(48), pad, pad)
        }
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(pad + bars.left, pad + bars.top, pad + bars.right, pad + bars.bottom)
            insets
        }

        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }

        val title = TextView(this).apply {
            text = getString(R.string.pn_hs_rationale_title)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, 0, 0, dp(16))
        }

        val body = TextView(this).apply {
            text = getString(R.string.pn_hs_rationale_body)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            setLineSpacing(dp(4).toFloat(), 1f)
            setPadding(0, 0, 0, dp(24))
        }

        val actions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            )
        }

        val policyBtn = Button(this).apply {
            text = getString(R.string.pn_hs_rationale_policy)
            setOnClickListener {
                runCatching {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://privacynotes.app/privacy")))
                }
            }
        }

        val closeBtn = Button(this).apply {
            text = getString(R.string.pn_hs_rationale_close)
            setOnClickListener { finish() }
        }

        actions.addView(policyBtn)
        actions.addView(closeBtn)

        column.addView(title)
        column.addView(body)
        column.addView(actions)
        scroll.addView(column)
        setContentView(scroll)
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics,
        ).toInt()
}
