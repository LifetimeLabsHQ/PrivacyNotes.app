package app.privacynotes.phoneautofill

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.os.CancellationSignal
import android.os.OutcomeReceiver
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.core.graphics.drawable.IconCompat
import androidx.credentials.exceptions.ClearCredentialException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.provider.AuthenticationAction
import androidx.credentials.provider.BeginCreateCredentialRequest
import androidx.credentials.provider.BeginCreateCredentialResponse
import androidx.credentials.provider.BeginCreatePasswordCredentialRequest
import androidx.credentials.provider.BeginCreatePublicKeyCredentialRequest
import androidx.credentials.provider.BeginGetCredentialRequest
import androidx.credentials.provider.BeginGetCredentialResponse
import androidx.credentials.provider.BeginGetPublicKeyCredentialOption
import androidx.credentials.provider.CreateEntry
import androidx.credentials.provider.CredentialProviderService
import androidx.credentials.provider.ProviderClearCredentialStateRequest
import org.json.JSONObject
import java.io.File
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.util.Locale

/**
 * Android 14+ (API 34+) Credential Manager provider serving passkeys and
 * passwords from the locally encrypted fill copy.
 *
 * Security invariants:
 * - Zero network calls; never exposes credentials before user auth in PasskeyActivity.
 * - Uses explicit ComponentName + FLAG_MUTABLE + random request codes on every PendingIntent
 *   (required for targetSdk 36).
 * - Manifest action is strictly `android.service.credentials.CredentialProviderService`.
 * Spec: docs/internal/plans/mobile-password-manager.md (section 4.3, trap 9)
 */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
class PnCredentialProviderService : CredentialProviderService() {
    companion object {
        const val EXTRA_MODE = "pn_cm_mode"
        const val MODE_GET = "get"
        const val MODE_CREATE_PASSKEY = "create_passkey"
        const val MODE_CREATE_PASSWORD = "create_password"
    }

    private fun debugLog(msg: String) {
        if ((applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            Log.i("PnCredMan", msg)
        }
    }

    private fun readReadyMeta(): FillMeta? {
        val store = FillStore(File(filesDir, "fill"), AndroidFillKeystore())
        val meta = store.readMeta() ?: return null
        val ready = store.copyFile.isFile &&
            !meta.wipedByLockout &&
            !meta.suspendedByPhraseChange &&
            !meta.account.isNullOrBlank() &&
            FillCrypto.isValidAccount(meta.account)
        return if (ready) meta else null
    }

    private fun browserHostOf(request: BeginGetCredentialRequest): String? {
        val info = request.callingAppInfo ?: return null
        if (!info.isOriginPopulated()) return null
        val allowlist = runCatching {
            resources.openRawResource(R.raw.fido2_privileged_google)
                .bufferedReader(StandardCharsets.UTF_8)
                .use { it.readText() }
        }.getOrNull() ?: return null
        val origin = runCatching { info.getOrigin(allowlist) }.getOrNull() ?: return null
        return when (val resolved = CredManVerifier.resolveOriginMode(true, origin)) {
            is OriginResolution.Browser -> resolved.host
            else -> null
        }
    }

    /**
     * For verified privileged browsers only (never arbitrary native apps, which
     * would otherwise gain a passkey-membership oracle), when the RAM cache or
     * hardware-keyed blind RP ID tag index on disk is populated for the current
     * fill-copy generation and every requested RP ID matches the browser host
     * and has no passkey in our vault, return true so Chrome falls straight
     * through to keyboard password autofill instead of popping a modal sheet.
     */
    private fun shouldSkipPasskeyOnlyRequest(request: BeginGetCredentialRequest, meta: FillMeta): Boolean {
        val account = meta.account ?: return false
        val options = request.beginGetCredentialOptions
        if (options.isEmpty()) return false
        if (options.any { it !is BeginGetPublicKeyCredentialOption }) return false

        val browserHost = browserHostOf(request) ?: return false
        val requestedRpIds = mutableSetOf<String>()
        for (opt in options) {
            val pkOpt = opt as BeginGetPublicKeyCredentialOption
            val reqJson = runCatching { JSONObject(pkOpt.requestJson) }.getOrNull() ?: return false
            val rpId = reqJson.optString("rpId", "").trim().lowercase(Locale.US)
                .ifEmpty { browserHost.lowercase(Locale.US) }
            if (!PasskeyAuthenticator.isValidRpId(rpId)) return false
            if (!CredManVerifier.rpIdMatchesBrowserHost(rpId, browserHost)) return false
            requestedRpIds.add(rpId)
        }
        if (requestedRpIds.isEmpty()) return false

        val knownRpIds = AutofillRequestVault.knownPasskeyRpIds(account, meta.updatedAt)
        if (knownRpIds != null) {
            return requestedRpIds.none { knownRpIds.contains(it) }
        }
        val store = FillStore(File(filesDir, "fill"), AndroidFillKeystore())
        val diskMatch = store.hasPasskeyForAnyRpId(account, meta.updatedAt, requestedRpIds)
        return diskMatch == false
    }

    private fun mutablePendingIntent(mode: String): PendingIntent {
        val intent = Intent(this, PasskeyActivity::class.java).apply {
            putExtra(EXTRA_MODE, mode)
        }
        return PendingIntent.getActivity(
            this,
            AutofillRequestVault.nextRequestCode(),
            intent,
            PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }

    override fun onBeginGetCredentialRequest(
        request: BeginGetCredentialRequest,
        cancellationSignal: CancellationSignal,
        callback: OutcomeReceiver<BeginGetCredentialResponse, GetCredentialException>,
    ) {
        if (cancellationSignal.isCanceled) return
        val optionTypes = request.beginGetCredentialOptions.joinToString(",") { it.javaClass.simpleName }
        val pkg = request.callingAppInfo?.packageName ?: "-"
        val meta = readReadyMeta()
        if (meta == null) {
            debugLog("onBeginGet skipped (store not ready): pkg=$pkg options=[$optionTypes]")
            callback.onResult(BeginGetCredentialResponse())
            return
        }
        if (shouldSkipPasskeyOnlyRequest(request, meta)) {
            debugLog("onBeginGet skipped (no passkey for browser rpId in tag cache): pkg=$pkg options=[$optionTypes]")
            callback.onResult(BeginGetCredentialResponse())
            return
        }
        try {
            debugLog("onBeginGet authAction: pkg=$pkg options=[$optionTypes]")
            val action = AuthenticationAction(
                title = getString(R.string.pn_af_unlock_title),
                pendingIntent = mutablePendingIntent(MODE_GET),
            )
            val response = BeginGetCredentialResponse.Builder()
                .setAuthenticationActions(listOf(action))
                .build()
            callback.onResult(response)
        } catch (e: Exception) {
            callback.onError(GetCredentialUnknownException(e.message))
        }
    }

    override fun onBeginCreateCredentialRequest(
        request: BeginCreateCredentialRequest,
        cancellationSignal: CancellationSignal,
        callback: OutcomeReceiver<BeginCreateCredentialResponse, CreateCredentialException>,
    ) {
        if (cancellationSignal.isCanceled) return
        val pkg = request.callingAppInfo?.packageName ?: "-"
        if (readReadyMeta() == null) {
            debugLog("onBeginCreate skipped (store not ready): pkg=$pkg type=${request.javaClass.simpleName}")
            callback.onResult(BeginCreateCredentialResponse())
            return
        }
        try {
            val mode = when (request) {
                is BeginCreatePublicKeyCredentialRequest -> MODE_CREATE_PASSKEY
                is BeginCreatePasswordCredentialRequest -> MODE_CREATE_PASSWORD
                else -> {
                    debugLog("onBeginCreate unsupported: pkg=$pkg type=${request.javaClass.simpleName}")
                    callback.onResult(BeginCreateCredentialResponse())
                    return
                }
            }
            debugLog("onBeginCreate ready: pkg=$pkg mode=$mode")
            val icon = IconCompat.createWithResource(this, R.drawable.ic_pn_autofill_brand).toIcon(this)
            val entry = CreateEntry.Builder(
                accountName = getString(R.string.pn_af_title),
                pendingIntent = mutablePendingIntent(mode),
            )
                .setDescription(getString(R.string.pn_af_save_subtitle))
                .setIcon(icon)
                .setLastUsedTime(Instant.now())
                .setAutoSelectAllowed(true)
                .build()
            val response = BeginCreateCredentialResponse.Builder()
                .setCreateEntries(listOf(entry))
                .build()
            callback.onResult(response)
        } catch (e: Exception) {
            callback.onError(CreateCredentialUnknownException(e.message))
        }
    }

    override fun onClearCredentialStateRequest(
        request: ProviderClearCredentialStateRequest,
        cancellationSignal: CancellationSignal,
        callback: OutcomeReceiver<Void?, ClearCredentialException>,
    ) {
        callback.onResult(null)
    }
}
