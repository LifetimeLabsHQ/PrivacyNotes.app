package app.privacynotes.phoneautofill

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.service.autofill.Dataset
import android.service.autofill.Field
import android.service.autofill.Presentations
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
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
import androidx.activity.OnBackPressedCallback
import androidx.annotation.RequiresApi
import androidx.appcompat.app.AlertDialog
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.widget.doAfterTextChanged
import app.privacynotes.phoneautofill.AutofillUiChrome as Ui
import app.privacynotes.phoneautofill.AutofillUiChrome.Filter
import java.util.concurrent.Executors

/**
 * Translucent, FLAG_SECURE native unlock and credential picker overlay hosted
 * by Android AutofillService. Prompts BIOMETRIC_STRONG with CryptoObject or
 * falls back to the app PIN / passcode (never the Android lockscreen PIN).
 */
@RequiresApi(Build.VERSION_CODES.O)
class UnlockActivity : AutofillActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var store: FillStore
    private lateinit var outboxSession: java.io.Closeable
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
    private var unlocked: FillCopyPayload? = null
    private var checkoutFields: List<ParsedField> = emptyList()
    private var backAction: (() -> Unit)? = null
    private var filter = Filter.ALL
    private var search = ""
    private val target get() = webHost ?: callingPackage
    private val canSave get() = !meta?.inboxPublicB64.isNullOrBlank() && activeFillKey != null
    private var activeFillKey: ByteArray? = null
    private var busy: Boolean = false
    private var biometricInFlight: Boolean = false
    private var autoBioAttempted: Boolean = false
    private var pinFallbackInput: EditText? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        // Set FLAG_SECURE on release builds before any view attaches so screenshots and recents never leak secrets.
        applyAutofillFlagSecure(this)
        super.onCreate(savedInstanceState)

        store = FillStore.forApp(this)
        outboxSession = store.beginOutboxSession()
        if (!readRequestFromVault()) {
            finishCancelled()
            return
        }
        buildRootShell()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = backAction?.invoke() ?: finishCancelled()
        })

        meta = store.readMeta()
        renderInitialState()
    }

    override fun onStop() {
        super.onStop()
        if (shouldTearDownOnStop(isChangingConfigurations, unlocked != null, activeFillKey != null, biometricInFlight)) {
            unlocked = null
            backAction = null
            pinFallbackInput?.text?.clear()
            pinFallbackInput = null
            search = ""
            if (::cardContainer.isInitialized) cardContainer.removeAllViews()
            clearActiveFillKey()
            if (!isFinishing) finishCancelled()
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        unlocked = null
        backAction = null
        pinFallbackInput?.text?.clear()
        pinFallbackInput = null
        initialUsername = ""
        search = ""
        if (::cardContainer.isInitialized) cardContainer.removeAllViews()
        clearActiveFillKey()
        worker.shutdownNow()
        outboxSession.close()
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
        checkoutFields = pending.checkoutFields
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
            background = Ui.roundedFill(color(R.color.pn_vault_surface0), dp(22))
            setPadding(dp(14), dp(16), dp(14), dp(16))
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
                    biometricInFlight = false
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
                            loadAndDeliver(fillKey, account)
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
                    biometricInFlight = false
                    // Also fires when the user taps the PIN/passcode fallback or cancels biometrics.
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
        biometricInFlight = true
        try {
            prompt.authenticate(info, BiometricPrompt.CryptoObject(cipher))
        } catch (e: Exception) {
            biometricInFlight = false
            throw e
        }
    }

    private fun renderHeader(title: String, subtitle: String? = null) {
        val isWeb = isVerifiedBrowser && !webHost.isNullOrBlank()
        cardContainer.addView(
            Ui.buildBrandHeader(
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
                setTextColor(if (danger) color(R.color.pn_vault_danger) else color(R.color.pn_vault_text_muted))
                setPadding(0, dp(12), 0, dp(16))
            }
        )
        cardContainer.addView(
            Button(this).apply {
                text = getString(R.string.pn_af_done)
                isAllCaps = false
                background = Ui.roundedFill(color(R.color.pn_vault_accent_fill), dp(10))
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
                background = Ui.roundedFill(color(R.color.pn_vault_accent_fill), dp(10))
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
                    setTextColor(color(R.color.pn_vault_text_muted))
                    gravity = if (isPasscode) Gravity.START else Gravity.CENTER_HORIZONTAL
                    setPadding(0, dp(16), 0, dp(8))
                }
            )

            val input: EditText
            if (isPasscode) {
                input = Ui.buildPasscode(this, promptLabel)
                cardContainer.addView(input)
            } else {
                val pinBoxes = Ui.buildPinBoxes(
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
                        setTextColor(color(R.color.pn_vault_danger))
                        gravity = if (isPasscode) Gravity.START else Gravity.CENTER_HORIZONTAL
                        setPadding(0, dp(10), 0, 0)
                    }
                )
            }

            if (isPasscode) {
                val submitBtn = Button(this).apply {
                    text = getString(R.string.pn_af_unlock_title)
                    isAllCaps = false
                    background = Ui.roundedFill(color(R.color.pn_vault_accent_fill), dp(10))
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
                    setTextColor(color(R.color.pn_vault_text_muted))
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
            runSecretUnlock(store, secret, account,
                onRetry = { remaining ->
                    busy = false
                    val hasSecret = remaining != null || store.secretWrapFile.isFile
                    renderUnlockForm(account, isPasscode, hasSecret, hasBio, remaining)
                },
                onLockout = {
                    busy = false
                    meta = store.readMeta()
                    renderNotice(getString(R.string.pn_af_locked_out_title), getString(R.string.pn_af_locked_out_body), danger = true)
                },
            ) { fillKey ->
                loadAndDeliver(fillKey, account)
            }
        }
    }

    private fun loadAndDeliver(fillKey: ByteArray, account: String) {
        val items = store.loadUnlockedPayload(fillKey, account)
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
    }

    private fun handleUnlocked(payload: FillCopyPayload) {
        unlocked = payload
        if (checkoutFields.any { it.kind.isCard }) filter = Filter.CARDS
        else if (checkoutFields.any { it.kind != ParsedFieldKind.EMAIL }) filter = Filter.IDENTITIES
        showPicker(initial = true)
    }

    private fun showPicker(initial: Boolean = false) {
        val payload = unlocked ?: return
        val fillable = payload.items.filter(::canPopulateRequestedFields)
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
            // Auto-fill without a tap needs exactly one exact-host match.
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
            if (initial && allowAutomaticLogin(checkoutFields, passwordIds.isNotEmpty())) {
                completeWithLogin(siteMatches.first())
                return
            }
        }

        renderLoginPicker(siteMatches, unpinnedManual, payload)
    }

    private fun canPopulateRequestedFields(entry: FillLoginEntry): Boolean {
        if (usernameIds.isNotEmpty() && entry.username.isNotEmpty()) return true
        if (passwordIds.isNotEmpty() && entry.password.isNotEmpty()) return true
        if (otpIds.isNotEmpty() && TotpGenerator.hasCode(entry.totp)) return true
        return false
    }

    internal fun showSheet(
        title: String, body: View, back: () -> Unit, subtitle: String? = target, footer: View? = null,
    ) {
        backAction = back
        cardContainer.removeAllViews()
        cardContainer.addView(Ui.buildBrandHeader(this, title, subtitle, isVerifiedBrowser, back, R.string.pn_af_back))
        cardContainer.addView(ScrollView(this).apply { addView(body) },
            LinearLayout.LayoutParams(-1, -2, 1f).apply { topMargin = dp(10) })
        if (footer != null) cardContainer.addView(footer)
    }

    internal fun openGenerator(
        site: String? = webHost,
        mode: AutofillGeneratorSheet.Mode = AutofillGeneratorSheet.Mode.PASSWORD,
        use: ((String) -> Unit)? = null,
    ) {
        // Keep drafts in the detached form, never in a Bundle or an Intent.
        val previous = List(cardContainer.childCount) { cardContainer.getChildAt(it) }
        val previousBack = backAction
        val back = {
            cardContainer.removeAllViews()
            previous.forEach { cardContainer.addView(it) }
            backAction = previousBack
        }
        AutofillGeneratorSheet(this, meta?.isPro == true, site, unlocked?.aliasConfig, back, use).show(mode)
    }

    private fun renderLoginPicker(
        matches: List<FillLoginEntry>, manual: List<FillLoginEntry>, payload: FillCopyPayload,
    ) {
        backAction = null
        cardContainer.visibility = View.VISIBLE
        pinFallbackInput = null
        cardContainer.removeAllViews()
        val header = Ui.buildBrandHeader(this, getString(R.string.pn_af_title), target, isVerifiedBrowser, ::finishCancelled)
        cardContainer.addView(header)
        val actions = Ui.row(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = dp(10) }
        }
        actions.addView(
            Ui.buildSecondaryActionPill(this, getString(R.string.pn_af_generator_title)) { openGenerator() },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                if (canSave) marginEnd = dp(8)
            },
        )
        if (canSave) {
            actions.addView(
                Ui.buildSecondaryActionPill(this, "+ " + getString(R.string.pn_af_add_login)) { editLogin(null) }.apply {
                    contentDescription = getString(R.string.pn_af_add_login)
                },
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
            )
        }
        cardContainer.addView(actions)
        val searchBox = Ui.buildSearchBox(this, getString(android.R.string.search_go))
        searchBox.setText(search)
        cardContainer.addView(searchBox)
        val list = Ui.column(this).apply {
            background = Ui.roundedFill(color(R.color.pn_vault_surface1), dp(14))
            setPadding(dp(5), 0, dp(5), 0)
        }
        val scroll = ScrollView(this).apply { addView(list) }
        val browser = AutofillFieldBrowserSheet(this, checkoutFields) { showPicker() }
        val marked = (matches + manual).map { it.item }.toSet()
        val remaining = SiteMatcher.sortedForDisplay(payload.items.filterNot { it.item in marked })
        fun populate() {
            searchBox.hint = when (filter) {
                Filter.ALL -> getString(android.R.string.search_go)
                Filter.LOGINS -> getString(R.string.pn_af_search_placeholder)
                else -> getString(android.R.string.search_go) + " · " + getString(filter.label)
            }
            list.removeAllViews()
            scroll.scrollTo(0, 0)
            val q = search.trim()
            fun section(title: Int, items: List<FillLoginEntry>, matched: Boolean = false) {
                val rows = SiteMatcher.searchLogins(items, q, 80)
                if (rows.isEmpty()) return
                list.addView(Ui.buildSectionHeader(this, getString(title), list.childCount == 0))
                rows.forEach { list.addView(loginRow(it, matched)) }
            }
            if (filter == Filter.ALL || filter == Filter.LOGINS) {
                section(R.string.pn_af_for_this_site, matches, true)
                section(R.string.pn_af_pin_app_confirm_title, manual)
                section(R.string.pn_af_all_logins, remaining)
            }
            if (filter == Filter.ALL || filter == Filter.CARDS) browser.cards(list, payload.cards, q, filter == Filter.CARDS)
            if (filter == Filter.ALL || filter == Filter.IDENTITIES) browser.identities(list, payload.identities, q, filter == Filter.IDENTITIES)
            if (list.childCount == 0) list.addView(Ui.buildFieldLabel(this, getString(R.string.pn_af_no_matches)))
        }
        cardContainer.addView(Ui.filterBar(this, filter) {
            filter = it
            populate()
        })
        cardContainer.addView(scroll, LinearLayout.LayoutParams(-1, dp(360), 1f))
        populate()
        searchBox.doAfterTextChanged {
            search = it.toString()
            populate()
        }
    }

    internal fun canFillNewLogin(username: String) =
        passwordIds.isNotEmpty() || (usernameIds.isNotEmpty() && username.isNotEmpty())

    private fun editLogin(old: FillLoginEntry?) {
        val back = { if (old == null) showPicker() else inspect(old) }
        val appUri = if (!isVerifiedBrowser && !callingCertSha256.isNullOrBlank()) {
            "androidapp://$callingPackage#sha256:$callingCertSha256"
        } else null
        AutofillAddLoginSheet(this, old, back) { draft ->
            val key = activeFillKey ?: return@AutofillAddLoginSheet false
            val next = runCatching { store.queueLogin(requireNotNull(meta), key, draft, old, appUri) }
                .getOrNull() ?: return@AutofillAddLoginSheet false
            if (old == null && canFillNewLogin(next.username)) {
                completeWithLogin(next)
            } else {
                unlocked = unlocked?.let { payload ->
                    val items = if (old == null) payload.items + next else payload.items.map { if (it.item == next.item) next else it }
                    payload.copy(items = items)
                }
                if (next != old) android.widget.Toast.makeText(this, R.string.pn_af_saved_changes_queued,
                    android.widget.Toast.LENGTH_SHORT).show()
                inspect(next)
            }
            true
        }.show(old?.name ?: target, old?.website ?: webOrigin.orEmpty(), old?.username ?: initialUsername,
            if (old == null && !isVerifiedBrowser) callingPackage else null)
    }

    private fun fillAction(entry: FillLoginEntry): (() -> Unit)? {
        if (!canPopulateRequestedFields(entry)) return null
        val cert = callingCertSha256
        val needsConfirmation = !isVerifiedBrowser && !cert.isNullOrBlank() &&
            SiteMatcher.matchUnpinnedAndroidApp(listOf(entry), callingPackage).isNotEmpty() &&
            SiteMatcher.matchAndroidApp(listOf(entry), callingPackage, cert).isEmpty()
        return { if (needsConfirmation) confirmAndFillUnpinned(entry) else completeWithLogin(entry) }
    }

    private fun inspect(entry: FillLoginEntry) {
        val edit = if (canSave && FillCrypto.isValidUuid(entry.item)) ({ editLogin(entry) }) else null
        AutofillItemDetailSheet(this) { showPicker() }.show(entry, fillAction(entry), edit)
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
            .protectedConfirmation().show()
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

    private fun loginRow(entry: FillLoginEntry, matched: Boolean): View {
        val details = { inspect(entry) }
        return Ui.buildLoginTile(
            context = this,
            title = entry.name.ifBlank { entry.urls.firstOrNull() ?: getString(R.string.pn_af_title) },
            subtitle = entry.username,
            isMatchedSite = matched,
            badges = entry.badges(this),
            hostHint = if (isVerifiedBrowser) SiteMatcher.nonExactSavedHost(entry, webOrigin ?: webHost) else null,
            preview = liveCode(this, entry.totp, compact = true),
            onInspect = details,
            onClick = fillAction(entry) ?: details,
        )
    }

    private fun completeWithLogin(entry: FillLoginEntry) {
        val otp = TotpGenerator.withParams(entry.totp) { TotpGenerator.generateCode(it, System.currentTimeMillis()) }
        val values = linkedMapOf<AutofillId, AutofillValue>()
        fun include(ids: List<AutofillId>, text: String) {
            if (text.isNotEmpty()) ids.forEach { values[it] = AutofillValue.forText(text) }
        }
        include(usernameIds, entry.username)
        include(passwordIds, entry.password)
        include(otpIds, otp.orEmpty())
        if (values.isEmpty()) return finishCancelled()
        if (otp != null) Ui.copySensitiveTotp(this, otp)
        completeFields(values)
    }

    @Suppress("DEPRECATION")
    internal fun completeFields(values: Map<AutofillId, AutofillValue>) {
        if (activeFillKey == null || values.isEmpty()) return finishCancelled()
        clearActiveFillKey()
        val title = getString(R.string.pn_af_title)
        val presentation = RemoteViews(packageName, R.layout.pn_autofill_row).apply {
            setTextViewText(R.id.pn_af_row_title, title)
            setTextViewText(R.id.pn_af_row_subtitle, target)
        }
        val inline = PnAutofillService.buildInlinePresentationForSpec(
            this, inlineSpecs.firstOrNull(), title, "", PnAutofillService.buildAttributionPendingIntent(this))
        val dataset = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val presentations = Presentations.Builder().setMenuPresentation(presentation).apply {
                if (inline != null) setInlinePresentation(inline)
            }.build()
            Dataset.Builder().apply {
                for ((id, value) in values) setField(id, Field.Builder().setValue(value)
                    .setFilter(PnAutofillService.MATCH_ANY_FILTER).setPresentations(presentations).build())
            }.build()
        } else {
            Dataset.Builder(presentation).apply {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && inline != null) setInlinePresentation(inline)
                for ((id, value) in values) setValue(id, value, PnAutofillService.MATCH_ANY_FILTER, presentation)
            }.build()
        }
        AutofillRequestVault.removeFill(requestToken)
        setResult(Activity.RESULT_OK, Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, dataset))
        finish()
    }

    private fun finishCancelled() {
        clearActiveFillKey()
        setResult(Activity.RESULT_CANCELED)
        finish()
    }

    private fun color(resId: Int): Int = ContextCompat.getColor(this, resId)

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()
}

internal fun AutofillActivity.runSecretUnlock(
    store: FillStore, secret: String, account: String,
    onRetry: (remainingTries: Int?) -> Unit,
    onLockout: () -> Unit,
    onUnlocked: (fillKey: ByteArray) -> Unit,
) {
    var fillKey: ByteArray? = null
    try {
        fillKey = store.unlockWithSecret(secret, account)
        onUnlocked(fillKey)
    } catch (e: WrongSecretException) {
        runOnUiThread { onRetry(e.remaining) }
    } catch (_: LockedOutException) {
        runOnUiThread { onLockout() }
    } catch (_: Exception) {
        runOnUiThread { onRetry(null) }
    } finally {
        FillCrypto.zeroize(fillKey)
    }
}

// The store owns pending generations and the passkey indexes. Keep its merge
// and the bounded main-copy read in a single snapshot.
internal fun FillStore.loadUnlockedPayload(key: ByteArray, account: String): FillCopyPayload = synchronized(FillStore.STORE_LOCK) {
    val items = loadUnlockedLogins(key, account)
    val bytes = copyFile.inputStream().use { stream ->
        val size = stream.channel.size()
        require(size in 0L..(FillCrypto.MAX_PLAINTEXT_BYTES + 33L))
        ByteArray(size.toInt()).also { java.io.DataInputStream(stream).readFully(it) }
    }
    FillCrypto.openFillCopy(bytes, key, account).copy(items = items)
}

internal fun allowAutomaticLogin(checkout: List<ParsedField>, hasPassword: Boolean) =
    checkout.isEmpty() || (hasPassword && checkout.all { it.kind == ParsedFieldKind.EMAIL })
