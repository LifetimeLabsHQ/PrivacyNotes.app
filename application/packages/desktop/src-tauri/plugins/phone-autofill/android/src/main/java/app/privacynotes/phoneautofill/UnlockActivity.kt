package app.privacynotes.phoneautofill

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.service.autofill.Dataset
import android.service.autofill.Field
import android.service.autofill.Presentations
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextUtils
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.autofill.AutofillId
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.RemoteViews
import android.widget.ScrollView
import android.widget.TextView
import androidx.annotation.RequiresApi
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import java.io.File
import java.util.concurrent.Executors

/**
 * Translucent, FLAG_SECURE native unlock and credential picker overlay hosted
 * by Android AutofillService. Prompts BIOMETRIC_STRONG with CryptoObject or
 * falls back to the app PIN / passcode (never the Android lockscreen PIN).
 * Spec: docs/internal/plans/mobile-password-manager.md (section 4.3)
 */
@RequiresApi(Build.VERSION_CODES.O)
class UnlockActivity : AppCompatActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var store: FillStore
    private lateinit var cardContainer: LinearLayout

    private var callingPackage: String = ""
    private var callingCertSha256: String? = null
    private var isVerifiedBrowser: Boolean = false
    private var webOrigin: String? = null
    private var webHost: String? = null
    private var usernameIds: List<AutofillId> = emptyList()
    private var passwordIds: List<AutofillId> = emptyList()
    private var otpIds: List<AutofillId> = emptyList()
    private var inlineSpecs: List<Any> = emptyList()
    private var initialUsername: String = ""

    private var requestToken: String? = null
    private var meta: FillMeta? = null
    private var unlockedItems: List<FillLoginEntry> = emptyList()
    private var activeFillKey: ByteArray? = null
    private var busy: Boolean = false
    private var autoBioAttempted: Boolean = false
    private var pinFallbackInput: EditText? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        // Set FLAG_SECURE before any view attaches so screenshots and recents never leak secrets.
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE,
        )
        super.onCreate(savedInstanceState)

        store = FillStore(File(filesDir, "fill"), AndroidFillKeystore())
        if (!readRequestFromVault()) {
            finishCancelled()
            return
        }
        buildRootShell()

        meta = store.readMeta()
        renderInitialState()
    }

    override fun onDestroy() {
        super.onDestroy()
        unlockedItems = emptyList()
        clearActiveFillKey()
        worker.shutdownNow()
    }

    private fun clearActiveFillKey() {
        FillCrypto.zeroize(activeFillKey)
        activeFillKey = null
    }

    private fun readRequestFromVault(): Boolean {
        val token = intent.getStringExtra(AutofillRequestVault.EXTRA_REQUEST_TOKEN)
        val pending = AutofillRequestVault.peekFill(token) ?: return false
        requestToken = token
        callingPackage = pending.callingPackage
        callingCertSha256 = pending.callingCertSha256
        isVerifiedBrowser = pending.isVerifiedBrowser
        webOrigin = pending.webOrigin
        webHost = pending.webHost
        usernameIds = pending.usernameIds
        passwordIds = pending.passwordIds
        otpIds = pending.otpIds
        inlineSpecs = pending.inlineSpecs
        initialUsername = pending.initialUsername
        return true
    }

    private fun buildRootShell() {
        val root = FrameLayout(this).apply {
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setPadding(dp(16), dp(24), dp(16), dp(24))
            setOnClickListener { finishCancelled() }
        }

        cardContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = ContextCompat.getDrawable(this@UnlockActivity, R.drawable.pn_autofill_card_bg)
            setPadding(dp(20), dp(18), dp(20), dp(18))
            isClickable = true
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER,
            )
        }
        root.addView(cardContainer)
        setContentView(root)
    }

    private fun renderInitialState() {
        val m = meta
        val account = m?.account
        when {
            m == null -> renderNotice(
                getString(R.string.pn_af_not_set_up_title),
                getString(R.string.pn_af_not_set_up_body),
            )
            m.wipedByLockout -> renderNotice(
                getString(R.string.pn_af_locked_out_title),
                getString(R.string.pn_af_locked_out_body),
                danger = true,
            )
            m.suspendedByPhraseChange -> renderNotice(
                getString(R.string.pn_af_phrase_suspended_title),
                getString(R.string.pn_af_phrase_suspended_body),
            )
            account.isNullOrBlank() || !FillCrypto.isValidAccount(account) || !store.copyFile.isFile -> renderNotice(
                getString(R.string.pn_af_not_set_up_title),
                getString(R.string.pn_af_not_set_up_body),
            )
            else -> {
                val isPasscode = m.secretKind == "passcode"
                val hasSecret = store.secretWrapFile.isFile
                val bioOpened = if (canUseBiometric()) store.openBioDecryptCipher() else null
                val bioWrap = bioOpened?.first
                val bioCipher = bioOpened?.second
                if (bioCipher == null && !hasSecret) {
                    val body = if (isPasscode) {
                        getString(R.string.pn_af_remote_passcode_changed_body)
                    } else {
                        getString(R.string.pn_af_remote_pin_changed_body)
                    }
                    renderNotice(getString(R.string.pn_af_remote_pin_changed_title), body)
                    return
                }
                val hasBio = bioCipher != null && bioWrap != null
                renderUnlockForm(
                    account = account,
                    isPasscode = isPasscode,
                    hasSecretWrap = hasSecret,
                    hasBio = hasBio,
                    remainingTries = null,
                    focusInput = !hasBio,
                )
                if (hasBio && !autoBioAttempted) {
                    autoBioAttempted = true
                    // Zero-click instant biometrics: keep the fallback card invisible while
                    // BiometricPrompt is active so the user never sees a 2-choice card behind it.
                    cardContainer.visibility = View.INVISIBLE
                    window.decorView.post {
                        if (!isFinishing && !isDestroyed) {
                            launchBiometricPrompt(account, bioWrap!!, bioCipher!!, isPasscode, hasSecret)
                        }
                    }
                } else {
                    cardContainer.visibility = View.VISIBLE
                }
            }
        }
    }

    private fun canUseBiometric(): Boolean {
        val bm = BiometricManager.from(this)
        return bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) ==
            BiometricManager.BIOMETRIC_SUCCESS
    }

    private fun launchBiometricPrompt(
        account: String,
        bioWrap: BioWrapEnvelope,
        cipher: javax.crypto.Cipher,
        isPasscode: Boolean,
        hasSecretWrap: Boolean,
    ) {
        val executor = ContextCompat.getMainExecutor(this)
        val prompt = BiometricPrompt(
            this,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    val unlockedCipher = result.cryptoObject?.cipher
                    if (unlockedCipher == null) {
                        cardContainer.visibility = View.VISIBLE
                        renderUnlockForm(
                            account = account,
                            isPasscode = isPasscode,
                            hasSecretWrap = hasSecretWrap,
                            hasBio = false,
                            remainingTries = null,
                            focusInput = hasSecretWrap,
                        )
                        return
                    }
                    busy = true
                    worker.execute {
                        var fillKey: ByteArray? = null
                        try {
                            val sealed = PnBase64.decode(bioWrap.sealed)
                            fillKey = unlockedCipher.doFinal(sealed)
                            val items = store.loadUnlockedLogins(fillKey, account)
                            val keyCopy = fillKey.copyOf()
                            runOnUiThread {
                                busy = false
                                // Dismissed while unlocking: onDestroy already ran, so this copy is the last one.
                                if (isFinishing || isDestroyed) {
                                    FillCrypto.zeroize(keyCopy)
                                    return@runOnUiThread
                                }
                                clearActiveFillKey()
                                activeFillKey = keyCopy
                                handleUnlocked(items)
                            }
                        } catch (_: Exception) {
                            runOnUiThread {
                                busy = false
                                cardContainer.visibility = View.VISIBLE
                                renderUnlockForm(
                                    account = account,
                                    isPasscode = isPasscode,
                                    hasSecretWrap = hasSecretWrap,
                                    hasBio = false,
                                    remainingTries = null,
                                    focusInput = hasSecretWrap,
                                )
                            }
                        } finally {
                            FillCrypto.zeroize(fillKey)
                        }
                    }
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    // User tapped PIN/passcode fallback or cancelled biometrics:
                    // reveal the fallback form + focus PIN input if available; otherwise dismiss.
                    if (!hasSecretWrap) {
                        finishCancelled()
                        return
                    }
                    cardContainer.visibility = View.VISIBLE
                    focusFallbackInput()
                }
            },
        )

        val negativeText = if (hasSecretWrap) {
            if (isPasscode) getString(R.string.pn_af_use_passcode_instead) else getString(R.string.pn_af_use_pin_instead)
        } else {
            getString(R.string.pn_af_cancel)
        }
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle(getString(R.string.pn_af_unlock_title))
            .setSubtitle(getString(R.string.pn_af_biometric_prompt_reason))
            .setNegativeButtonText(negativeText)
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            .build()
        prompt.authenticate(info, BiometricPrompt.CryptoObject(cipher))
    }

    private fun renderHeader(title: String, subtitle: String? = null) {
        val isWeb = isVerifiedBrowser && !webHost.isNullOrBlank()
        cardContainer.addView(
            AutofillUiChrome.buildBrandHeader(
                context = this,
                title = title,
                subtitle = subtitle,
                isWebTarget = isWeb,
                onCancel = { finishCancelled() },
            ),
        )
    }

    private fun focusFallbackInput() {
        val input = pinFallbackInput ?: return
        input.post {
            if (!isFinishing && !isDestroyed) {
                input.requestFocus()
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                imm?.showSoftInput(input, 0)
            }
        }
    }

    private fun renderNotice(title: String, body: String, danger: Boolean = false) {
        cardContainer.visibility = View.VISIBLE
        pinFallbackInput = null
        cardContainer.removeAllViews()
        renderHeader(title)
        cardContainer.addView(
            TextView(this).apply {
                text = body
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                setTextColor(if (danger) color(R.color.pn_af_danger) else color(R.color.pn_af_text_muted))
                setPadding(0, dp(12), 0, dp(16))
            }
        )
        cardContainer.addView(
            Button(this).apply {
                text = getString(R.string.pn_af_done)
                isAllCaps = false
                background = roundedFill(color(R.color.pn_af_accent), dp(10))
                setTextColor(color(R.color.pn_af_accent_text))
                setOnClickListener { finishCancelled() }
            }
        )
    }

    private fun renderUnlockForm(
        account: String,
        isPasscode: Boolean,
        hasSecretWrap: Boolean,
        hasBio: Boolean,
        remainingTries: Int?,
        focusInput: Boolean = !hasBio,
    ) {
        pinFallbackInput = null
        cardContainer.removeAllViews()
        val targetLabel = webHost ?: callingPackage.ifBlank { null }
        renderHeader(getString(R.string.pn_af_unlock_title), targetLabel)

        if (hasBio) {
            val bioBtn = Button(this).apply {
                text = getString(R.string.pn_af_unlock_with_fingerprint)
                isAllCaps = false
                background = roundedFill(color(R.color.pn_af_accent), dp(10))
                setTextColor(color(R.color.pn_af_accent_text))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                ).apply { topMargin = dp(14) }
                setOnClickListener {
                    if (busy) return@setOnClickListener
                    val opened = store.openBioDecryptCipher()
                    if (opened != null) {
                        launchBiometricPrompt(account, opened.first, opened.second, isPasscode, hasSecretWrap)
                    } else {
                        renderUnlockForm(account, isPasscode, hasSecretWrap, hasBio = false, remainingTries = null)
                    }
                }
            }
            cardContainer.addView(bioBtn)
        }

        if (hasSecretWrap) {
            val promptLabel = if (isPasscode) {
                getString(R.string.pn_af_enter_passcode)
            } else {
                getString(R.string.pn_af_enter_pin)
            }
            cardContainer.addView(
                TextView(this).apply {
                    text = promptLabel
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                    setTextColor(color(R.color.pn_af_text_muted))
                    gravity = if (isPasscode) Gravity.START else Gravity.CENTER_HORIZONTAL
                    setPadding(0, dp(16), 0, dp(8))
                }
            )

            val input: EditText
            if (isPasscode) {
                input = EditText(this).apply {
                    importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
                    background = ContextCompat.getDrawable(this@UnlockActivity, R.drawable.pn_autofill_input_bg)
                    setPadding(dp(14), dp(12), dp(14), dp(12))
                    setTextColor(color(R.color.pn_af_text))
                    setHintTextColor(color(R.color.pn_af_text_muted))
                    hint = promptLabel
                    isSingleLine = true
                    inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                    imeOptions = EditorInfo.IME_ACTION_GO
                }
                cardContainer.addView(input)
            } else {
                val pinBoxes = AutofillUiChrome.buildPinBoxes(
                    context = this,
                    contentDesc = promptLabel,
                    isBusy = { busy },
                    onComplete = { pin -> submitSecret(account, pin, isPasscode = false, hasBio = hasBio) },
                )
                cardContainer.addView(pinBoxes.container)
                input = pinBoxes.input
            }

            if (remainingTries != null) {
                val resId = when {
                    isPasscode && remainingTries == 1 -> R.string.pn_af_wrong_passcode_remaining_one
                    isPasscode -> R.string.pn_af_wrong_passcode_remaining_other
                    remainingTries == 1 -> R.string.pn_af_wrong_pin_remaining_one
                    else -> R.string.pn_af_wrong_pin_remaining_other
                }
                val errText = getString(resId).replace("{{count}}", remainingTries.toString())
                cardContainer.addView(
                    TextView(this).apply {
                        text = errText
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                        setTextColor(color(R.color.pn_af_danger))
                        gravity = if (isPasscode) Gravity.START else Gravity.CENTER_HORIZONTAL
                        setPadding(0, dp(10), 0, 0)
                    }
                )
            }

            if (isPasscode) {
                val submitBtn = Button(this).apply {
                    text = getString(R.string.pn_af_unlock_title)
                    isAllCaps = false
                    background = roundedFill(color(R.color.pn_af_accent), dp(10))
                    setTextColor(color(R.color.pn_af_accent_text))
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                    ).apply { topMargin = dp(12) }
                    setOnClickListener {
                        submitSecret(account, input.text.toString(), isPasscode = true, hasBio = hasBio)
                    }
                }
                cardContainer.addView(submitBtn)
                input.setOnEditorActionListener { _, actionId, _ ->
                    if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE) {
                        submitSecret(account, input.text.toString(), isPasscode = true, hasBio = hasBio)
                        true
                    } else {
                        false
                    }
                }
            }
            pinFallbackInput = input
            if (focusInput) focusFallbackInput()
        } else {
            val note = if (isPasscode) {
                getString(R.string.pn_af_remote_passcode_changed_body)
            } else {
                getString(R.string.pn_af_remote_pin_changed_body)
            }
            cardContainer.addView(
                TextView(this).apply {
                    text = note
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                    setTextColor(color(R.color.pn_af_text_muted))
                    setPadding(0, dp(10), 0, 0)
                }
            )
        }
    }

    private fun submitSecret(account: String, secret: String, isPasscode: Boolean, hasBio: Boolean) {
        if (busy || secret.isEmpty()) return
        if (!isPasscode && secret.length != 4) return
        busy = true
        worker.execute {
            var fillKey: ByteArray? = null
            try {
                fillKey = store.unlockWithSecret(secret, account)
                val items = store.loadUnlockedLogins(fillKey, account)
                val keyCopy = fillKey.copyOf()
                runOnUiThread {
                    busy = false
                    // Dismissed while unlocking: onDestroy already ran, so this copy is the last one.
                    if (isFinishing || isDestroyed) {
                        FillCrypto.zeroize(keyCopy)
                        return@runOnUiThread
                    }
                    clearActiveFillKey()
                    activeFillKey = keyCopy
                    handleUnlocked(items)
                }
            } catch (e: WrongSecretException) {
                runOnUiThread {
                    busy = false
                    renderUnlockForm(account, isPasscode, hasSecretWrap = true, hasBio = hasBio, remainingTries = e.remaining)
                }
            } catch (_: LockedOutException) {
                runOnUiThread {
                    busy = false
                    meta = store.readMeta()
                    renderNotice(
                        getString(R.string.pn_af_locked_out_title),
                        getString(R.string.pn_af_locked_out_body),
                        danger = true,
                    )
                }
            } catch (_: Exception) {
                runOnUiThread {
                    busy = false
                    renderUnlockForm(account, isPasscode, hasSecretWrap = store.secretWrapFile.isFile, hasBio = hasBio, remainingTries = null)
                }
            } finally {
                FillCrypto.zeroize(fillKey)
            }
        }
    }

    private fun handleUnlocked(items: List<FillLoginEntry>) {
        unlockedItems = items
        val fillable = items.filter(::canPopulateRequestedFields)
        val siteMatches: List<FillLoginEntry>
        val unpinnedManual: List<FillLoginEntry>
        val canAutoFillSingle: Boolean

        if (isVerifiedBrowser && !webOrigin.isNullOrBlank()) {
            val exactHost = SiteMatcher.sortedForDisplay(SiteMatcher.matchExactHost(fillable, webOrigin!!))
            siteMatches = if (exactHost.isNotEmpty()) {
                exactHost
            } else {
                SiteMatcher.sortedForDisplay(SiteMatcher.matchLogins(fillable, webOrigin!!))
            }
            unpinnedManual = emptyList()
            // Never auto-fill a registrable-domain fallback without user selection.
            canAutoFillSingle = exactHost.size == 1 && siteMatches.size == 1
        } else if (callingPackage.isNotBlank() && !callingCertSha256.isNullOrBlank()) {
            siteMatches = SiteMatcher.sortedForDisplay(
                SiteMatcher.matchAndroidApp(fillable, callingPackage, callingCertSha256!!)
            )
            unpinnedManual = SiteMatcher.sortedForDisplay(
                SiteMatcher.matchUnpinnedAndroidApp(fillable, callingPackage)
                    .filter { m -> siteMatches.none { it.item == m.item } }
            )
            canAutoFillSingle = siteMatches.size == 1 && unpinnedManual.isEmpty()
        } else {
            siteMatches = emptyList()
            unpinnedManual = emptyList()
            canAutoFillSingle = false
        }

        if (canAutoFillSingle) {
            val single = siteMatches.first()
            if (buildConcreteDataset(single, inlineSpecs.firstOrNull(), copyTotpNow = false) != null) {
                clearActiveFillKey()
                completeWithLogin(single)
                return
            }
        }

        renderLoginPicker(siteMatches, unpinnedManual, fillable)
    }

    private fun canPopulateRequestedFields(entry: FillLoginEntry): Boolean {
        if (usernameIds.isNotEmpty() && entry.username.isNotEmpty()) return true
        if (passwordIds.isNotEmpty() && entry.password.isNotEmpty()) return true
        if (otpIds.isNotEmpty() && TotpGenerator.parse(entry.totp) != null) return true
        return false
    }

    private fun renderLoginPicker(
        exactMatches: List<FillLoginEntry>,
        unpinnedManual: List<FillLoginEntry>,
        allItems: List<FillLoginEntry>,
    ) {
        cardContainer.visibility = View.VISIBLE
        pinFallbackInput = null
        cardContainer.removeAllViews()
        val targetLabel = webHost ?: callingPackage.ifBlank { null }
        renderHeader(getString(R.string.pn_af_title), targetLabel)
        val canAddLogin = !meta?.inboxPublicB64.isNullOrBlank() && activeFillKey != null

        val searchBox = AutofillUiChrome.buildSearchBox(this, getString(R.string.pn_af_search_placeholder))
        cardContainer.addView(searchBox)

        if (canAddLogin) {
            val addTopBtn = AutofillUiChrome.buildSecondaryActionPill(
                this,
                "+ ${getString(R.string.pn_af_add_login)}",
            ) {
                renderAddLoginForm(exactMatches, unpinnedManual, allItems)
            }
            addTopBtn.layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { bottomMargin = dp(8) }
            cardContainer.addView(addTopBtn)
        }

        val listContainer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(340),
            )
            addView(listContainer)
        }
        cardContainer.addView(scroll)

        fun populate(query: String) {
            listContainer.removeAllViews()
            val q = query.trim()
            val filteredMatches = if (q.isEmpty()) exactMatches else SiteMatcher.searchLogins(exactMatches, q)
            val filteredUnpinned = if (q.isEmpty()) unpinnedManual else SiteMatcher.searchLogins(unpinnedManual, q)
            val matchIds = (filteredMatches + filteredUnpinned).map { it.item }.toSet()
            val filteredAll = SiteMatcher.sortedForDisplay(
                (if (q.isEmpty()) allItems else SiteMatcher.searchLogins(allItems, q))
                    .filter { !matchIds.contains(it.item) }
            ).take(80)

            var hasSection = false
            if (filteredMatches.isNotEmpty()) {
                val secTitle = getString(R.string.pn_af_for_this_site)
                listContainer.addView(AutofillUiChrome.buildSectionHeader(this, secTitle, isFirst = !hasSection))
                hasSection = true
                for (entry in filteredMatches) {
                    listContainer.addView(loginRow(entry, isMatchedSite = true) { completeWithLogin(entry) })
                }
            }

            if (filteredUnpinned.isNotEmpty()) {
                listContainer.addView(
                    AutofillUiChrome.buildSectionHeader(
                        this,
                        getString(R.string.pn_af_pin_app_confirm_title),
                        isFirst = !hasSection,
                    ),
                )
                hasSection = true
                for (entry in filteredUnpinned) {
                    listContainer.addView(loginRow(entry, isMatchedSite = false) { confirmAndFillUnpinned(entry) })
                }
            }

            if (filteredAll.isNotEmpty()) {
                listContainer.addView(
                    AutofillUiChrome.buildSectionHeader(
                        this,
                        getString(R.string.pn_af_all_logins),
                        isFirst = !hasSection,
                    ),
                )
                for (entry in filteredAll) {
                    listContainer.addView(loginRow(entry, isMatchedSite = false) { completeWithLogin(entry) })
                }
            }

            if (filteredMatches.isEmpty() && filteredUnpinned.isEmpty() && filteredAll.isEmpty()) {
                listContainer.addView(
                    TextView(this).apply {
                        text = getString(R.string.pn_af_no_matches)
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                        setTextColor(color(R.color.pn_af_text_muted))
                        setPadding(dp(4), dp(16), dp(4), dp(8))
                    }
                )
                if (canAddLogin) {
                    listContainer.addView(
                        AutofillUiChrome.buildPrimaryButton(
                            this,
                            "+ ${getString(R.string.pn_af_add_login)}",
                            topMarginDp = 6,
                        ) {
                            renderAddLoginForm(exactMatches, unpinnedManual, allItems)
                        }
                    )
                }
            }
        }

        populate("")
        searchBox.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                populate(s?.toString() ?: "")
            }
        })
    }

    private fun renderAddLoginForm(
        exactMatches: List<FillLoginEntry>,
        unpinnedManual: List<FillLoginEntry>,
        allItems: List<FillLoginEntry>,
    ) {
        cardContainer.visibility = View.VISIBLE
        pinFallbackInput = null
        cardContainer.removeAllViews()
        val targetLabel = webHost ?: callingPackage.ifBlank { null }
        cardContainer.addView(
            AutofillUiChrome.buildBrandHeader(
                context = this,
                title = getString(R.string.pn_af_add_login),
                subtitle = targetLabel,
                isWebTarget = isVerifiedBrowser,
                onCancel = { renderLoginPicker(exactMatches, unpinnedManual, allItems) },
            )
        )
        val handle = AutofillUiChrome.buildInlineAddLoginForm(
            context = this,
            initialName = webHost ?: callingPackage.ifBlank { "" },
            initialUrl = if (isVerifiedBrowser) (webOrigin ?: "") else "",
            readOnlyPackageLabel = if (!isVerifiedBrowser && callingPackage.isNotBlank()) callingPackage else null,
            isEditableWebUrl = isVerifiedBrowser,
            initialUsername = initialUsername,
            actionLabel = getString(R.string.pn_af_save_and_fill),
        ) { name, enteredUrl, username, password ->
            sealAddLoginAndFill(name, enteredUrl, username, password)
        }
        val scroll = ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = dp(8) }
            addView(handle.content)
        }
        cardContainer.addView(scroll)
    }

    private fun sealAddLoginAndFill(
        name: String,
        enteredUrl: String,
        username: String,
        password: String,
    ) {
        val account = meta?.account
        val fillKey = activeFillKey
        if (account.isNullOrBlank() || fillKey == null || password.isEmpty() || password.length > 1000) {
            finishCancelled()
            return
        }
        val cleanUrl = if (isVerifiedBrowser) SaveActivity.normalizeWebUrl(enteredUrl) else ""
        val androidUri = if (!isVerifiedBrowser && callingPackage.isNotBlank() && !callingCertSha256.isNullOrBlank()) {
            "androidapp://$callingPackage#sha256:$callingCertSha256"
        } else {
            null
        }
        val rowId = runCatching {
            SaveActivity.sealLoginToOutbox(
                store = store,
                name = name,
                webUrl = cleanUrl,
                extraAndroidAppUri = androidUri,
                username = username,
                password = password,
            )
        }.getOrNull()
        if (rowId == null) {
            finishCancelled()
            return
        }
        val fallbackName = SiteMatcher.matchableHost(cleanUrl)
            ?: webHost
            ?: callingPackage.ifBlank { username }
        val entryUrls = buildList {
            if (cleanUrl.isNotEmpty()) add(cleanUrl)
            if (!androidUri.isNullOrBlank()) add(androidUri)
        }
        val optimistic = FillLoginEntry(
            item = "pending:$rowId",
            name = PasskeyAuthenticator.clipUtf16(name.trim().ifEmpty { fallbackName }, 1000),
            pinned = false,
            username = PasskeyAuthenticator.clipUtf16(username, 1000),
            password = password,
            totp = "",
            urls = entryUrls,
        )
        runCatching { store.upsertPendingLogin(optimistic, fillKey, account) }
        clearActiveFillKey()
        completeWithLogin(optimistic)
    }

    private fun confirmAndFillUnpinned(entry: FillLoginEntry) {
        val msg = getString(R.string.pn_af_pin_app_confirm_body)
            .replace("{{name}}", entry.name)
            .replace("{{package}}", callingPackage)
        AlertDialog.Builder(this)
            .setTitle(getString(R.string.pn_af_pin_app_confirm_title))
            .setMessage(msg)
            .setPositiveButton(getString(R.string.pn_af_pin_app_confirm_button)) { _, _ ->
                sealAppPinToOutbox(entry)
                completeWithLogin(entry)
            }
            .setNegativeButton(getString(R.string.pn_af_cancel), null)
            .show()
    }

    private fun sealAppPinToOutbox(entry: FillLoginEntry) {
        val account = meta?.account ?: return
        val inboxPubB64 = meta?.inboxPublicB64 ?: return
        val fillKey = activeFillKey ?: return
        val cert = callingCertSha256 ?: return
        if (callingPackage.isBlank() || !FillCrypto.isValidAccount(account) || !FillCrypto.isValidUuid(entry.item)) return
        runCatching {
            val pinnedUri = "androidapp://$callingPackage#sha256:$cert"
            val rowId = java.util.UUID.randomUUID().toString().lowercase()
            val rawBaseUrl = entry.urls.firstOrNull {
                it.startsWith("https://", ignoreCase = true) || it.startsWith("http://", ignoreCase = true)
            } ?: ""
            val baseUrl = if (rawBaseUrl.length <= 4096) rawBaseUrl else ""
            val editJson = org.json.JSONObject().apply {
                put("v", 1)
                put("id", rowId)
                put("item", entry.item)
                put("set", org.json.JSONObject())
                put("addPasskeys", org.json.JSONArray())
                put("addExtraUrls", org.json.JSONArray().put(pinnedUri))
                put(
                    "base",
                    org.json.JSONObject().apply {
                        put("name", PasskeyAuthenticator.clipUtf16(entry.name, 1000))
                        put("username", PasskeyAuthenticator.clipUtf16(entry.username, 1000))
                        put("url", baseUrl)
                    }
                )
                put(
                    "phoneProof",
                    FillCrypto.phoneLoginEditProof(fillKey, account, rowId, entry.item, this),
                )
            }
            val padded = FillCrypto.padJsonBytes(
                editJson.toString().toByteArray(java.nio.charset.StandardCharsets.UTF_8),
                maxBytes = 1_572_864,
            )
            val wire = FillCrypto.sealInbox(
                plaintext = padded,
                inboxPublic = PnBase64.decode(inboxPubB64),
                account = account,
                rowId = rowId,
                kind = "loginedit",
            )
            store.writeOutboxItem(rowId, "loginedit", wire)
            if (!entry.urls.contains(pinnedUri)) {
                store.upsertPendingLogin(entry.copy(urls = entry.urls + pinnedUri), fillKey, account)
            }
        }
    }

    private fun loginRow(entry: FillLoginEntry, isMatchedSite: Boolean, onClick: () -> Unit): View {
        val hasTotp = TotpGenerator.parse(entry.totp) != null
        val hasPasskey = entry.passkeys.isNotEmpty()
        val badges = buildList {
            if (hasPasskey) add(getString(R.string.pn_af_badge_passkey))
            if (hasTotp) add(getString(R.string.pn_af_badge_totp))
        }
        return AutofillUiChrome.buildLoginTile(
            context = this,
            title = entry.name.ifBlank { entry.urls.firstOrNull() ?: getString(R.string.pn_af_title) },
            subtitle = entry.username,
            isMatchedSite = isMatchedSite,
            badges = badges,
            onClick = onClick,
        )
    }

    private fun buildConcreteDataset(
        entry: FillLoginEntry,
        specObj: Any?,
        copyTotpNow: Boolean,
    ): Dataset? {
        val totpCode = TotpGenerator.parse(entry.totp)?.let {
            TotpGenerator.generateCode(it, System.currentTimeMillis())
        }

        val title = entry.name.ifBlank { entry.urls.firstOrNull() ?: getString(R.string.pn_af_title) }
        val presentation = RemoteViews(packageName, R.layout.pn_autofill_row).apply {
            setTextViewText(R.id.pn_af_row_title, title)
            setTextViewText(R.id.pn_af_row_subtitle, entry.username)
        }
        val inlinePresentation = PnAutofillService.buildInlinePresentationForSpec(
            context = this,
            specObj = specObj,
            title = title,
            subtitle = entry.username,
            attributionIntent = PnAutofillService.buildAttributionPendingIntent(this),
        )

        var setAny = false
        val dataset = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val presBuilder = Presentations.Builder()
                .setMenuPresentation(presentation)
            if (inlinePresentation != null) {
                presBuilder.setInlinePresentation(inlinePresentation)
            }
            val presentations = presBuilder.build()
            val dsBuilder = Dataset.Builder()
            fun addField(id: AutofillId, value: String) {
                dsBuilder.setField(
                    id,
                    Field.Builder()
                        .setValue(AutofillValue.forText(value))
                        .setFilter(PnAutofillService.MATCH_ANY_FILTER)
                        .setPresentations(presentations)
                        .build(),
                )
                setAny = true
            }
            if (entry.username.isNotEmpty()) {
                for (id in usernameIds) addField(id, entry.username)
            }
            if (entry.password.isNotEmpty()) {
                for (id in passwordIds) addField(id, entry.password)
            }
            if (!totpCode.isNullOrEmpty()) {
                for (id in otpIds) addField(id, totpCode)
            }
            if (!setAny) return null
            dsBuilder.build()
        } else {
            @Suppress("DEPRECATION")
            val dsBuilder = Dataset.Builder(presentation)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && inlinePresentation != null) {
                @Suppress("DEPRECATION")
                dsBuilder.setInlinePresentation(inlinePresentation)
            }
            if (entry.username.isNotEmpty()) {
                for (id in usernameIds) {
                    @Suppress("DEPRECATION")
                    dsBuilder.setValue(id, AutofillValue.forText(entry.username), PnAutofillService.MATCH_ANY_FILTER, presentation)
                    setAny = true
                }
            }
            if (entry.password.isNotEmpty()) {
                for (id in passwordIds) {
                    @Suppress("DEPRECATION")
                    dsBuilder.setValue(id, AutofillValue.forText(entry.password), PnAutofillService.MATCH_ANY_FILTER, presentation)
                    setAny = true
                }
            }
            if (!totpCode.isNullOrEmpty()) {
                for (id in otpIds) {
                    @Suppress("DEPRECATION")
                    dsBuilder.setValue(id, AutofillValue.forText(totpCode), PnAutofillService.MATCH_ANY_FILTER, presentation)
                    setAny = true
                }
            }
            if (!setAny) return null
            dsBuilder.build()
        }
        if (copyTotpNow && !totpCode.isNullOrEmpty()) {
            AutofillUiChrome.copySensitiveTotp(this, totpCode)
        }
        return dataset
    }

    private fun completeWithLogin(entry: FillLoginEntry) {
        clearActiveFillKey()
        val dataset = buildConcreteDataset(entry, inlineSpecs.firstOrNull(), copyTotpNow = true)
        if (dataset == null) {
            finishCancelled()
            return
        }
        AutofillRequestVault.removeFill(requestToken)
        val resultIntent = Intent().apply {
            putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, dataset)
        }
        setResult(Activity.RESULT_OK, resultIntent)
        finish()
    }

    private fun finishCancelled() {
        clearActiveFillKey()
        setResult(Activity.RESULT_CANCELED)
        finish()
    }

    private fun color(resId: Int): Int = ContextCompat.getColor(this, resId)

    private fun roundedFill(fillColor: Int, radiusPx: Int): android.graphics.drawable.GradientDrawable =
        android.graphics.drawable.GradientDrawable().apply {
            shape = android.graphics.drawable.GradientDrawable.RECTANGLE
            cornerRadius = radiusPx.toFloat()
            setColor(fillColor)
        }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()
}
