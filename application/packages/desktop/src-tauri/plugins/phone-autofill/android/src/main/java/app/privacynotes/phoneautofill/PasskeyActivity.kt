package app.privacynotes.phoneautofill

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextUtils
import android.text.TextWatcher
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.annotation.RequiresApi
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.credentials.CreatePasswordRequest
import androidx.credentials.CreatePasswordResponse
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetPasswordOption
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PasswordCredential
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.exceptions.NoCredentialException
import androidx.credentials.provider.Action
import androidx.credentials.provider.BeginGetCredentialRequest
import androidx.credentials.provider.BeginGetCredentialResponse
import androidx.credentials.provider.BeginGetPasswordOption
import androidx.credentials.provider.BeginGetPublicKeyCredentialOption
import androidx.credentials.provider.CallingAppInfo
import androidx.credentials.provider.CredentialEntry
import androidx.credentials.provider.PasswordCredentialEntry
import androidx.credentials.provider.PendingIntentHandler
import androidx.credentials.provider.ProviderCreateCredentialRequest
import androidx.credentials.provider.ProviderGetCredentialRequest
import androidx.credentials.provider.PublicKeyCredentialEntry
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors

/**
 * Translucent, FLAG_SECURE native Credential Manager activity for Android 14+ (API 34+).
 *
 * Handles:
 * - Get passkey (`GetPublicKeyCredentialOption`) and get password (`GetPasswordOption`)
 * - Create passkey (`CreatePublicKeyCredentialRequest`) and create password (`CreatePasswordRequest`)
 *
 * Security invariants:
 * - Browser origins resolved ONLY via `CallingAppInfo.getOrigin(fido2_privileged_google.json)`.
 * - Native APK callers compute `android:apk-key-hash:` directly from `callingAppInfo.signingInfo`
 *   (single signer only; zero PackageManager TOCTOU).
 * - `extensions.prf` is ALWAYS refused for `android:apk-key-hash:` callers (Trap 9).
 * - When `clientDataHash != null`, signs `authData || clientDataHash` directly without double-hashing.
 * - New passkeys seal `InboxLoginEdit` (with `F`-keyed `phoneProof`) into `files/fill/outbox/`.
 * Spec: docs/internal/plans/mobile-password-manager.md (section 4.3, traps 4 & 9)
 */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
class PasskeyActivity : AppCompatActivity() {
    companion object {
        const val EXTRA_FORCE_PASSWORD_PICKER = "pn_cm_force_password_picker"
    }

    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var store: FillStore
    private lateinit var cardContainer: LinearLayout

    private var meta: FillMeta? = null
    private var beginGetRequest: BeginGetCredentialRequest? = null
    private var getRequest: ProviderGetCredentialRequest? = null
    private var createRequest: ProviderCreateCredentialRequest? = null
    private var activeFillKey: ByteArray? = null
    private var busy: Boolean = false
    private var autoBioAttempted: Boolean = false
    private var pinFallbackInput: EditText? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE,
        )
        super.onCreate(savedInstanceState)

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    finishCancelled()
                }
            },
        )

        store = FillStore(File(filesDir, "fill"), AndroidFillKeystore())
        meta = store.readMeta()
        beginGetRequest = PendingIntentHandler.retrieveBeginGetCredentialRequest(intent)
        getRequest = PendingIntentHandler.retrieveProviderGetCredentialRequest(intent)
        createRequest = PendingIntentHandler.retrieveProviderCreateCredentialRequest(intent)

        // Step 2 of Android 14+ AuthenticationAction flow: user already authenticated in
        // BeginGetCredentialRequest and just tapped a returned credential entry.
        val req = getRequest
        val cmToken = intent.getStringExtra(AutofillRequestVault.EXTRA_CM_TOKEN)
        if (req != null && !cmToken.isNullOrBlank()) {
            val selection = AutofillRequestVault.takeCredManSelection(cmToken)
            if (selection != null && completePreAuthenticatedSelection(req, selection)) {
                return
            }
        }

        if (beginGetRequest == null && getRequest == null && createRequest == null) {
            finishCancelled()
            return
        }

        buildRootShell()
        renderInitialState()
    }

    override fun onDestroy() {
        super.onDestroy()
        clearActiveFillKey()
        worker.shutdownNow()
    }

    private fun clearActiveFillKey() {
        FillCrypto.zeroize(activeFillKey)
        activeFillKey = null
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
            background = ContextCompat.getDrawable(this@PasskeyActivity, R.drawable.pn_autofill_card_bg)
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

    private fun loadPrivilegedAllowlist(): String =
        resources.openRawResource(R.raw.fido2_privileged_google)
            .bufferedReader(StandardCharsets.UTF_8)
            .use { it.readText() }

    private fun resolveCallerOrigin(callingAppInfo: CallingAppInfo): VerifiedCallerOrigin? {
        val isPopulated = callingAppInfo.isOriginPopulated()
        val browserOrigin = if (isPopulated) {
            val allowlist = runCatching { loadPrivilegedAllowlist() }.getOrNull() ?: return null
            runCatching { callingAppInfo.getOrigin(allowlist) }.getOrNull()
        } else {
            null
        }
        when (val resolved = CredManVerifier.resolveOriginMode(isPopulated, browserOrigin)) {
            is OriginResolution.Reject -> return null
            is OriginResolution.Browser -> {
                return VerifiedCallerOrigin(
                    origin = resolved.origin,
                    host = resolved.host,
                    isNativeApk = false,
                    apkKeyHash = null,
                    certSha256Hex = null,
                )
            }
            OriginResolution.NativeApk -> {
                // Native app: derive android:apk-key-hash directly from request.callingAppInfo.signingInfo.
                val signingInfo = callingAppInfo.signingInfo
                if (signingInfo.hasMultipleSigners()) return null
                val sigs = signingInfo.apkContentsSigners
                if (sigs == null || sigs.size != 1) return null
                val (apkHash, certHex) = CredManVerifier.apkKeyHashFromCert(sigs[0].toByteArray())
                return VerifiedCallerOrigin(
                    origin = apkHash,
                    host = null,
                    isNativeApk = true,
                    apkKeyHash = apkHash,
                    certSha256Hex = certHex,
                )
            }
        }
    }

    private fun callerDisplayLabel(): String? {
        val info = beginGetRequest?.callingAppInfo
            ?: getRequest?.callingAppInfo
            ?: createRequest?.callingAppInfo
            ?: return null
        val resolved = resolveCallerOrigin(info)
        return resolved?.host ?: info.packageName.ifBlank { null }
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
        val prompt = BiometricPrompt(
            this,
            ContextCompat.getMainExecutor(this),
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
                            fillKey = unlockedCipher.doFinal(PnBase64.decode(bioWrap.sealed))
                            val items = store.loadUnlockedLogins(fillKey, account)
                            val keyCopy = if (createRequest != null || getRequest != null) fillKey.copyOf() else null
                            runOnUiThread {
                                busy = false
                                // Dismissed while unlocking: onDestroy already ran, so this copy is the last one.
                                if (isFinishing || isDestroyed) {
                                    FillCrypto.zeroize(keyCopy)
                                    return@runOnUiThread
                                }
                                clearActiveFillKey()
                                activeFillKey = keyCopy
                                handleUnlocked(account, items)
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

    private fun submitSecret(account: String, secret: String, isPasscode: Boolean, hasBio: Boolean) {
        if (busy || secret.isEmpty()) return
        if (!isPasscode && secret.length != 4) return
        busy = true
        worker.execute {
            var fillKey: ByteArray? = null
            try {
                fillKey = store.unlockWithSecret(secret, account)
                val items = store.loadUnlockedLogins(fillKey, account)
                val keyCopy = if (createRequest != null || getRequest != null) fillKey.copyOf() else null
                runOnUiThread {
                    busy = false
                    // Dismissed while unlocking: onDestroy already ran, so this copy is the last one.
                    if (isFinishing || isDestroyed) {
                        FillCrypto.zeroize(keyCopy)
                        return@runOnUiThread
                    }
                    clearActiveFillKey()
                    activeFillKey = keyCopy
                    handleUnlocked(account, items)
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

    // MARK: - Unlocked Routing

    private fun handleUnlocked(account: String, items: List<FillLoginEntry>) {
        beginGetRequest?.let { req ->
            handleBeginGetCredential(req, items)
            return
        }
        getRequest?.let { req ->
            handleGetCredential(req, items)
            return
        }
        createRequest?.let { req ->
            handleCreateCredential(account, req, items)
            return
        }
        finishCancelled()
    }

    /**
     * Step 1 of Android 14+ Credential Manager AuthenticationAction flow:
     * returns matching `PublicKeyCredentialEntry` and `PasswordCredentialEntry`
     * items to Android's CredMan picker, each carrying a short-lived (60 s)
     * single-use opaque token bound to the verified caller origin and package.
     */
    private fun handleBeginGetCredential(req: BeginGetCredentialRequest, items: List<FillLoginEntry>) {
        val callingInfo = req.callingAppInfo
        val caller = if (callingInfo != null) resolveCallerOrigin(callingInfo) else null
        if (callingInfo == null || caller == null) {
            finishBeginGetEmpty()
            return
        }

        val callingPkg = callingInfo.packageName
        val batchId = UUID.randomUUID().toString()

        val pendingPasskeyEntries = mutableListOf<Triple<BeginGetPublicKeyCredentialOption, FillLoginEntry, FillSitePasskey>>()
        val pendingPasswordEntries = mutableListOf<Pair<BeginGetPasswordOption, FillLoginEntry>>()
        var passwordExactMatchOnly = true
        var hasPasskeyOption = false
        var hasPasswordOption = false
        var lastRpId: String? = null

        for (option in req.beginGetCredentialOptions) {
            when (option) {
                is BeginGetPublicKeyCredentialOption -> {
                    hasPasskeyOption = true
                    val reqJson = runCatching { JSONObject(option.requestJson) }.getOrNull() ?: continue
                    val rpId = reqJson.optString("rpId", "").trim().lowercase(Locale.US)
                        .ifEmpty { caller.host.orEmpty() }
                    lastRpId = rpId
                    if (!PasskeyAuthenticator.isValidRpId(rpId)) continue
                    if (!caller.isNativeApk) {
                        val host = caller.host
                        if (host == null || !CredManVerifier.rpIdMatchesBrowserHost(rpId, host)) continue
                    }
                    val allowIds = CredManVerifier.parseAllowCredentialIds(reqJson)
                    for (entry in items) {
                        if (caller.isNativeApk) {
                            val bound = CredManVerifier.loginMatchesNativeApk(
                                entry = entry,
                                callingPackage = callingPkg,
                                apkKeyHash = caller.apkKeyHash!!,
                                certSha256Hex = caller.certSha256Hex!!,
                            )
                            if (!bound) continue
                        } else if (CredManVerifier.isAppBoundLogin(entry)) {
                            // A passkey an Android app made is that app's alone (D10).
                            continue
                        }
                        for (pk in entry.passkeys) {
                            if (pk.rpId.lowercase(Locale.US) != rpId) continue
                            if (allowIds.isNotEmpty() && !allowIds.contains(pk.credentialId)) continue
                            pendingPasskeyEntries.add(Triple(option, entry, pk))
                        }
                    }
                }
                is BeginGetPasswordOption -> {
                    hasPasswordOption = true
                    // AndroidX PasswordCredential throws IllegalArgumentException on empty passwords;
                    // filter out passkey-only entries before exact-host vs fallback matching so they
                    // never emit bogus PasswordCredentialEntries, break single-passkey auto-select,
                    // or shadow real password logins on parent domains.
                    val passwordItems = items.filter { it.password.isNotEmpty() }
                    val exactIds: Set<String>
                    val matches = if (!caller.isNativeApk && caller.host != null) {
                        val exact = SiteMatcher.sortedForDisplay(SiteMatcher.matchExactHost(passwordItems, caller.origin))
                        exactIds = exact.map { it.item }.toSet()
                        if (exact.isNotEmpty()) exact else SiteMatcher.sortedForDisplay(SiteMatcher.matchLogins(passwordItems, caller.origin))
                    } else if (caller.isNativeApk && caller.certSha256Hex != null) {
                        val appMatches = SiteMatcher.sortedForDisplay(
                            SiteMatcher.matchAndroidApp(passwordItems, callingPkg, caller.certSha256Hex)
                        )
                        exactIds = appMatches.map { it.item }.toSet()
                        appMatches
                    } else {
                        exactIds = emptySet()
                        emptyList()
                    }
                    val allowedUsers = option.allowedUserIds
                    for (entry in matches) {
                        if (allowedUsers.isNotEmpty() && !allowedUsers.contains(entry.username)) continue
                        if (!exactIds.contains(entry.item)) passwordExactMatchOnly = false
                        pendingPasswordEntries.add(option to entry)
                    }
                }
            }
        }

        val totalCount = pendingPasskeyEntries.size + pendingPasswordEntries.size
        // Never allow auto-select on a registrable-domain (eTLD+1) fallback password match.
        val allowAutoSelect = totalCount == 1 && (pendingPasskeyEntries.size == 1 || passwordExactMatchOnly)
        debugLog(
            "handleBeginGet: pkg=$callingPkg host=${caller.host ?: "native-apk"} rpId=${lastRpId ?: "-"} " +
                "passkeys=${pendingPasskeyEntries.size} passwords=${pendingPasswordEntries.size} autoSelect=$allowAutoSelect",
        )

        if (totalCount == 0 && !hasPasswordOption) {
            // Passkey-only empty request: return empty BeginGetCredentialResponse
            // so Android's CredentialChooser cleanly finishes without freezing Chrome.
            val targetLabel = caller.host ?: callingPkg
            val toastMsg = if (hasPasskeyOption) {
                getString(R.string.pn_af_no_passkey_toast).replace("{{host}}", targetLabel)
            } else {
                getString(R.string.pn_af_no_matches)
            }
            Toast.makeText(this, toastMsg, Toast.LENGTH_LONG).show()
            finishBeginGetEmpty()
            return
        }

        val passkeyIcon = IconCompat.createWithResource(this, R.drawable.ic_pn_autofill_passkey).toIcon(this)
        val passwordIcon = IconCompat.createWithResource(this, R.drawable.ic_pn_autofill_password).toIcon(this)
        val entries = mutableListOf<CredentialEntry>()

        for ((option, entry, pk) in pendingPasskeyEntries) {
            val token = AutofillRequestVault.storeCredManSelection(
                CredManSelectionEntry(
                    batchId = batchId,
                    payload = CredManSelectionPayload.Passkey(passkey = pk),
                    expectedCallerOrigin = caller.origin,
                    expectedPackage = callingPkg,
                    isNativeApk = caller.isNativeApk,
                )
            )
            val pi = PendingIntent.getActivity(
                this,
                AutofillRequestVault.nextRequestCode(),
                Intent(this, PasskeyActivity::class.java).apply {
                    putExtra(AutofillRequestVault.EXTRA_CM_TOKEN, token)
                },
                PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val userLabel = pk.userName.ifBlank { entry.username.ifBlank { pk.rpId } }
            val displayLabel = pk.displayName.ifBlank { entry.name.ifBlank { pk.rpId } }
            entries.add(
                PublicKeyCredentialEntry.Builder(
                    context = this,
                    username = userLabel,
                    pendingIntent = pi,
                    beginGetPublicKeyCredentialOption = option,
                )
                    .setDisplayName(displayLabel)
                    .setIcon(passkeyIcon)
                    .setAutoSelectAllowed(allowAutoSelect)
                    .build()
            )
        }

        for ((option, entry) in pendingPasswordEntries) {
            val token = AutofillRequestVault.storeCredManSelection(
                CredManSelectionEntry(
                    batchId = batchId,
                    payload = CredManSelectionPayload.Password(
                        username = entry.username,
                        password = entry.password,
                        totp = entry.totp,
                    ),
                    expectedCallerOrigin = caller.origin,
                    expectedPackage = callingPkg,
                    isNativeApk = caller.isNativeApk,
                )
            )
            val pi = PendingIntent.getActivity(
                this,
                AutofillRequestVault.nextRequestCode(),
                Intent(this, PasskeyActivity::class.java).apply {
                    putExtra(AutofillRequestVault.EXTRA_CM_TOKEN, token)
                },
                PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            entries.add(
                PasswordCredentialEntry.Builder(
                    context = this,
                    username = entry.username.ifBlank { entry.name.ifBlank { callingPkg } },
                    pendingIntent = pi,
                    beginGetPasswordOption = option,
                )
                    .setDisplayName(entry.name.ifBlank { caller.host ?: callingPkg })
                    .setIcon(passwordIcon)
                    .setAutoSelectAllowed(allowAutoSelect)
                    .build()
            )
        }

        val actions = if (hasPasswordOption) {
            val pickerIntent = Intent(this, PasskeyActivity::class.java).apply {
                putExtra(PnCredentialProviderService.EXTRA_MODE, PnCredentialProviderService.MODE_GET)
                putExtra(EXTRA_FORCE_PASSWORD_PICKER, true)
            }
            val pickerPi = PendingIntent.getActivity(
                this,
                AutofillRequestVault.nextRequestCode(),
                pickerIntent,
                PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            listOf(
                Action(
                    title = getString(R.string.pn_af_open_privacy_notes_action),
                    pendingIntent = pickerPi,
                )
            )
        } else {
            emptyList()
        }

        val response = BeginGetCredentialResponse.Builder()
            .setCredentialEntries(entries)
            .setActions(actions)
            .setAuthenticationActions(emptyList())
            .build()
        val resultIntent = Intent()
        PendingIntentHandler.setBeginGetCredentialResponse(resultIntent, response)
        clearActiveFillKey()
        setResult(Activity.RESULT_OK, resultIntent)
        finish()
    }

    private fun completePreAuthenticatedSelection(
        req: ProviderGetCredentialRequest,
        selection: CredManSelectionEntry,
    ): Boolean {
        val caller = resolveCallerOrigin(req.callingAppInfo)
        if (caller == null ||
            caller.origin != selection.expectedCallerOrigin ||
            req.callingAppInfo.packageName != selection.expectedPackage ||
            caller.isNativeApk != selection.isNativeApk
        ) {
            finishGetError(GetCredentialUnknownException("Caller origin mismatch"))
            return true
        }
        return when (val payload = selection.payload) {
            is CredManSelectionPayload.Passkey -> {
                val pkOption = req.credentialOptions.filterIsInstance<GetPublicKeyCredentialOption>().firstOrNull()
                    ?: return false
                val reqJson = runCatching { JSONObject(pkOption.requestJson) }.getOrNull() ?: return false
                val rpId = reqJson.optString("rpId", "").trim().lowercase(Locale.US)
                    .ifEmpty { caller.host.orEmpty() }
                if (rpId != payload.passkey.rpId.lowercase(Locale.US)) {
                    finishGetError(GetCredentialUnknownException("RP ID mismatch"))
                    return true
                }
                if (!CredManVerifier.canAcceptClientDataHash(caller, pkOption.clientDataHash)) {
                    finishGetError(GetCredentialUnknownException("Native caller may not supply clientDataHash"))
                    return true
                }
                val challengeStr = reqJson.optString("challenge", "").trim()
                completePasskeyAssertion(payload.passkey, reqJson, pkOption.clientDataHash, caller, challengeStr)
                true
            }
            is CredManSelectionPayload.Password -> {
                completePasswordFields(payload.username, payload.password, payload.totp)
                true
            }
        }
    }

    private fun handleGetCredential(req: ProviderGetCredentialRequest, items: List<FillLoginEntry>) {
        val caller = resolveCallerOrigin(req.callingAppInfo)
        if (caller == null) {
            finishGetError(GetCredentialUnknownException("Caller origin could not be verified"))
            return
        }

        val forcePasswordPicker = intent.getBooleanExtra(EXTRA_FORCE_PASSWORD_PICKER, false)
        val pkOption = req.credentialOptions.filterIsInstance<GetPublicKeyCredentialOption>().firstOrNull()
        val pwOption = req.credentialOptions.filterIsInstance<GetPasswordOption>().firstOrNull()

        if (!forcePasswordPicker && pkOption != null) {
            val reqJson = runCatching { JSONObject(pkOption.requestJson) }.getOrNull()
            val rpId = reqJson?.optString("rpId", "")?.trim()?.lowercase(Locale.US)
                ?.ifEmpty { caller.host.orEmpty() }
                .orEmpty()
            val challengeStr = reqJson?.optString("challenge", "")?.trim().orEmpty()
            debugLog(
                "handleGet: pkg=${req.callingAppInfo.packageName} host=${caller.host ?: "native-apk"} rpId=${rpId.ifEmpty { "-" }}",
            )
            if (reqJson == null || !PasskeyAuthenticator.isValidRpId(rpId)) {
                finishGetError(GetCredentialUnknownException("Invalid passkey request"))
                return
            }
            if (!CredManVerifier.canAcceptClientDataHash(caller, pkOption.clientDataHash)) {
                finishGetError(GetCredentialUnknownException("Native caller may not supply clientDataHash"))
                return
            }
            if (!caller.isNativeApk) {
                val host = caller.host
                if (host == null || !CredManVerifier.rpIdMatchesBrowserHost(rpId, host)) {
                    finishGetError(GetCredentialUnknownException("RP ID does not match verified browser origin"))
                    return
                }
            }

            val allowIds = CredManVerifier.parseAllowCredentialIds(reqJson)
            val candidates = mutableListOf<Pair<FillLoginEntry, FillSitePasskey>>()
            for (entry in items) {
                if (caller.isNativeApk) {
                    val bound = CredManVerifier.loginMatchesNativeApk(
                        entry = entry,
                        callingPackage = req.callingAppInfo.packageName,
                        apkKeyHash = caller.apkKeyHash!!,
                        certSha256Hex = caller.certSha256Hex!!,
                    )
                    if (!bound) continue
                } else if (CredManVerifier.isAppBoundLogin(entry)) {
                    // A passkey an Android app made is that app's alone (D10).
                    continue
                }
                for (pk in entry.passkeys) {
                    if (pk.rpId.lowercase(Locale.US) != rpId) continue
                    if (allowIds.isNotEmpty() && !allowIds.contains(pk.credentialId)) continue
                    candidates.add(entry to pk)
                }
            }

            if (candidates.size == 1 && pwOption == null) {
                completePasskeyAssertion(candidates.first().second, reqJson, pkOption.clientDataHash, caller, challengeStr)
                return
            }
            if (candidates.isNotEmpty()) {
                renderPasskeyPicker(
                    rpId = rpId,
                    candidates = candidates,
                    onSelect = { pk ->
                        completePasskeyAssertion(pk, reqJson, pkOption.clientDataHash, caller, challengeStr)
                    },
                )
                return
            }
        }

        if (pwOption != null) {
            val passwordItems = items.filter { it.password.isNotEmpty() }
            val matches: List<FillLoginEntry>
            val canAutoFillSingle: Boolean
            if (!caller.isNativeApk && caller.host != null) {
                val exactHost = SiteMatcher.sortedForDisplay(SiteMatcher.matchExactHost(passwordItems, caller.origin))
                matches = if (exactHost.isNotEmpty()) {
                    exactHost
                } else {
                    SiteMatcher.sortedForDisplay(SiteMatcher.matchLogins(passwordItems, caller.origin))
                }
                canAutoFillSingle = exactHost.size == 1 && matches.size == 1
            } else if (caller.isNativeApk && caller.certSha256Hex != null) {
                matches = SiteMatcher.sortedForDisplay(
                    SiteMatcher.matchAndroidApp(passwordItems, req.callingAppInfo.packageName, caller.certSha256Hex)
                )
                canAutoFillSingle = matches.size == 1
            } else {
                matches = emptyList()
                canAutoFillSingle = false
            }
            if (!forcePasswordPicker && canAutoFillSingle) {
                completePasswordCredential(matches.first())
                return
            }
            renderPasswordPicker(
                targetLabel = caller.host ?: req.callingAppInfo.packageName,
                callingPackage = req.callingAppInfo.packageName,
                caller = caller,
                matches = matches,
                allItems = passwordItems,
            )
            return
        }

        finishGetError(NoCredentialException("No matching passkey in PrivacyNotes"))
    }

    private fun completePasskeyAssertion(
        passkey: FillSitePasskey,
        reqJson: JSONObject,
        clientDataHash: ByteArray?,
        caller: VerifiedCallerOrigin,
        challengeStr: String,
    ) {
        try {
            if (!CredManVerifier.canAcceptClientDataHash(caller, clientDataHash)) {
                finishGetError(GetCredentialUnknownException("Native caller may not supply clientDataHash"))
                return
            }
            // Trap 9: ALWAYS refuse extensions.prf for native android:apk-key-hash callers.
            val (_, prfEval) = CredManVerifier.extractPrfRequest(
                requestJson = reqJson,
                credentialIdB64Url = passkey.credentialId,
                isNativeApk = caller.isNativeApk,
            )
            val challengeBytes = if (clientDataHash == null) {
                PnBase64.decodeUrl(challengeStr)
            } else {
                null
            }
            val assertion = PasskeyAuthenticator.assertPasskey(
                passkey = passkey,
                clientDataHash = clientDataHash,
                origin = if (clientDataHash == null) caller.origin else null,
                challenge = challengeBytes,
                prfEval = prfEval,
            )
            val response = GetCredentialResponse(PublicKeyCredential(assertion.toResponseJson()))
            val resultIntent = Intent()
            PendingIntentHandler.setGetCredentialResponse(resultIntent, response)
            clearActiveFillKey()
            setResult(Activity.RESULT_OK, resultIntent)
            finish()
        } catch (e: Exception) {
            finishGetError(GetCredentialUnknownException(e.message))
        }
    }

    private fun completePasswordCredential(entry: FillLoginEntry) {
        completePasswordFields(entry.username, entry.password, entry.totp)
    }

    private fun completePasswordFields(username: String, password: String, totp: String) {
        if (password.isEmpty()) {
            clearActiveFillKey()
            finishGetError(NoCredentialException("No password stored on this login"))
            return
        }
        val response = try {
            GetCredentialResponse(PasswordCredential(username, password))
        } catch (e: Exception) {
            clearActiveFillKey()
            finishGetError(GetCredentialUnknownException(e.message))
            return
        }
        if (totp.isNotBlank()) {
            TotpGenerator.parse(totp)?.let { params ->
                val code = TotpGenerator.generateCode(params, System.currentTimeMillis())
                AutofillUiChrome.copySensitiveTotp(this, code)
            }
        }
        val resultIntent = Intent()
        PendingIntentHandler.setGetCredentialResponse(resultIntent, response)
        clearActiveFillKey()
        setResult(Activity.RESULT_OK, resultIntent)
        finish()
    }

    private fun handleCreateCredential(
        account: String,
        req: ProviderCreateCredentialRequest,
        items: List<FillLoginEntry>,
    ) {
        val caller = resolveCallerOrigin(req.callingAppInfo)
        if (caller == null) {
            finishCreateError(CreateCredentialUnknownException("Caller origin could not be verified"))
            return
        }

        val callingReq = req.callingRequest
        if (callingReq is CreatePublicKeyCredentialRequest) {
            val reqJson = runCatching { JSONObject(callingReq.requestJson) }.getOrNull()
            val rpId = reqJson?.optJSONObject("rp")?.optString("id", "")?.trim()?.lowercase(Locale.US)
                ?.ifEmpty { caller.host.orEmpty() }
                .orEmpty()
            val userObj = reqJson?.optJSONObject("user")
            val userIdStr = userObj?.optString("id", "").orEmpty()
            val userName = userObj?.optString("name", "").orEmpty()
            val displayName = userObj?.optString("displayName", userName).orEmpty()
            val challengeStr = reqJson?.optString("challenge", "").orEmpty()

            if (reqJson == null ||
                !PasskeyAuthenticator.isValidRpId(rpId) ||
                userIdStr.isEmpty() ||
                (callingReq.clientDataHash == null && challengeStr.isEmpty())
            ) {
                finishCreateError(CreateCredentialUnknownException("Invalid passkey creation request"))
                return
            }
            if (!CredManVerifier.canAcceptClientDataHash(caller, callingReq.clientDataHash)) {
                finishCreateError(CreateCredentialUnknownException("Native caller may not supply clientDataHash"))
                return
            }
            if (!caller.isNativeApk) {
                val host = caller.host
                if (host == null || !CredManVerifier.rpIdMatchesBrowserHost(rpId, host)) {
                    finishCreateError(CreateCredentialUnknownException("RP ID does not match verified browser origin"))
                    return
                }
            }

            // Never offer unmerged `pending:<uuid>` items as attach targets;
            // `parseInboxLoginEdit` requires a real synced vault UUID.
            val matchingLogins = if (!caller.isNativeApk) {
                SiteMatcher.sortedForDisplay(SiteMatcher.matchLogins(items, "https://$rpId"))
                    .filter { FillCrypto.isValidUuid(it.item) }
            } else {
                SiteMatcher.sortedForDisplay(
                    items.filter {
                        FillCrypto.isValidUuid(it.item) &&
                            CredManVerifier.loginMatchesNativeApk(
                                it,
                                req.callingAppInfo.packageName,
                                caller.apkKeyHash!!,
                                caller.certSha256Hex!!,
                            ) &&
                            // The app's rpId claim is unchecked (D10): attach only where the
                            // passkey stays app-bound or the login already names that site,
                            // so it never reaches the web for a site the login is not for.
                            (CredManVerifier.isAppBoundLogin(it) || it.urls.any { u ->
                                SiteMatcher.matchableHost(u)?.let { h -> CredManVerifier.rpIdMatchesBrowserHost(rpId, h) } == true
                            })
                    }
                )
            }

            renderPasskeyCreateConfirm(
                rpId = rpId,
                callingPackage = if (caller.isNativeApk) req.callingAppInfo.packageName else null,
                userName = userName,
                displayName = displayName,
                matchingLogins = matchingLogins,
                onConfirm = { targetLogin ->
                    performPasskeyCreation(
                        account = account,
                        rpId = rpId,
                        callingPackage = req.callingAppInfo.packageName,
                        userIdStr = userIdStr,
                        userName = userName,
                        displayName = displayName,
                        challengeStr = challengeStr,
                        clientDataHash = callingReq.clientDataHash,
                        reqJson = reqJson,
                        caller = caller,
                        targetLogin = targetLogin,
                    )
                },
            )
            return
        }

        if (callingReq is CreatePasswordRequest) {
            val matchingLogins = if (caller.isNativeApk) {
                SiteMatcher.sortedForDisplay(
                    items.filter {
                        FillCrypto.isValidUuid(it.item) &&
                            CredManVerifier.loginMatchesNativeApk(
                                it,
                                req.callingAppInfo.packageName,
                                caller.apkKeyHash!!,
                                caller.certSha256Hex!!,
                            )
                    }
                )
            } else {
                SiteMatcher.sortedForDisplay(
                    SiteMatcher.matchLogins(items, caller.origin)
                        .filter { FillCrypto.isValidUuid(it.item) && !CredManVerifier.isAppBoundLogin(it) }
                )
            }
            renderPasswordCreateConfirm(
                account = account,
                callingPackage = req.callingAppInfo.packageName,
                caller = caller,
                initialUsername = callingReq.id,
                initialPassword = callingReq.password,
                matchingLogins = matchingLogins,
            )
            return
        }

        finishCreateError(CreateCredentialUnknownException("Unsupported credential type"))
    }

    private fun performPasskeyCreation(
        account: String,
        rpId: String,
        callingPackage: String,
        userIdStr: String,
        userName: String,
        displayName: String,
        challengeStr: String,
        clientDataHash: ByteArray?,
        reqJson: JSONObject,
        caller: VerifiedCallerOrigin,
        targetLogin: FillLoginEntry?,
    ) {
        val fillKey = activeFillKey
        val inboxPubB64 = meta?.inboxPublicB64
        if (fillKey == null || inboxPubB64.isNullOrBlank()) {
            finishCreateError(CreateCredentialUnknownException("Autofill store unavailable"))
            return
        }
        try {
            if (!CredManVerifier.canAcceptClientDataHash(caller, clientDataHash)) {
                finishCreateError(CreateCredentialUnknownException("Native caller may not supply clientDataHash"))
                return
            }
            val inboxPublic = PnBase64.decode(inboxPubB64)
            val userHandle = PnBase64.decodeUrl(userIdStr)
            val challengeBytes = if (clientDataHash == null && challengeStr.isNotEmpty()) {
                PnBase64.decodeUrl(challengeStr)
            } else {
                null
            }
            // Trap 9: ALWAYS refuse extensions.prf for native android:apk-key-hash callers.
            val (prfRequested, prfEval) = CredManVerifier.extractPrfRequest(
                requestJson = reqJson,
                credentialIdB64Url = null,
                isNativeApk = caller.isNativeApk,
            )

            val reg = PasskeyAuthenticator.createPasskey(
                rpId = rpId,
                userHandle = userHandle,
                userName = userName,
                displayName = displayName,
                origin = if (clientDataHash == null) caller.origin else null,
                challenge = challengeBytes,
                clientDataHash = clientDataHash,
                prfRequested = prfRequested,
                prfEval = prfEval,
            )

            val rowId = UUID.randomUUID().toString().lowercase(Locale.US)
            val attachTarget = targetLogin?.takeIf { FillCrypto.isValidUuid(it.item) }
            // Under D10 (zero DAL fetches), native APK rpId is unverified against the web
            // domain, so a newly created native-APK login keeps baseUrl = "" and uses the
            // verified APK package name + apk-key-hash instead of injecting https://$rpId.
            val rawBaseUrl = attachTarget?.urls?.firstOrNull {
                it.startsWith("https://", ignoreCase = true) || it.startsWith("http://", ignoreCase = true)
            } ?: if (!caller.isNativeApk) caller.origin else ""
            val baseUrl = if (rawBaseUrl.length <= 4096) rawBaseUrl else ""
            val defaultName = PasskeyAuthenticator.clipUtf16(
                if (caller.isNativeApk && attachTarget == null) {
                    callingPackage.ifBlank { rpId }
                } else {
                    attachTarget?.name ?: rpId
                },
                1000,
            )
            val baseUsername = PasskeyAuthenticator.clipUtf16(attachTarget?.username ?: userName, 1000)

            val editJson = JSONObject().apply {
                put("v", 1)
                put("id", rowId)
                put("set", JSONObject())
                put("addPasskeys", JSONArray().put(reg.passkey.toJson()))
                put(
                    "base",
                    JSONObject().apply {
                        put("name", defaultName)
                        put("username", baseUsername)
                        put("url", baseUrl)
                    }
                )
                if (caller.isNativeApk && !caller.apkKeyHash.isNullOrBlank()) {
                    put("addExtraUrls", JSONArray().put(caller.apkKeyHash))
                }
                if (attachTarget != null) {
                    put("item", attachTarget.item)
                    val proof = FillCrypto.phoneLoginEditProof(
                        fillKey = fillKey,
                        account = account,
                        rowId = rowId,
                        itemId = attachTarget.item,
                        editObject = this,
                    )
                    put("phoneProof", proof)
                }
            }

            val padded = FillCrypto.padJsonBytes(
                editJson.toString().toByteArray(StandardCharsets.UTF_8),
                maxBytes = 1_572_864,
            )
            val wire = FillCrypto.sealInbox(
                plaintext = padded,
                inboxPublic = inboxPublic,
                account = account,
                rowId = rowId,
                kind = "loginedit",
            )
            store.writeOutboxItem(rowId, "loginedit", wire)

            val optimistic = if (targetLogin != null) {
                val extraUrls = if (caller.isNativeApk && caller.apkKeyHash != null && !targetLogin.urls.contains(caller.apkKeyHash)) {
                    targetLogin.urls + caller.apkKeyHash
                } else {
                    targetLogin.urls
                }
                targetLogin.copy(
                    urls = extraUrls,
                    passkeys = targetLogin.passkeys + reg.passkey,
                )
            } else {
                val urls = if (!caller.isNativeApk) {
                    listOf(caller.origin)
                } else {
                    listOfNotNull(caller.apkKeyHash)
                }
                FillLoginEntry(
                    item = "pending:$rowId",
                    name = defaultName,
                    pinned = false,
                    username = userName,
                    password = "",
                    totp = "",
                    urls = urls,
                    passkeys = listOf(reg.passkey),
                )
            }
            runCatching { store.upsertPendingLogin(optimistic, fillKey, account) }
            // The rpId index serves browser tabs, which never get an app's own passkey.
            if (!CredManVerifier.isAppBoundLogin(optimistic)) {
                AutofillRequestVault.addKnownPasskeyRpId(account, rpId)
                store.addPasskeyRpIdTag(account, rpId)
            }
            clearActiveFillKey()

            val resultIntent = Intent()
            PendingIntentHandler.setCreateCredentialResponse(
                resultIntent,
                CreatePublicKeyCredentialResponse(reg.toResponseJson()),
            )
            setResult(Activity.RESULT_OK, resultIntent)
            finish()
        } catch (e: Exception) {
            clearActiveFillKey()
            finishCreateError(CreateCredentialUnknownException(e.message))
        }
    }

    // MARK: - Native UI Renderers

    private fun renderHeader(title: String, subtitle: String? = null) {
        val info = beginGetRequest?.callingAppInfo
            ?: getRequest?.callingAppInfo
            ?: createRequest?.callingAppInfo
        val isWeb = info?.let { resolveCallerOrigin(it)?.isNativeApk == false } ?: true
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

    private fun renderNotice(
        title: String,
        body: String,
        danger: Boolean = false,
        onDone: (() -> Unit)? = null,
    ) {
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
                setOnClickListener {
                    if (onDone != null) onDone() else finishCancelled()
                }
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
        renderHeader(getString(R.string.pn_af_unlock_title), callerDisplayLabel())

        if (hasBio) {
            cardContainer.addView(
                Button(this).apply {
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
            )
        }

        if (hasSecretWrap) {
            val promptLabel = if (isPasscode) getString(R.string.pn_af_enter_passcode) else getString(R.string.pn_af_enter_pin)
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
                    background = ContextCompat.getDrawable(this@PasskeyActivity, R.drawable.pn_autofill_input_bg)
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
                cardContainer.addView(
                    TextView(this).apply {
                        text = getString(resId).replace("{{count}}", remainingTries.toString())
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                        setTextColor(color(R.color.pn_af_danger))
                        gravity = if (isPasscode) Gravity.START else Gravity.CENTER_HORIZONTAL
                        setPadding(0, dp(10), 0, 0)
                    }
                )
            }

            if (isPasscode) {
                cardContainer.addView(
                    Button(this).apply {
                        text = getString(R.string.pn_af_unlock_title)
                        isAllCaps = false
                        background = roundedFill(color(R.color.pn_af_accent), dp(10))
                        setTextColor(color(R.color.pn_af_accent_text))
                        layoutParams = LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.WRAP_CONTENT,
                        ).apply { topMargin = dp(12) }
                        setOnClickListener { submitSecret(account, input.text.toString(), isPasscode = true, hasBio = hasBio) }
                    }
                )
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

    private fun renderPasskeyPicker(
        rpId: String,
        candidates: List<Pair<FillLoginEntry, FillSitePasskey>>,
        onSelect: (FillSitePasskey) -> Unit,
    ) {
        cardContainer.visibility = View.VISIBLE
        pinFallbackInput = null
        cardContainer.removeAllViews()
        renderHeader(getString(R.string.pn_af_title), rpId)
        val list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(12), 0, 0)
        }
        list.addView(AutofillUiChrome.buildSectionHeader(this, getString(R.string.pn_af_for_this_site), isFirst = true))
        for ((entry, pk) in candidates) {
            list.addView(
                AutofillUiChrome.buildLoginTile(
                    context = this,
                    title = entry.name.ifBlank { rpId },
                    subtitle = pk.userName.ifBlank { entry.username },
                    isMatchedSite = true,
                    badges = listOf(getString(R.string.pn_af_badge_passkey)),
                    onClick = { onSelect(pk) },
                ),
            )
        }
        cardContainer.addView(ScrollView(this).apply { addView(list) })
    }

    private fun renderPasswordPicker(
        targetLabel: String,
        callingPackage: String,
        caller: VerifiedCallerOrigin,
        matches: List<FillLoginEntry>,
        allItems: List<FillLoginEntry>,
    ) {
        cardContainer.visibility = View.VISIBLE
        pinFallbackInput = null
        cardContainer.removeAllViews()
        renderHeader(getString(R.string.pn_af_title), targetLabel)
        val fillableMatches = matches.filter { it.password.isNotEmpty() }
        val fillableAll = allItems.filter { it.password.isNotEmpty() }
        val canAddLogin = !meta?.inboxPublicB64.isNullOrBlank() && activeFillKey != null

        val searchBox = AutofillUiChrome.buildSearchBox(this, getString(R.string.pn_af_search_placeholder))
        cardContainer.addView(searchBox)

        if (canAddLogin) {
            val addTopBtn = AutofillUiChrome.buildSecondaryActionPill(
                this,
                "+ ${getString(R.string.pn_af_add_login)}",
            ) {
                renderCredManAddLoginForm(targetLabel, callingPackage, caller, fillableMatches, fillableAll)
            }
            addTopBtn.layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { bottomMargin = dp(8) }
            cardContainer.addView(addTopBtn)
        }

        val list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(4), 0, 0)
        }
        fun populate(query: String) {
            list.removeAllViews()
            val q = query.trim()
            val filteredMatches = if (q.isEmpty()) fillableMatches else SiteMatcher.searchLogins(fillableMatches, q)
            val matchIds = filteredMatches.map { it.item }.toSet()
            val filteredAll = SiteMatcher.sortedForDisplay(
                (if (q.isEmpty()) fillableAll else SiteMatcher.searchLogins(fillableAll, q))
                    .filter { !matchIds.contains(it.item) }
            ).take(80)

            var hasSection = false
            if (filteredMatches.isNotEmpty()) {
                list.addView(
                    AutofillUiChrome.buildSectionHeader(this, getString(R.string.pn_af_for_this_site), isFirst = true),
                )
                hasSection = true
                for (entry in filteredMatches) {
                    list.addView(credManPasswordRow(entry, targetLabel, isMatchedSite = true))
                }
            }
            if (filteredAll.isNotEmpty()) {
                list.addView(
                    AutofillUiChrome.buildSectionHeader(this, getString(R.string.pn_af_all_logins), isFirst = !hasSection),
                )
                for (entry in filteredAll) {
                    list.addView(credManPasswordRow(entry, targetLabel, isMatchedSite = false))
                }
            }
            if (filteredMatches.isEmpty() && filteredAll.isEmpty()) {
                list.addView(
                    TextView(this).apply {
                        text = getString(R.string.pn_af_no_matches)
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                        setTextColor(color(R.color.pn_af_text_muted))
                        setPadding(dp(4), dp(16), dp(4), dp(8))
                    }
                )
                if (canAddLogin) {
                    list.addView(
                        AutofillUiChrome.buildPrimaryButton(
                            this,
                            "+ ${getString(R.string.pn_af_add_login)}",
                            topMarginDp = 6,
                        ) {
                            renderCredManAddLoginForm(targetLabel, callingPackage, caller, fillableMatches, fillableAll)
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
        cardContainer.addView(
            ScrollView(this).apply {
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(320))
                addView(list)
            }
        )
    }

    private fun credManPasswordRow(
        entry: FillLoginEntry,
        fallbackLabel: String,
        isMatchedSite: Boolean,
    ): LinearLayout {
        val badges = buildList {
            if (entry.passkeys.isNotEmpty()) add(getString(R.string.pn_af_badge_passkey))
            if (TotpGenerator.parse(entry.totp) != null) add(getString(R.string.pn_af_badge_totp))
        }
        return AutofillUiChrome.buildLoginTile(
            context = this,
            title = entry.name.ifBlank { fallbackLabel },
            subtitle = entry.username,
            isMatchedSite = isMatchedSite,
            badges = badges,
            onClick = { completePasswordCredential(entry) },
        )
    }

    private fun renderCredManAddLoginForm(
        targetLabel: String,
        callingPackage: String,
        caller: VerifiedCallerOrigin,
        matches: List<FillLoginEntry>,
        allItems: List<FillLoginEntry>,
    ) {
        cardContainer.visibility = View.VISIBLE
        pinFallbackInput = null
        cardContainer.removeAllViews()
        cardContainer.addView(
            AutofillUiChrome.buildBrandHeader(
                context = this,
                title = getString(R.string.pn_af_add_login),
                subtitle = targetLabel,
                isWebTarget = !caller.isNativeApk,
                onCancel = { renderPasswordPicker(targetLabel, callingPackage, caller, matches, allItems) },
            )
        )
        val handle = AutofillUiChrome.buildInlineAddLoginForm(
            context = this,
            initialName = caller.host ?: callingPackage.ifBlank { "" },
            initialUrl = if (!caller.isNativeApk) caller.origin else "",
            readOnlyPackageLabel = if (caller.isNativeApk) callingPackage else null,
            isEditableWebUrl = !caller.isNativeApk,
            initialUsername = "",
            actionLabel = getString(R.string.pn_af_save_and_fill),
        ) { name, enteredUrl, username, password ->
            val account = meta?.account
            val fillKey = activeFillKey
            if (account.isNullOrBlank() || fillKey == null || password.isEmpty() || password.length > 1000) {
                finishGetError(GetCredentialUnknownException("Autofill store unavailable"))
                return@buildInlineAddLoginForm
            }
            val webUrl = if (!caller.isNativeApk) SaveActivity.normalizeWebUrl(enteredUrl) else ""
            val androidUri = if (caller.isNativeApk && !caller.certSha256Hex.isNullOrBlank()) {
                "androidapp://$callingPackage#sha256:${caller.certSha256Hex}"
            } else {
                null
            }
            val rowId = runCatching {
                SaveActivity.sealLoginToOutbox(
                    store = store,
                    name = name,
                    webUrl = webUrl,
                    extraAndroidAppUri = androidUri,
                    username = username,
                    password = password,
                )
            }.getOrNull()
            if (rowId == null) {
                finishGetError(GetCredentialUnknownException("Could not save login"))
                return@buildInlineAddLoginForm
            }
            val fallbackName = SiteMatcher.matchableHost(webUrl)
                ?: caller.host
                ?: callingPackage.ifBlank { username }
            val entryUrls = buildList {
                if (webUrl.isNotEmpty()) add(webUrl)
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
            completePasswordFields(optimistic.username, password, "")
        }
        cardContainer.addView(
            ScrollView(this).apply {
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                ).apply { topMargin = dp(8) }
                addView(handle.content)
            }
        )
    }

    private fun renderPasswordCreateConfirm(
        account: String,
        callingPackage: String,
        caller: VerifiedCallerOrigin,
        initialUsername: String,
        initialPassword: String,
        matchingLogins: List<FillLoginEntry>,
    ) {
        cardContainer.visibility = View.VISIBLE
        pinFallbackInput = null
        cardContainer.removeAllViews()
        val subtitle = caller.host ?: callingPackage
        val exact = matchingLogins.firstOrNull {
            initialUsername.isNotBlank() && it.username.equals(initialUsername, ignoreCase = true)
        }
        var selectedItemId: String? = exact?.item ?: matchingLogins.firstOrNull()?.item

        val headerView = FrameLayout(this)
        fun refreshHeaderAndAction(actionBtn: Button?) {
            val isUpdate = selectedItemId != null
            headerView.removeAllViews()
            headerView.addView(
                AutofillUiChrome.buildBrandHeader(
                    context = this,
                    title = getString(if (isUpdate) R.string.pn_af_update_title else R.string.pn_af_save_title),
                    subtitle = subtitle,
                    isWebTarget = !caller.isNativeApk,
                    onCancel = { finishCancelled() },
                )
            )
            actionBtn?.text = getString(if (isUpdate) R.string.pn_af_update_button else R.string.pn_af_save_button)
        }

        val formCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        cardContainer.addView(headerView)
        formCol.addView(
            TextView(this).apply {
                text = getString(R.string.pn_af_save_subtitle)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                setTextColor(color(R.color.pn_af_text_muted))
                setPadding(0, dp(8), 0, dp(6))
            }
        )

        val defaultName = caller.host ?: callingPackage.ifBlank { initialUsername }
        formCol.addView(AutofillUiChrome.buildFieldLabel(this, getString(R.string.pn_af_field_name)))
        val nameInput = AutofillUiChrome.buildTextInput(this, defaultName, InputType.TYPE_CLASS_TEXT)
        formCol.addView(nameInput)

        var urlInput: EditText? = null
        if (!caller.isNativeApk) {
            formCol.addView(AutofillUiChrome.buildFieldLabel(this, getString(R.string.pn_af_website_label)))
            urlInput = AutofillUiChrome.buildTextInput(
                this,
                caller.origin,
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI,
            )
            formCol.addView(urlInput)
        } else if (callingPackage.isNotBlank()) {
            formCol.addView(AutofillUiChrome.buildFieldLabel(this, getString(R.string.pn_af_website_label)))
            formCol.addView(
                TextView(this).apply {
                    text = callingPackage
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                    setTextColor(color(R.color.pn_af_text_muted))
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.MIDDLE
                    setPadding(dp(4), dp(4), dp(4), dp(8))
                }
            )
        }

        formCol.addView(AutofillUiChrome.buildFieldLabel(this, getString(R.string.pn_af_username_label)))
        val userInput = AutofillUiChrome.buildTextInput(
            this,
            initialUsername,
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS,
        )
        formCol.addView(userInput)

        formCol.addView(AutofillUiChrome.buildFieldLabel(this, getString(R.string.pn_af_password_label)))
        val passHandle = AutofillUiChrome.buildRevealablePasswordInput(
            context = this,
            initialPassword = initialPassword,
            showGeneratorButton = false,
        )
        formCol.addView(passHandle.container)

        var submitBtn: Button? = null
        var refreshEnabledFn: (() -> Unit)? = null
        if (matchingLogins.isNotEmpty()) {
            formCol.addView(
                AutofillUiChrome.buildSectionHeader(this, getString(R.string.pn_af_update_existing_login), isFirst = false)
            )
            val selectorView = buildLoginRadioSelector(
                fallbackLabel = subtitle,
                matchingLogins = matchingLogins,
                initialSelection = selectedItemId,
            ) { picked ->
                selectedItemId = picked
                refreshHeaderAndAction(submitBtn)
                refreshEnabledFn?.invoke()
            }
            formCol.addView(selectorView)
        }

        submitBtn = AutofillUiChrome.buildPrimaryButton(
            this,
            getString(if (selectedItemId != null) R.string.pn_af_update_button else R.string.pn_af_save_button),
            topMarginDp = 12,
        ) {
            val enteredUser = userInput.text.toString()
            val enteredPass = passHandle.input.text.toString()
            val enteredName = nameInput.text.toString()
            val enteredUrl = urlInput?.text?.toString() ?: ""
            val isUpdate = selectedItemId != null
            val emptyInvalid = if (isUpdate) enteredPass.isEmpty() else (enteredUser.isEmpty() && enteredPass.isEmpty())
            if (emptyInvalid || enteredPass.length > 1000) {
                return@buildPrimaryButton
            }
            val target = selectedItemId?.let { id -> matchingLogins.firstOrNull { it.item == id } }
            val fillKey = activeFillKey
            val androidUri = if (caller.isNativeApk && !caller.certSha256Hex.isNullOrBlank()) {
                "androidapp://$callingPackage#sha256:${caller.certSha256Hex}"
            } else {
                null
            }
            if (target == null) {
                val cleanUrl = if (!caller.isNativeApk) SaveActivity.normalizeWebUrl(enteredUrl) else ""
                val rowId = runCatching {
                    SaveActivity.sealLoginToOutbox(
                        store = store,
                        name = enteredName,
                        webUrl = cleanUrl,
                        extraAndroidAppUri = androidUri,
                        username = enteredUser,
                        password = enteredPass,
                    )
                }.getOrNull()
                if (rowId == null) {
                    finishCreateError(CreateCredentialUnknownException("Could not save login to local outbox"))
                    return@buildPrimaryButton
                }
                if (fillKey != null) {
                    val entryUrls = buildList {
                        if (cleanUrl.isNotEmpty()) add(cleanUrl)
                        if (!androidUri.isNullOrBlank()) add(androidUri)
                    }
                    val optimistic = FillLoginEntry(
                        item = "pending:$rowId",
                        name = PasskeyAuthenticator.clipUtf16(enteredName.trim().ifEmpty { defaultName }, 1000),
                        pinned = false,
                        username = PasskeyAuthenticator.clipUtf16(enteredUser, 1000),
                        password = enteredPass,
                        totp = "",
                        urls = entryUrls,
                    )
                    runCatching { store.upsertPendingLogin(optimistic, fillKey, account) }
                }
                clearActiveFillKey()
                val resultIntent = Intent()
                PendingIntentHandler.setCreateCredentialResponse(resultIntent, CreatePasswordResponse())
                setResult(Activity.RESULT_OK, resultIntent)
                finish()
            } else {
                val ok = performCredManPasswordUpdate(
                    account = account,
                    target = target,
                    name = enteredName,
                    enteredUrl = enteredUrl,
                    username = enteredUser,
                    password = enteredPass,
                    caller = caller,
                    androidUri = androidUri,
                )
                clearActiveFillKey()
                if (ok) {
                    val resultIntent = Intent()
                    PendingIntentHandler.setCreateCredentialResponse(resultIntent, CreatePasswordResponse())
                    setResult(Activity.RESULT_OK, resultIntent)
                    finish()
                } else {
                    finishCreateError(CreateCredentialUnknownException("Could not update saved login"))
                }
            }
        }

        fun refreshEnabled() {
            val pw = passHandle.input.text?.toString().orEmpty()
            val usr = userInput.text?.toString().orEmpty()
            val isUpdate = selectedItemId != null
            val valid = if (isUpdate) {
                pw.isNotEmpty() && pw.length <= 1000
            } else {
                (usr.isNotEmpty() || pw.isNotEmpty()) && pw.length <= 1000
            }
            submitBtn.isEnabled = valid
            submitBtn.alpha = if (valid) 1f else 0.5f
        }
        refreshEnabledFn = ::refreshEnabled
        val watcher = object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) = refreshEnabled()
        }
        userInput.addTextChangedListener(watcher)
        passHandle.input.addTextChangedListener(watcher)
        refreshEnabled()
        refreshHeaderAndAction(submitBtn)

        formCol.addView(submitBtn)
        cardContainer.addView(
            ScrollView(this).apply {
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                )
                addView(formCol)
            }
        )
    }

    private fun performCredManPasswordUpdate(
        account: String,
        target: FillLoginEntry,
        name: String,
        enteredUrl: String,
        username: String,
        password: String,
        caller: VerifiedCallerOrigin,
        androidUri: String?,
    ): Boolean {
        val fillKey = activeFillKey ?: return false
        val inboxPubB64 = meta?.inboxPublicB64 ?: return false
        if (!FillCrypto.isValidUuid(target.item) || password.isEmpty() || password.length > 1000) return false
        return runCatching {
            val rowId = UUID.randomUUID().toString().lowercase(Locale.US)
            val cleanUrl = if (!caller.isNativeApk) SaveActivity.normalizeWebUrl(enteredUrl) else ""
            val clippedName = PasskeyAuthenticator.clipUtf16(name.trim().ifEmpty { target.name }, 1000)
            val clippedUser = PasskeyAuthenticator.clipUtf16(username.ifEmpty { target.username }, 1000)
            val setObj = JSONObject().apply {
                put("password", password)
                if (clippedName.isNotEmpty() && clippedName != target.name) {
                    put("name", clippedName)
                }
                if (clippedUser.isNotEmpty() && clippedUser != target.username) {
                    put("username", clippedUser)
                }
                val hasWebUrl = target.urls.any {
                    it.startsWith("https://", ignoreCase = true) || it.startsWith("http://", ignoreCase = true)
                }
                if (!caller.isNativeApk && cleanUrl.isNotEmpty() && !hasWebUrl) {
                    put("url", cleanUrl)
                }
            }
            val rawBaseUrl = target.urls.firstOrNull {
                it.startsWith("https://", ignoreCase = true) || it.startsWith("http://", ignoreCase = true)
            } ?: cleanUrl
            val baseUrl = if (rawBaseUrl.length <= 4096) rawBaseUrl else ""
            val needsAndroidPin = caller.isNativeApk &&
                !androidUri.isNullOrBlank() &&
                target.urls.none { it.equals(androidUri, ignoreCase = true) }

            val editJson = JSONObject().apply {
                put("v", 1)
                put("id", rowId)
                put("item", target.item)
                put("set", setObj)
                put("addPasskeys", JSONArray())
                if (needsAndroidPin) {
                    put("addExtraUrls", JSONArray().put(androidUri))
                }
                put(
                    "base",
                    JSONObject().apply {
                        put("name", PasskeyAuthenticator.clipUtf16(target.name, 1000))
                        put("username", PasskeyAuthenticator.clipUtf16(target.username, 1000))
                        put("url", baseUrl)
                    }
                )
                put(
                    "phoneProof",
                    FillCrypto.phoneLoginEditProof(fillKey, account, rowId, target.item, this),
                )
            }
            val padded = FillCrypto.padJsonBytes(
                editJson.toString().toByteArray(StandardCharsets.UTF_8),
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

            val nextUrls = buildList {
                addAll(target.urls)
                if (cleanUrl.isNotEmpty() && none { it == cleanUrl }) add(cleanUrl)
                if (needsAndroidPin && !androidUri.isNullOrBlank()) add(androidUri)
            }
            val optimistic = target.copy(
                name = clippedName.ifEmpty { target.name },
                username = clippedUser,
                password = password,
                urls = nextUrls,
            )
            store.upsertPendingLogin(optimistic, fillKey, account)
            true
        }.getOrDefault(false)
    }

    private fun buildLoginRadioSelector(
        fallbackLabel: String,
        matchingLogins: List<FillLoginEntry>,
        initialSelection: String?,
        onSelectChanged: (String?) -> Unit,
    ): LinearLayout {
        var selectedItemId = initialSelection
        val optionsContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, 0, 0, dp(8))
        }
        fun renderOptions() {
            optionsContainer.removeAllViews()
            for (entry in matchingLogins) {
                val chosen = selectedItemId == entry.item
                optionsContainer.addView(
                    LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        background = ContextCompat.getDrawable(this@PasskeyActivity, R.drawable.pn_autofill_input_bg)
                        setPadding(dp(12), dp(10), dp(12), dp(10))
                        layoutParams = LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.WRAP_CONTENT,
                        ).apply { bottomMargin = dp(6) }
                        setOnClickListener {
                            selectedItemId = entry.item
                            onSelectChanged(selectedItemId)
                            renderOptions()
                        }

                        val labels = LinearLayout(this@PasskeyActivity).apply {
                            orientation = LinearLayout.VERTICAL
                            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                        }
                        labels.addView(
                            TextView(this@PasskeyActivity).apply {
                                text = entry.name.ifBlank { fallbackLabel }
                                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                                setTypeface(null, Typeface.BOLD)
                                setTextColor(color(R.color.pn_af_text))
                                maxLines = 1
                                ellipsize = TextUtils.TruncateAt.END
                            }
                        )
                        if (entry.username.isNotBlank()) {
                            labels.addView(
                                TextView(this@PasskeyActivity).apply {
                                    text = entry.username
                                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                                    setTextColor(color(R.color.pn_af_text_muted))
                                    maxLines = 1
                                    ellipsize = TextUtils.TruncateAt.MIDDLE
                                }
                            )
                        }
                        addView(labels)
                        addView(
                            TextView(this@PasskeyActivity).apply {
                                text = if (chosen) "\u2713" else ""
                                setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
                                setTypeface(null, Typeface.BOLD)
                                setTextColor(color(R.color.pn_af_accent))
                                setPadding(dp(8), 0, 0, 0)
                            }
                        )
                    }
                )
            }

            val createNewChosen = selectedItemId == null
            optionsContainer.addView(
                LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    background = ContextCompat.getDrawable(this@PasskeyActivity, R.drawable.pn_autofill_input_bg)
                    setPadding(dp(12), dp(10), dp(12), dp(10))
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                    )
                    setOnClickListener {
                        selectedItemId = null
                        onSelectChanged(null)
                        renderOptions()
                    }
                    addView(
                        TextView(this@PasskeyActivity).apply {
                            text = getString(R.string.pn_af_create_new_login)
                            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                            setTypeface(null, Typeface.BOLD)
                            setTextColor(color(R.color.pn_af_text))
                            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                        }
                    )
                    addView(
                        TextView(this@PasskeyActivity).apply {
                            text = if (createNewChosen) "\u2713" else ""
                            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
                            setTypeface(null, Typeface.BOLD)
                            setTextColor(color(R.color.pn_af_accent))
                            setPadding(dp(8), 0, 0, 0)
                        }
                    )
                }
            )
        }
        renderOptions()
        return optionsContainer
    }

    private fun renderPasskeyCreateConfirm(
        rpId: String,
        callingPackage: String?,
        userName: String,
        displayName: String,
        matchingLogins: List<FillLoginEntry>,
        onConfirm: (FillLoginEntry?) -> Unit,
    ) {
        cardContainer.visibility = View.VISIBLE
        pinFallbackInput = null
        cardContainer.removeAllViews()
        val subtitle = if (!callingPackage.isNullOrBlank()) "$rpId ($callingPackage)" else rpId
        renderHeader(getString(R.string.pn_af_create_passkey_title), subtitle)

        val accountLine = userName.ifBlank { displayName }
        if (accountLine.isNotBlank()) {
            cardContainer.addView(
                TextView(this).apply {
                    text = accountLine
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                    setTypeface(null, Typeface.BOLD)
                    setTextColor(color(R.color.pn_af_text))
                    setPadding(0, dp(10), 0, dp(2))
                }
            )
        }
        cardContainer.addView(
            TextView(this).apply {
                text = getString(R.string.pn_af_save_subtitle)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                setTextColor(color(R.color.pn_af_text_muted))
                setPadding(0, dp(4), 0, dp(14))
            }
        )

        val exact = matchingLogins.firstOrNull {
            userName.isNotBlank() && it.username.equals(userName, ignoreCase = true)
        }
        var selectedItemId: String? = exact?.item ?: if (userName.isBlank()) matchingLogins.firstOrNull()?.item else null

        if (matchingLogins.isNotEmpty()) {
            val optionsContainer = buildLoginRadioSelector(
                fallbackLabel = rpId,
                matchingLogins = matchingLogins,
                initialSelection = selectedItemId,
            ) { picked ->
                selectedItemId = picked
            }
            cardContainer.addView(
                ScrollView(this).apply {
                    layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                    addView(optionsContainer)
                }
            )
        }

        cardContainer.addView(
            AutofillUiChrome.buildPrimaryButton(
                this,
                getString(R.string.pn_af_create_passkey_button),
                topMarginDp = 4,
            ) {
                val chosen = selectedItemId?.let { id -> matchingLogins.firstOrNull { it.item == id } }
                onConfirm(chosen)
            }
        )
    }

    private fun finishBeginGetEmpty() {
        clearActiveFillKey()
        val emptyResponse = BeginGetCredentialResponse.Builder()
            .setCredentialEntries(emptyList())
            .setAuthenticationActions(emptyList())
            .build()
        val resultIntent = Intent()
        PendingIntentHandler.setBeginGetCredentialResponse(resultIntent, emptyResponse)
        setResult(Activity.RESULT_OK, resultIntent)
        finish()
    }

    private fun finishGetError(err: androidx.credentials.exceptions.GetCredentialException) {
        clearActiveFillKey()
        val resultIntent = Intent()
        PendingIntentHandler.setGetCredentialException(resultIntent, err)
        setResult(Activity.RESULT_OK, resultIntent)
        finish()
    }

    private fun finishCreateError(err: androidx.credentials.exceptions.CreateCredentialException) {
        clearActiveFillKey()
        val resultIntent = Intent()
        PendingIntentHandler.setCreateCredentialException(resultIntent, err)
        setResult(Activity.RESULT_OK, resultIntent)
        finish()
    }

    private fun debugLog(msg: String) {
        if ((applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            Log.i("PnCredMan", msg)
        }
    }

    private fun finishCancelled() {
        clearActiveFillKey()
        val resultIntent = Intent()
        if (beginGetRequest != null) {
            // An AuthenticationAction cancel must return RESULT_CANCELED (never
            // setGetCredentialException) so CredentialChooser dismisses cleanly.
            setResult(Activity.RESULT_CANCELED)
        } else if (getRequest != null) {
            PendingIntentHandler.setGetCredentialException(resultIntent, GetCredentialCancellationException())
            setResult(Activity.RESULT_OK, resultIntent)
        } else if (createRequest != null) {
            PendingIntentHandler.setCreateCredentialException(resultIntent, CreateCredentialCancellationException())
            setResult(Activity.RESULT_OK, resultIntent)
        } else {
            setResult(Activity.RESULT_CANCELED)
        }
        finish()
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
