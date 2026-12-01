package app.privacynotes.phoneautofill

import android.app.Activity
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.RequiresApi
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.charset.StandardCharsets
import java.util.UUID

/**
 * Translucent, FLAG_SECURE confirmation sheet launched by PnAutofillService.onSaveRequest
 * to seal a newly submitted login into `files/fill/outbox/<uuid>.json` using the account's
 * `inboxPublic` key. Zero network calls.
 * Spec: docs/internal/plans/mobile-password-manager.md (section 4.3)
 */
@RequiresApi(Build.VERSION_CODES.O)
class SaveActivity : AppCompatActivity() {
    companion object {
        /**
         * Normalizes and validates a user-entered website field for `InboxLogin`.
         * Returns a valid http(s) URL (up to 4096 chars) or `""` when invalid so
         * adoption never drops a credential on a malformed URL.
         */
        internal fun normalizeWebUrl(raw: String): String {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) return ""
            val candidate = if (
                trimmed.startsWith("https://", ignoreCase = true) ||
                trimmed.startsWith("http://", ignoreCase = true)
            ) {
                trimmed
            } else {
                "https://$trimmed"
            }
            val uri = runCatching { java.net.URI(candidate) }.getOrNull() ?: return ""
            val scheme = uri.scheme?.lowercase() ?: return ""
            if (scheme != "http" && scheme != "https") return ""
            if (SiteMatcher.matchableHost(candidate) == null) return ""
            return if (candidate.length <= 4096) candidate else ""
        }

        /**
         * Seals an `InboxLogin` payload into `files/fill/outbox/<uuid>.json`.
         * Used by SaveActivity on user confirmation and directly on API 26-27.
         */
        fun sealLoginToOutbox(
            store: FillStore,
            name: String,
            webUrl: String,
            extraAndroidAppUri: String?,
            username: String,
            password: String,
        ): Boolean {
            if (username.isEmpty() && password.isEmpty()) return false
            val meta = store.readMeta() ?: return false
            val account = meta.account ?: return false
            val inboxPubB64 = meta.inboxPublicB64 ?: return false
            if (!FillCrypto.isValidAccount(account) || meta.wipedByLockout || meta.suspendedByPhraseChange) {
                return false
            }
            val inboxPublic = PnBase64.decode(inboxPubB64)
            if (inboxPublic.size != 32) return false

            val rowId = UUID.randomUUID().toString().lowercase()
            val cleanUrl = normalizeWebUrl(webUrl)
            val fallbackName = SiteMatcher.matchableHost(cleanUrl)
                ?: webUrl.trim().ifEmpty { username }
            val payload = JSONObject().apply {
                put("v", 1)
                put("id", rowId)
                put("name", PasskeyAuthenticator.clipUtf16(name.trim().ifEmpty { fallbackName }, 1000))
                put("url", cleanUrl)
                put("username", PasskeyAuthenticator.clipUtf16(username, 1000))
                put("password", PasskeyAuthenticator.clipUtf16(password, 1000))
                if (!extraAndroidAppUri.isNullOrBlank()) {
                    put("extraUrls", JSONArray().put(extraAndroidAppUri))
                }
            }
            val rawJson = payload.toString().toByteArray(StandardCharsets.UTF_8)
            val padded = FillCrypto.padJsonBytes(rawJson, maxBytes = 1_572_864)
            val wire = FillCrypto.sealInbox(
                plaintext = padded,
                inboxPublic = inboxPublic,
                account = account,
                rowId = rowId,
                kind = "login",
            )
            store.writeOutboxItem(rowId, "login", wire)
            return true
        }
    }

    private var saveToken: String? = null

    override fun onDestroy() {
        super.onDestroy()
        // Back, a failed save or any other exit: the typed password leaves RAM
        // now instead of at the vault's TTL.
        if (isFinishing) AutofillRequestVault.removeSave(saveToken)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE,
        )
        super.onCreate(savedInstanceState)

        val requestToken = intent.getStringExtra(AutofillRequestVault.EXTRA_REQUEST_TOKEN)
        saveToken = requestToken
        val pending = AutofillRequestVault.peekSave(requestToken)
        if (pending == null || (pending.username.isEmpty() && pending.password.isEmpty())) {
            setResult(Activity.RESULT_CANCELED)
            finish()
            return
        }
        val callingPkg = pending.callingPackage
        val callingCert = pending.callingCertSha256
        val isBrowser = pending.isVerifiedBrowser
        val webOrigin = pending.webOrigin
        val webHost = pending.webHost
        val initialUser = pending.username
        val initialPass = pending.password

        val androidAppUri = if (!isBrowser && callingPkg.isNotBlank() && !callingCert.isNullOrBlank()) {
            "androidapp://$callingPkg#sha256:$callingCert"
        } else {
            null
        }
        val initialName = webHost ?: callingPkg.ifBlank { initialUser }
        val initialUrl = if (isBrowser) (webOrigin ?: "") else ""

        val root = FrameLayout(this).apply {
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setPadding(dp(16), dp(24), dp(16), dp(24))
            setOnClickListener {
                AutofillRequestVault.removeSave(requestToken)
                setResult(Activity.RESULT_CANCELED)
                finish()
            }
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = ContextCompat.getDrawable(this@SaveActivity, R.drawable.pn_autofill_card_bg)
            setPadding(dp(20), dp(18), dp(20), dp(18))
            isClickable = true
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER,
            )
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        header.addView(
            TextView(this).apply {
                text = getString(R.string.pn_af_save_title)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
                setTypeface(null, Typeface.BOLD)
                setTextColor(color(R.color.pn_af_text))
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }
        )
        header.addView(
            TextView(this).apply {
                text = getString(R.string.pn_af_cancel)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                setTextColor(color(R.color.pn_af_accent))
                setPadding(dp(10), dp(6), dp(4), dp(6))
                setOnClickListener {
                    AutofillRequestVault.removeSave(requestToken)
                    setResult(Activity.RESULT_CANCELED)
                    finish()
                }
            }
        )
        card.addView(header)

        card.addView(
            TextView(this).apply {
                text = getString(R.string.pn_af_save_subtitle)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                setTextColor(color(R.color.pn_af_text_muted))
                setPadding(0, dp(6), 0, dp(12))
            }
        )

        card.addView(fieldLabel(getString(R.string.pn_af_field_name)))
        val nameInput = makeInput(initialName, InputType.TYPE_CLASS_TEXT)
        card.addView(nameInput)

        var urlInput: EditText? = null
        if (isBrowser) {
            card.addView(fieldLabel(getString(R.string.pn_af_website_label)))
            urlInput = makeInput(initialUrl, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
            card.addView(urlInput)
        } else if (callingPkg.isNotBlank()) {
            card.addView(fieldLabel(getString(R.string.pn_af_website_label)))
            card.addView(
                TextView(this).apply {
                    text = callingPkg
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                    setTextColor(color(R.color.pn_af_text_muted))
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.MIDDLE
                    setPadding(dp(4), dp(4), dp(4), dp(8))
                }
            )
        }

        card.addView(fieldLabel(getString(R.string.pn_af_username_label)))
        val userInput = makeInput(initialUser, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS)
        card.addView(userInput)

        card.addView(fieldLabel(getString(R.string.pn_af_password_label)))
        card.addView(
            TextView(this).apply {
                text = "\u2022".repeat(initialPass.length.coerceIn(8, 16))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
                setTextColor(color(R.color.pn_af_text_muted))
                setPadding(dp(12), dp(10), dp(12), dp(10))
                background = ContextCompat.getDrawable(this@SaveActivity, R.drawable.pn_autofill_input_bg)
            }
        )

        val saveBtn = Button(this).apply {
            text = getString(R.string.pn_af_save_button)
            isAllCaps = false
            background = roundedFill(color(R.color.pn_af_accent), dp(10))
            setTextColor(color(R.color.pn_af_accent_text))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = dp(16) }
            setOnClickListener {
                val store = FillStore(File(filesDir, "fill"), AndroidFillKeystore())
                val ok = try {
                    sealLoginToOutbox(
                        store = store,
                        name = nameInput.text.toString(),
                        webUrl = urlInput?.text?.toString() ?: "",
                        extraAndroidAppUri = androidAppUri,
                        username = userInput.text.toString(),
                        password = initialPass,
                    )
                } catch (_: Exception) {
                    false
                }
                if (ok) {
                    AutofillRequestVault.removeSave(requestToken)
                }
                setResult(if (ok) Activity.RESULT_OK else Activity.RESULT_CANCELED)
                finish()
            }
        }
        card.addView(saveBtn)

        root.addView(card)
        setContentView(root)
    }

    private fun fieldLabel(label: String): TextView = TextView(this).apply {
        text = label
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        setTextColor(color(R.color.pn_af_text_muted))
        setPadding(0, dp(8), 0, dp(4))
    }

    private fun makeInput(initial: String, type: Int): EditText = EditText(this).apply {
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        setText(initial)
        inputType = type
        isSingleLine = true
        background = ContextCompat.getDrawable(this@SaveActivity, R.drawable.pn_autofill_input_bg)
        setPadding(dp(12), dp(10), dp(12), dp(10))
        setTextColor(color(R.color.pn_af_text))
    }

    private fun roundedFill(fillColor: Int, radiusPx: Int): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = radiusPx.toFloat()
        setColor(fillColor)
    }

    private fun color(resId: Int): Int = ContextCompat.getColor(this, resId)

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()
}
