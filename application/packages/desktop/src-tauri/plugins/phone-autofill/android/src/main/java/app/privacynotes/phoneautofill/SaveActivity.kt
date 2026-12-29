package app.privacynotes.phoneautofill

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextUtils
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.util.UUID

/**
 * Translucent, FLAG_SECURE confirmation sheet launched by PnAutofillService.onSaveRequest
 * to seal a newly submitted login into `files/fill/outbox/<uuid>.json` using the account's
 * `inboxPublic` key. Zero network calls.
 */
@RequiresApi(Build.VERSION_CODES.O)
class SaveActivity : AutofillActivity() {
    companion object {
        /**
         * Normalizes and validates a user-entered website field for `InboxLogin`.
         * Returns a valid http(s) URL (up to 4096 chars) or `""` when invalid so
         * adoption never drops a credential on a malformed URL.
         */
        internal fun normalizeWebUrl(raw: String): String {
            val trimmed = raw.trim()
            if (SiteMatcher.matchableHost(trimmed) == null) return ""
            val candidate = if (
                trimmed.startsWith("https://", ignoreCase = true) ||
                trimmed.startsWith("http://", ignoreCase = true)
            ) {
                trimmed
            } else {
                "https://$trimmed"
            }
            return if (candidate.length <= 4096) candidate else ""
        }

        /**
         * Seals an `InboxLogin` payload into `files/fill/outbox/<uuid>.json`.
         * Returns the generated `rowId` UUID on success or `null` when invalid
         * (including passwords exceeding 1,000 UTF-16 code units).
         */
        fun sealLoginToOutbox(
            store: FillStore,
            name: String,
            webUrl: String,
            extraAndroidAppUri: String?,
            username: String,
            password: String,
        ): String? {
            if (username.isEmpty() && password.isEmpty()) return null
            if (password.length > 1000) return null
            val meta = store.readMeta() ?: return null
            val account = meta.account ?: return null
            val inboxPubB64 = meta.inboxPublicB64 ?: return null
            if (!FillCrypto.isValidAccount(account) || meta.wipedByLockout || meta.suspendedByPhraseChange) {
                return null
            }
            val inboxPublic = PnBase64.decode(inboxPubB64)
            if (inboxPublic.size != 32) return null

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
                put("password", password)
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
            return rowId
        }
    }

    private var saveToken: String? = null
    private var passHandle: AutofillUiChrome.RevealablePasswordHandle? = null

    override fun onStop() {
        super.onStop()
        if (shouldTearDownOnStop(isChangingConfigurations, hasUnlockedState = true, hasActiveKey = false, biometricInFlight = false)) {
            passHandle?.input?.text?.clear()
            AutofillRequestVault.removeSave(saveToken)
            if (!isFinishing) {
                setResult(Activity.RESULT_CANCELED)
                finish()
            }
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        passHandle?.input?.text?.clear()
        passHandle = null
        // Back, a failed save or any other exit: the typed password leaves RAM
        // now instead of at the vault's TTL.
        if (isFinishing) AutofillRequestVault.removeSave(saveToken)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        applyAutofillFlagSecure(this)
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
        }

        val cancelAction = {
            AutofillRequestVault.removeSave(requestToken)
            setResult(Activity.RESULT_CANCELED)
            finish()
        }
        card.addView(
            AutofillUiChrome.buildBrandHeader(
                context = this,
                title = getString(R.string.pn_af_save_title),
                subtitle = webHost ?: callingPkg.ifBlank { null },
                isWebTarget = isBrowser,
                onCancel = cancelAction,
            )
        )

        card.addView(
            TextView(this).apply {
                text = getString(R.string.pn_af_save_subtitle)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                setTextColor(color(R.color.pn_af_text_muted))
                setPadding(0, dp(10), 0, dp(10))
            }
        )

        card.addView(AutofillUiChrome.buildFieldLabel(this, getString(R.string.pn_af_field_name)))
        val nameInput = AutofillUiChrome.buildTextInput(this, initialName, InputType.TYPE_CLASS_TEXT)
        card.addView(nameInput)

        var urlInput: EditText? = null
        if (isBrowser) {
            card.addView(AutofillUiChrome.buildFieldLabel(this, getString(R.string.pn_af_website_label)))
            urlInput = AutofillUiChrome.buildTextInput(
                this,
                initialUrl,
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI,
            )
            card.addView(urlInput)
        } else if (callingPkg.isNotBlank()) {
            card.addView(AutofillUiChrome.buildFieldLabel(this, getString(R.string.pn_af_website_label)))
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

        card.addView(AutofillUiChrome.buildFieldLabel(this, getString(R.string.pn_af_username_label)))
        val userInput = AutofillUiChrome.buildTextInput(
            this,
            initialUser,
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS,
        )
        card.addView(userInput)

        card.addView(AutofillUiChrome.buildFieldLabel(this, getString(R.string.pn_af_password_label)))
        val passHandle = AutofillUiChrome.buildRevealablePasswordInput(
            context = this,
            initialPassword = initialPass,
            showGeneratorButton = false,
        )
        this.passHandle = passHandle
        card.addView(passHandle.container)

        val spaceLabel = getString(R.string.pn_af_space_label) + " · " + getString(R.string.pn_af_personal_space)
        card.addView(AutofillUiChrome.buildSecondaryActionPill(this, spaceLabel) {
            val draft = pending.copy(name = nameInput.text.toString(), webOrigin = urlInput?.text?.toString(),
                username = userInput.text.toString(), password = passHandle.input.text.toString())
            val token = AutofillRequestVault.storeSave(draft)
            startActivity(Intent(this, UnlockActivity::class.java)
                .putExtra(AutofillRequestVault.EXTRA_REQUEST_TOKEN, token))
            finish()
        })

        val saveBtn = AutofillUiChrome.buildPrimaryButton(this, getString(R.string.pn_af_save_button), topMarginDp = 16) {
            val enteredPassword = passHandle.input.text.toString()
            val enteredUsername = userInput.text.toString()
            if (enteredPassword.isEmpty() || enteredPassword.length > 1000) {
                return@buildPrimaryButton
            }
            val store = FillStore.forApp(this)
            val rowId = try {
                sealLoginToOutbox(
                    store = store,
                    name = nameInput.text.toString(),
                    webUrl = urlInput?.text?.toString() ?: "",
                    extraAndroidAppUri = androidAppUri,
                    username = enteredUsername,
                    password = enteredPassword,
                )
            } catch (_: Exception) {
                null
            }
            val ok = rowId != null
            if (ok) {
                AutofillRequestVault.removeSave(requestToken)
            }
            setResult(if (ok) Activity.RESULT_OK else Activity.RESULT_CANCELED)
            finish()
        }
        fun refreshEnabled() {
            val pw = passHandle.input.text?.toString().orEmpty()
            val valid = pw.isNotEmpty() && pw.length <= 1000
            saveBtn.isEnabled = valid
            saveBtn.alpha = if (valid) 1f else 0.5f
        }
        val watcher = object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) = refreshEnabled()
        }
        userInput.addTextChangedListener(watcher)
        passHandle.input.addTextChangedListener(watcher)
        refreshEnabled()
        card.addView(saveBtn)

        val scroller = ScrollView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER,
            )
            addView(card)
        }
        root.addView(scroller)
        setContentView(root)
    }

    private fun color(resId: Int): Int = ContextCompat.getColor(this, resId)

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()
}
