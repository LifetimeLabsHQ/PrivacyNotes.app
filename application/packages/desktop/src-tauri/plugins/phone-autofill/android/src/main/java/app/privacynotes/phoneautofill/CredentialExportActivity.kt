package app.privacynotes.phoneautofill

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.annotation.RequiresApi
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.credentials.provider.CallingAppInfo
import androidx.credentials.providerevents.IntentHandler
import androidx.credentials.providerevents.exception.ImportCredentialsException
import androidx.credentials.providerevents.exception.ImportCredentialsUnknownErrorException
import androidx.credentials.providerevents.transfer.CredentialTypes
import androidx.credentials.providerevents.transfer.ImportCredentialsResponse
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * The checks the export runs before it shows anything, as pure functions so
 * the JVM tests reach them without an Activity.
 */
object CxpExportGuard {
    /** Google Play services' release signing certificate (SHA-256), the one
     *  caller besides the importing app itself that may start the export. */
    const val GMS_CERT_SHA256 = "f0fd6c5b410f25cb25c3b53346c8972fae30f8ee7411df910480ad6b2d60db83"

    /** The credential types the fill copy holds; a request for none of them gets nothing. */
    private val CORE_TYPES = setOf(
        CredentialTypes.CREDENTIAL_TYPE_BASIC_AUTH,
        CredentialTypes.CREDENTIAL_TYPE_PUBLIC_KEY,
        CredentialTypes.CREDENTIAL_TYPE_TOTP,
    )

    fun isPlaySigner(cert: String?): Boolean = sameSecret(cert?.lowercase(), GMS_CERT_SHA256)

    /** Constant-time comparison, so the entry id never leaks through timing. */
    fun sameSecret(a: String?, b: String?): Boolean {
        if (a.isNullOrEmpty() || b.isNullOrEmpty()) return false
        return MessageDigest.isEqual(a.toByteArray(StandardCharsets.UTF_8), b.toByteArray(StandardCharsets.UTF_8))
    }

    /**
     * Started by Google Play services (pinned certificate) or by the importing
     * app itself, and the importing app's certificate as the request states it
     * is the one installed under that name. Fails closed on anything missing.
     */
    fun isTrustedCaller(
        callingPackage: String?,
        callingCertSha256: String?,
        importerPackage: String?,
        importerClaimedCertSha256: String?,
        importerLiveCertSha256: String?,
        ownPackage: String,
    ): Boolean {
        if (importerPackage.isNullOrBlank() || importerPackage == ownPackage) return false
        if (!sameSecret(importerClaimedCertSha256?.lowercase(), importerLiveCertSha256?.lowercase())) return false
        val gms = CredentialExportRegistry.GMS_PACKAGE
        if (importerPackage == gms && !isPlaySigner(importerLiveCertSha256)) return false
        return if (callingPackage == gms) isPlaySigner(callingCertSha256) else callingPackage == importerPackage
    }

    /** A `content://` URI without user info, whose provider belongs to the
     *  importing app and not to PrivacyNotes. */
    fun isSafeTransferUri(
        scheme: String?,
        userInfo: String?,
        authority: String?,
        encodedAuthority: String?,
        providerPackage: String?,
        importerPackage: String?,
        ownPackage: String,
    ): Boolean {
        if (scheme != "content" || userInfo != null) return false
        if (authority.isNullOrEmpty() || authority != encodedAuthority) return false
        if (providerPackage.isNullOrEmpty() || importerPackage.isNullOrEmpty()) return false
        return providerPackage == importerPackage && providerPackage != ownPackage
    }

    /** The types to send: what the request asks for among what the fill copy holds. */
    fun exportTypes(requested: Set<String>): Set<String> {
        if (requested.none { it in CORE_TYPES }) return emptySet()
        return requested.filter { it in CORE_TYPES || it == CredentialTypes.CREDENTIAL_TYPE_CUSTOM_FIELDS }.toSet()
    }

    /** An app label fit to show: no control or format characters (so no
     *  right-to-left override), one line, at most 64 characters. */
    fun displayLabel(raw: CharSequence?, fallback: String): String {
        val clean = (raw?.toString() ?: "")
            .map { if (Character.isISOControl(it)) ' ' else it }
            .filter { Character.getType(it) != Character.FORMAT.toInt() }
            .joinToString("")
            .replace(Regex("\\s+"), " ")
            .trim()
            .take(64)
        return clean.ifEmpty { fallback }
    }

    /** The package name goes in first, so a label that holds `{{packageName}}`
     *  stays literal text and cannot pose as another package. */
    fun formatPrompt(template: String, app: String, packageName: String): String =
        template.replace("{{packageName}}", packageName).replace("{{app}}", app)
}

/**
 * How one export ends, settled once by whichever comes first: a cancel (button,
 * tap outside, Back, the screen going away) or the send. A cancel that wins stops
 * a send still unlocking before it writes; one after the write started changes
 * nothing, so the importing app never gets the document under a "cancelled" answer.
 */
class CxpExportOutcome {
    private val state = AtomicInteger(OPEN)

    /** True when this call cancelled the export. */
    fun cancel(): Boolean = state.compareAndSet(OPEN, CANCELLED)

    /** True when the send may write: nothing cancelled it first. */
    fun claimSend(): Boolean = state.compareAndSet(OPEN, SENDING)

    val isCancelled: Boolean get() = state.get() == CANCELLED

    private companion object {
        const val OPEN = 0
        const val CANCELLED = 1
        const val SENDING = 2
    }
}

/**
 * Exported, FLAG_SECURE overlay the system starts when another app imports
 * from the PrivacyNotes entry (`CredentialExportRegistry`). Before it shows
 * anything it checks the caller, the importing app's certificate, the entry id
 * and the transfer URI. Then a fresh BiometricPrompt or the app PIN/passcode
 * (10-try wipe) opens the fill copy, and one CXF 1.0 document (at most 8 MiB)
 * goes to the importing app's URI. Zero network calls.
 */
@RequiresApi(Build.VERSION_CODES.O)
class CredentialExportActivity : AutofillActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val outcome = CxpExportOutcome()
    private lateinit var store: FillStore
    private lateinit var cardContainer: LinearLayout

    private var transferUri: Uri? = null
    private var types: Set<String> = emptySet()
    private var appLabel: String = ""
    private var importerPackage: String = ""
    private var busy = false
    /** A biometric prompt is open or opening: a second tap before it shows opens no second one. */
    private var biometricInFlight = false
    private var pinInput: EditText? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        // Before any view attaches on release builds: no screenshots, no recents thumbnail.
        applyAutofillFlagSecure(this)
        super.onCreate(savedInstanceState)
        // Until the export succeeds, every way out (back, a kill) answers "cancelled".
        setResult(Activity.RESULT_CANCELED)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = finishCancelled()
        })
        store = FillStore.forApp(this)
        val account = verifiedAccount()
        if (account == null) {
            answer(ImportCredentialsUnknownErrorException(), finish = true)
            return
        }
        buildRootShell()
        renderPrompt(account, remainingTries = null)
    }

    override fun onStop() {
        super.onStop()
        if (shouldTearDownOnStop(isChangingConfigurations, hasUnlockedState = busy, hasActiveKey = false, biometricInFlight = biometricInFlight)) {
            pinInput?.text?.clear()
            pinInput = null
            if (::cardContainer.isInitialized) cardContainer.removeAllViews()
            if (!isFinishing) finishCancelled()
        }
    }

    override fun onDestroy() {
        // A send still unlocking on [worker] must not write once the screen is gone.
        outcome.cancel()
        pinInput?.text?.clear()
        pinInput = null
        if (::cardContainer.isInitialized) cardContainer.removeAllViews()
        super.onDestroy()
        worker.shutdownNow()
    }

    /** False once the export was cancelled or the screen is closing: the
     *  worker checks it before it writes and before it touches the screen. */
    private fun stillOpen(): Boolean = !outcome.isCancelled && !isFinishing && !isDestroyed

    /** The fill copy's account when every check passes, else null. */
    private fun verifiedAccount(): String? {
        val req = runCatching { IntentHandler.retrieveProviderImportCredentialsRequest(intent) }.getOrNull() ?: return null
        val importer = req.callingAppInfo.packageName
        val trusted = CxpExportGuard.isTrustedCaller(
            callingPackage = callingPackage,
            callingCertSha256 = callingPackage?.let { AndroidPackageCertResolver.signingCertSha256(this, it) },
            importerPackage = importer,
            importerClaimedCertSha256 = claimedCertSha256(req.callingAppInfo),
            importerLiveCertSha256 = AndroidPackageCertResolver.signingCertSha256(this, importer),
            ownPackage = packageName,
        )
        if (!trusted) return null
        val uri = req.uri
        val provider = uri.authority?.let { authority ->
            @Suppress("DEPRECATION")
            runCatching { packageManager.resolveContentProvider(authority, 0)?.packageName }.getOrNull()
        }
        if (!CxpExportGuard.isSafeTransferUri(uri.scheme, uri.userInfo, uri.authority, uri.encodedAuthority, provider, importer, packageName)) return null

        val meta = store.readMeta() ?: return null
        val hasUnlockWrap = store.secretWrapFile.isFile || store.readBioWrap() != null
        val entryId = CredentialExportRegistry.desiredEntryId(meta, store.copyFile.isFile, store.appWrapFile.isFile, hasUnlockWrap)
        if (!CxpExportGuard.sameSecret(req.credId, entryId)) return null
        val account = meta.account?.takeIf { FillCrypto.isValidAccount(it) } ?: return null

        types = CxpExportGuard.exportTypes(req.request.credentialTypes)
        if (types.isEmpty()) return null
        val label = runCatching { packageManager.getApplicationLabel(packageManager.getApplicationInfo(importer, 0)) }.getOrNull()
        appLabel = CxpExportGuard.displayLabel(label, importer)
        importerPackage = importer
        transferUri = uri
        return account
    }

    /** The importing app's single signing certificate as the request carries it. */
    private fun claimedCertSha256(info: CallingAppInfo): String? = runCatching {
        val compat = info.signingInfoCompat
        val signer = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            if (compat.hasMultipleSigners) return null
            compat.apkContentsSigners.singleOrNull()
        } else {
            compat.signingCertificateHistory.singleOrNull()
        }
        signer?.let { AndroidPackageCertResolver.sha256Hex(it.toByteArray()) }
    }.getOrNull()

    private fun answer(e: ImportCredentialsException, finish: Boolean) {
        val result = Intent()
        IntentHandler.setImportCredentialsException(result, e)
        // An error goes back as an OK result that carries the exception.
        setResult(Activity.RESULT_OK, result)
        if (finish) finish()
    }

    /**
     * A cancel goes back as a bare RESULT_CANCELED, which the importing app's
     * providerevents reads as a cancel. A cancellation exception in the result
     * would not survive: 1.0.0-beta01 `toJetpackGetException` has no branch for
     * its type and hands the importer UnknownError instead.
     */
    private fun finishCancelled() {
        if (outcome.cancel()) {
            setResult(Activity.RESULT_CANCELED)
            finish()
        }
    }

    private fun buildRootShell() {
        val root = FrameLayout(this).apply {
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
            // Drop taps that arrive through another app's window drawn on top.
            filterTouchesWhenObscured = true
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setPadding(dp(16), dp(24), dp(16), dp(24))
            setOnClickListener { finishCancelled() }
        }
        cardContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = ContextCompat.getDrawable(this@CredentialExportActivity, R.drawable.pn_autofill_card_bg)
            setPadding(dp(20), dp(18), dp(20), dp(18))
            isClickable = true
            filterTouchesWhenObscured = true
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER)
        }
        root.addView(cardContainer)
        setContentView(root)
    }

    private fun canUseBiometric(): Boolean =
        BiometricManager.from(this).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) ==
            BiometricManager.BIOMETRIC_SUCCESS

    private fun text(value: String, sizeSp: Float, colorRes: Int, topDp: Int, bottomDp: Int, center: Boolean = false) =
        TextView(this).apply {
            text = value
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
            setTextColor(AutofillUiChrome.color(this@CredentialExportActivity, colorRes))
            if (center) gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, dp(topDp), 0, dp(bottomDp))
        }

    private fun renderPrompt(account: String, remainingTries: Int?) {
        val meta = store.readMeta()
        val isPasscode = meta?.secretKind == "passcode"
        val hasSecret = store.secretWrapFile.isFile
        val hasBio = canUseBiometric() && store.readBioWrap() != null
        pinInput = null
        cardContainer.removeAllViews()
        cardContainer.addView(
            AutofillUiChrome.buildBrandHeader(
                context = this,
                title = getString(R.string.pn_af_cxp_export_title).replace("{{app}}", appLabel),
                subtitle = null,
                isWebTarget = false,
                onCancel = { finishCancelled() },
            ),
        )
        val body = CxpExportGuard.formatPrompt(getString(R.string.pn_af_cxp_export_body), appLabel, importerPackage)
        cardContainer.addView(text(body, 14f, R.color.pn_af_text_muted, 12, 4))

        if (!hasBio && !hasSecret) {
            val note = if (isPasscode) R.string.pn_af_remote_passcode_changed_body else R.string.pn_af_remote_pin_changed_body
            renderNotice(getString(note), danger = false)
            return
        }
        if (hasBio) {
            cardContainer.addView(
                AutofillUiChrome.buildPrimaryButton(this, getString(R.string.pn_af_cxp_export_action)) {
                    if (!busy && !biometricInFlight) launchBiometricPrompt(account, isPasscode, hasSecret)
                },
            )
        }
        if (hasSecret) renderSecretInput(account, isPasscode, hasBio, remainingTries)
    }

    private fun renderSecretInput(account: String, isPasscode: Boolean, hasBio: Boolean, remainingTries: Int?) {
        val promptLabel = getString(if (isPasscode) R.string.pn_af_enter_passcode else R.string.pn_af_enter_pin)
        cardContainer.addView(text(promptLabel, 13f, R.color.pn_af_text_muted, 16, 8, center = !isPasscode))
        val input: EditText = if (isPasscode) {
            AutofillUiChrome.buildPasscode(this, promptLabel, export = true).also { cardContainer.addView(it) }
        } else {
            val boxes = AutofillUiChrome.buildPinBoxes(this, promptLabel, isBusy = { busy }) { pin -> submitSecret(account, pin, isPasscode = false) }
            cardContainer.addView(boxes.container)
            boxes.input
        }
        if (remainingTries != null) {
            val resId = when {
                isPasscode && remainingTries == 1 -> R.string.pn_af_wrong_passcode_remaining_one
                isPasscode -> R.string.pn_af_wrong_passcode_remaining_other
                remainingTries == 1 -> R.string.pn_af_wrong_pin_remaining_one
                else -> R.string.pn_af_wrong_pin_remaining_other
            }
            val err = getString(resId).replace("{{count}}", remainingTries.toString())
            cardContainer.addView(text(err, 13f, R.color.pn_af_danger, 10, 0, center = !isPasscode))
        }
        if (isPasscode) {
            val label = getString(if (hasBio) R.string.pn_af_unlock_title else R.string.pn_af_cxp_export_action)
            cardContainer.addView(AutofillUiChrome.buildPrimaryButton(this, label, topMarginDp = 12) { submitSecret(account, input.text.toString(), isPasscode = true) })
            input.setOnEditorActionListener { _, actionId, _ ->
                val go = actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE
                if (go) submitSecret(account, input.text.toString(), isPasscode = true)
                go
            }
        }
        pinInput = input
        if (!hasBio) focusInput()
    }

    private fun focusInput() {
        val input = pinInput ?: return
        input.post {
            if (!isFinishing && !isDestroyed) {
                input.requestFocus()
                (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)?.showSoftInput(input, 0)
            }
        }
    }

    private fun renderNotice(body: String, danger: Boolean) {
        cardContainer.addView(text(body, 14f, if (danger) R.color.pn_af_danger else R.color.pn_af_text_muted, 12, 16))
        cardContainer.addView(
            AutofillUiChrome.buildPrimaryButton(this, getString(R.string.pn_af_done)) {
                if (outcome.cancel()) answer(ImportCredentialsUnknownErrorException(), finish = true)
            },
        )
    }

    /** A fresh prompt every time: the Keystore key opens only for this one decrypt. */
    private fun launchBiometricPrompt(account: String, isPasscode: Boolean, hasSecret: Boolean) {
        if (biometricInFlight) return
        biometricInFlight = true
        val opened = store.openBioDecryptCipher()
        if (opened == null) {
            biometricInFlight = false
            renderPrompt(account, remainingTries = null)
            return
        }
        val (wrap, cipher) = opened
        val prompt = BiometricPrompt(
            this,
            ContextCompat.getMainExecutor(this),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    biometricInFlight = false
                    if (!stillOpen()) return
                    val unlocked = result.cryptoObject?.cipher ?: return renderPrompt(account, remainingTries = null)
                    busy = true
                    worker.execute {
                        var fillKey: ByteArray? = null
                        try {
                            fillKey = unlocked.doFinal(PnBase64.decode(wrap.sealed))
                            export(account, fillKey)
                        } catch (_: Exception) {
                            runOnUiThread {
                                if (stillOpen()) answer(ImportCredentialsUnknownErrorException(), finish = true)
                            }
                        } finally {
                            FillCrypto.zeroize(fillKey)
                        }
                    }
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    // Closed or "use PIN instead": the card stays, nothing is sent.
                    biometricInFlight = false
                    if (hasSecret) focusInput()
                }
            },
        )
        val negative = when {
            !hasSecret -> getString(R.string.pn_af_cancel)
            isPasscode -> getString(R.string.pn_af_use_passcode_instead)
            else -> getString(R.string.pn_af_use_pin_instead)
        }
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle(getString(R.string.pn_af_cxp_export_title).replace("{{app}}", appLabel))
            .setSubtitle(getString(R.string.pn_af_unlock_title))
            .setNegativeButtonText(negative)
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            .build()
        try {
            prompt.authenticate(info, BiometricPrompt.CryptoObject(cipher))
        } catch (e: Exception) {
            biometricInFlight = false
            throw e
        }
    }

    private fun submitSecret(account: String, secret: String, isPasscode: Boolean) {
        if (busy || secret.isEmpty()) return
        if (!isPasscode && secret.length != 4) return
        busy = true
        worker.execute {
            var fillKey: ByteArray? = null
            try {
                fillKey = store.unlockWithSecret(secret, account)
                export(account, fillKey)
            } catch (e: WrongSecretException) {
                runOnUiThread {
                    if (!stillOpen()) return@runOnUiThread
                    busy = false
                    renderPrompt(account, remainingTries = e.remaining)
                }
            } catch (_: LockedOutException) {
                // unlockWithSecret already wiped the fill copy and every wrap.
                runOnUiThread {
                    if (!stillOpen()) return@runOnUiThread
                    cardContainer.removeAllViews()
                    cardContainer.addView(text(getString(R.string.pn_af_locked_out_title), 16f, R.color.pn_af_text, 0, 0))
                    renderNotice(getString(R.string.pn_af_locked_out_body), danger = true)
                }
            } catch (_: Exception) {
                runOnUiThread {
                    if (stillOpen()) answer(ImportCredentialsUnknownErrorException(), finish = true)
                }
            } finally {
                FillCrypto.zeroize(fillKey)
            }
        }
    }

    /** On [worker]: opens the fill copy with `fillKey` (zeroized by the caller),
     *  writes the document to the importing app's URI, and answers OK. Returns
     *  without a write when the export was cancelled while it unlocked. */
    private fun export(account: String, fillKey: ByteArray) {
        if (!stillOpen()) return
        val uri = transferUri ?: throw IllegalStateException("no transfer uri")
        val json = CxfBuilder.encode(
            store.loadUnlockedLogins(fillKey, account),
            System.currentTimeMillis() / 1000L,
            PnBase64.encodeUrl(FillCrypto.randomBytes(16)),
            types,
        )
        // The last check, settled with the cancel: from here on a cancel is ignored.
        if (!stillOpen() || !outcome.claimSend()) return
        val result = Intent()
        IntentHandler.setImportCredentialsResponse(this, uri, result, ImportCredentialsResponse(json))
        runOnUiThread {
            setResult(Activity.RESULT_OK, result)
            finish()
        }
    }

    private fun dp(value: Int): Int = AutofillUiChrome.dp(this, value)
}
