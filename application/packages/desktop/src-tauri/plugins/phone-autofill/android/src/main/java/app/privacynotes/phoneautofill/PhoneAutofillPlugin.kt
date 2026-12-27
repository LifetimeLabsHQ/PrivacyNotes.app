package app.privacynotes.phoneautofill

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.CancellationSignal
import android.provider.Settings
import android.view.autofill.AutofillManager
import android.webkit.WebView
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.providerevents.ProviderEventsManager
import androidx.credentials.providerevents.exception.ImportCredentialsCancellationException
import androidx.credentials.providerevents.exception.ImportCredentialsException
import androidx.credentials.providerevents.exception.ImportCredentialsInvalidJsonException
import androidx.credentials.providerevents.exception.ImportCredentialsNoExportOptionException
import androidx.credentials.providerevents.exception.ImportCredentialsProviderConfigurationException
import androidx.credentials.providerevents.exception.ImportCredentialsUnknownErrorException
import androidx.credentials.providerevents.transfer.CredentialTypes
import androidx.credentials.providerevents.transfer.ImportCredentialsRequest
import androidx.credentials.providerevents.transfer.ProviderImportCredentialsResponse
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.nio.charset.StandardCharsets
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal object BrowserProbe {
    private fun singleFlight() = ThreadPoolExecutor(0, 1, 30, TimeUnit.SECONDS, SynchronousQueue())
    private val probes = singleFlight()
    private var active: CompletableFuture<List<String>>? = null
    private val cancellations = singleFlight()
    private val timer = Executors.newSingleThreadScheduledExecutor()

    fun trusted(pkg: String, cert: String?, owner: String?): Boolean =
        owner == pkg && BrowserAllowlist.isVerifiedBrowser(pkg, cert)

    // A provider can ignore cancellation. Never queue another probe behind it or wait on the store worker.
    @Synchronized
    fun run(timeoutMs: Long = 2000, cancel: () -> Unit = {}, query: () -> List<String>, reply: (List<String>) -> Unit) {
        // Focus and visibility can refresh together. Both need the same warning and deadline.
        active?.takeUnless { it.isDone }?.let {
            it.thenAccept(reply)
            return
        }
        val result = CompletableFuture<List<String>>()
        result.thenAccept(reply)
        val task = try {
            probes.submit {
                result.complete(runCatching(query).getOrDefault(emptyList()))
            }
        } catch (_: RejectedExecutionException) {
            // Completion callbacks run before the worker can accept its next task.
            result.complete(active?.getNow(emptyList()) ?: emptyList())
            return
        }
        active = result
        timer.schedule({
            if (result.complete(emptyList())) {
                task.cancel(true)
                // Cancellation itself can call the provider over Binder. Keep the timeout thread free.
                runCatching { cancellations.execute { runCatching(cancel) } }
            }
        }, timeoutMs, TimeUnit.MILLISECONDS)
    }
}

@InvokeArg
class StatusArgs {
    var account: String? = null
    var includeChromeStatus: Boolean = false
}

@InvokeArg
class AccountArgs {
    var account: String = ""
}

@InvokeArg
class DeviceDeriveArgs {
    var account: String = ""
    var context: String = ""
    var wrapSaltB64: String? = null
    var createIfMissing: Boolean = false
}

@InvokeArg
class SetupArgs {
    var account: String = ""
    var fillKeyB64: String = ""
    var appWrapJson: String = ""
    var secret: String = ""
    var secretKind: String = "pin"
    var inboxPublicB64: String = ""
    var useBiometric: Boolean = true
    var quickTypeEnabled: Boolean = true
    var isPro: Boolean = false
    var copyBinB64: String = ""
    var itemCount: Int = 0
    var updatedAt: Long = 0
}

@InvokeArg
class CopyWriteArgs {
    var account: String = ""
    var copyBinB64: String = ""
    var itemCount: Int = 0
    var updatedAt: Long = 0
    var isPro: Boolean = false
    var quickTypeEnabled: Boolean = true
    var inboxPublicB64: String? = null
    var clearPending: Boolean = false
}

@InvokeArg
class OutboxIdArgs {
    var id: String = ""
}

@InvokeArg
class OutboxRemoveArgs {
    var id: String = ""
    var clearPending: Boolean = false
}

@InvokeArg
class AppWrapWriteArgs {
    var account: String = ""
    var appWrapJson: String = ""
    var inboxPublicB64: String? = null
}

@InvokeArg
class SecretRewrapArgs {
    var account: String = ""
    var fillKeyB64: String = ""
    var secret: String = ""
    var secretKind: String = "pin"
}

@InvokeArg
class BioRebindArgs {
    var account: String = ""
    var fillKeyB64: String = ""
    var enabled: Boolean = true
}

@InvokeArg
class ClearArgs {
    var keepOutbox: Boolean = false
}

@InvokeArg
class OpenOsSettingsArgs {
    var browserPackage: String? = null
}

/** How a Credential Transfer import that ended without a document answers the
 *  web app: null for a cancel (`{ cancelled: true }`, no message), else the
 *  error code. */
object CxpImportError {
    fun code(e: ImportCredentialsException): String? = when (e) {
        is ImportCredentialsCancellationException -> null
        // providerevents 1.0.0-beta01 cannot read a cancel back out of a result:
        // `toJetpackGetException` has no branch for the cancellation type and
        // falls through to UnknownError, so the picker's Cancel, X and Back
        // (which carry that exception) all arrive as this one.
        is ImportCredentialsUnknownErrorException -> null
        // No app on this phone offers an export.
        is ImportCredentialsNoExportOptionException -> "unavailable"
        is ImportCredentialsProviderConfigurationException -> "unsupported"
        is ImportCredentialsInvalidJsonException -> "bad-format"
        else -> "io"
    }
}

/**
 * Android native bridge for Phone Autofill & Passkeys.
 * Reached exclusively from Rust (`src/fill_copy.rs`). Never receives
 * `localDataKey` or `fillAppSubkey`.
 */
@TauriPlugin
class PhoneAutofillPlugin(private val activity: Activity) : Plugin(activity) {
    companion object {
        private val THIRD_PARTY_AUTOFILL_BROWSERS = listOf(
            "com.android.chrome",
            "com.chrome.beta",
            "com.brave.browser",
            "com.vivaldi.browser",
        )

        /** What a Credential Exchange import asks the other app for: every
         *  type the CXF importer reads (section 3.2 of the spec). */
        private val CXP_IMPORT_TYPES = setOf(
            CredentialTypes.CREDENTIAL_TYPE_BASIC_AUTH,
            CredentialTypes.CREDENTIAL_TYPE_PUBLIC_KEY,
            CredentialTypes.CREDENTIAL_TYPE_TOTP,
            CredentialTypes.CREDENTIAL_TYPE_GENERATED_PASSWORD,
            CredentialTypes.CREDENTIAL_TYPE_NOTE,
            CredentialTypes.CREDENTIAL_TYPE_CUSTOM_FIELDS,
            CredentialTypes.CREDENTIAL_TYPE_CREDIT_CARD,
            CredentialTypes.CREDENTIAL_TYPE_SSH_KEY,
            CredentialTypes.CREDENTIAL_TYPE_WIFI,
            CredentialTypes.CREDENTIAL_TYPE_API_KEY,
            CredentialTypes.CREDENTIAL_TYPE_PERSON_NAME,
            CredentialTypes.CREDENTIAL_TYPE_ADDRESS,
            CredentialTypes.CREDENTIAL_TYPE_PASSPORT,
            CredentialTypes.CREDENTIAL_TYPE_DRIVERS_LICENSE,
            CredentialTypes.CREDENTIAL_TYPE_IDENTITY_DOCUMENT,
        )

        /** Where `providerevents` puts the incoming document in plain text. */
        private const val CXP_TRANSFER_DIR = "import_export_temp"
    }

    private val queue = Executors.newSingleThreadExecutor()
    private val worker = FillStore.storeWorker(queue)
    private val cxpImporting = AtomicBoolean(false)

    override fun load(webView: WebView) {
        super.load(webView)
        queue.execute {
            sweepCxpTransferDir()
            // Upgrades and a reinstall: bring the transfer entry in line with the store.
            runCatching { CredentialExportRegistry.sync(activity, openStore()) }
        }
    }

    /** Deletes whatever an import left in the transfer folder (a crash, a kill). */
    private fun sweepCxpTransferDir() {
        runCatching { File(activity.cacheDir, CXP_TRANSFER_DIR).listFiles()?.forEach { it.delete() } }
    }

    private fun syncCxp(store: FillStore) = CredentialExportRegistry.sync(activity, store)

    private fun openStore(): FillStore =
        FillStore.forApp(activity)

    private fun isSystemAutofillEnabled(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
        val mgr = activity.getSystemService(AutofillManager::class.java) ?: return false
        return runCatching { mgr.hasEnabledAutofillServices() }.getOrDefault(false)
    }

    private fun defaultBrowserPackage(): String? {
        return runCatching {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com"))
            @Suppress("DEPRECATION")
            activity.packageManager.resolveActivity(intent, android.content.pm.PackageManager.MATCH_DEFAULT_ONLY)
                ?.activityInfo
                ?.packageName
                ?.lowercase()
        }.getOrNull()
    }

    // A browser without a readable setting is unknown. Only an explicit 0 needs a warning.
    private fun blockedBrowserPackages(signal: CancellationSignal): List<String> {
        val blocked = mutableListOf<String>()
        for (pkg in THIRD_PARTY_AUTOFILL_BROWSERS) {
            if (signal.isCanceled || Thread.currentThread().isInterrupted) break
            val cert = AndroidPackageCertResolver.signingCertSha256(activity, pkg)
            val authority = "$pkg.AutofillThirdPartyModeContentProvider"
            val owner = runCatching { activity.packageManager.resolveContentProvider(authority, 0)?.packageName }.getOrNull()
            if (!BrowserProbe.trusted(pkg, cert, owner)) continue
            val uri = Uri.Builder()
                .scheme("content")
                .authority(authority)
                .path("autofill_third_party_mode")
                .build()
            val result = runCatching {
                activity.contentResolver.query(uri, arrayOf("autofill_third_party_state"), null, null, null, signal)?.use { c ->
                    if (c.moveToFirst()) {
                        val col = c.getColumnIndex("autofill_third_party_state")
                        if (col >= 0 && !c.isNull(col)) c.getInt(col) else null
                    } else {
                        null
                    }
                }
            }.getOrNull()
            if (result == 0) blocked.add(pkg)
        }
        if (blocked.size < 2) return blocked
        val preferred = defaultBrowserPackage()
        return blocked.sortedByDescending { it == preferred }
    }

    private fun buildStatusObject(
        store: FillStore,
        expectedAccount: String?,
        blocked: List<String>? = null,
    ): JSObject {
        val meta = store.readMeta()
        val storedAccount = meta?.account
        val accountMatch = expectedAccount == null || storedAccount == null || storedAccount == expectedAccount
        val hasCopy = accountMatch && store.copyFile.isFile
        val appWrapStr = if (accountMatch) store.readAppWrapJson() else null
        val hasAppWrap = appWrapStr != null
        val hasSecret = accountMatch && store.secretWrapFile.isFile
        val bioWrap = if (accountMatch) store.readBioWrap() else null
        val hasBio = bioWrap != null

        val wiped = meta?.wipedByLockout ?: false
        val suspended = meta?.suspendedByPhraseChange ?: false
        val enabled = hasCopy && hasAppWrap && !wiped && !suspended

        val ret = JSObject()
        ret.put("enabled", enabled)
        ret.put("outboxWritersIdle", store.outboxWritersIdle())
        ret.put("hasSecretWrap", hasSecret)
        ret.put("hasBiometricWrap", hasBio)
        ret.put("wipedByLockout", wiped)
        ret.put("suspendedByPhraseChange", suspended)
        ret.put("itemCount", if (enabled) (meta?.itemCount ?: 0) else 0)
        ret.put("updatedAt", if (enabled) (meta?.updatedAt ?: 0L) else 0L)
        ret.put("systemEnabled", isSystemAutofillEnabled())
        if (blocked != null) ret.put("blockedBrowserPackages", JSArray(blocked))
        ret.put("quickTypeEnabled", meta?.quickTypeEnabled ?: true)
        val hasStrongBio = BiometricManager.from(activity).canAuthenticate(BIOMETRIC_STRONG) ==
            BiometricManager.BIOMETRIC_SUCCESS
        ret.put("biometryType", if (hasStrongBio) "fingerprint" else "none")
        meta?.secretKind?.let { ret.put("secretKind", it) }
        storedAccount?.let { ret.put("account", it) }
        appWrapStr?.let { ret.put("appWrapJson", it) }
        return ret
    }

    @Command
    fun status(invoke: Invoke) {
        val args = runCatching { invoke.parseArgs(StatusArgs::class.java) }.getOrNull()
        fun resolve(blocked: List<String>?) = worker.execute {
            try {
                invoke.resolve(buildStatusObject(openStore(), args?.account?.lowercase(), blocked))
            } catch (e: Exception) {
                invoke.reject("io", "io")
            }
        }
        if (args?.includeChromeStatus == true) {
            val signal = CancellationSignal()
            BrowserProbe.run(cancel = signal::cancel, query = { blockedBrowserPackages(signal) }, reply = ::resolve)
        } else resolve(null)
    }

    @Command
    fun deviceDerive(invoke: Invoke) {
        val args = invoke.parseArgs(DeviceDeriveArgs::class.java)
        worker.execute {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                return@execute invoke.reject("unsupported", "unsupported")
            }
            val account = args.account.lowercase()
            if (!FillCrypto.isValidAccount(account) || args.context != "app") {
                return@execute invoke.reject("bad-arg", "bad-arg")
            }
            val ctxBytes = FillCrypto.DEVICE_APP_CONTEXT
            val saltB64 = args.wrapSaltB64 ?: return@execute invoke.reject("bad-arg", "bad-arg")
            val salt = runCatching { PnBase64.decode(saltB64) }.getOrNull()
            if (salt == null || salt.size != 32) {
                return@execute invoke.reject("bad-arg", "bad-arg")
            }
            try {
                val store = openStore()
                if (args.createIfMissing) {
                    store.keystore.ensureDeviceHmacKey()
                }
                val secret = store.keystore.deriveDeviceSecret(salt, ctxBytes)
                try {
                    val ret = JSObject()
                    ret.put("secretB64", PnBase64.encode(secret))
                    invoke.resolve(ret)
                } finally {
                    FillCrypto.zeroize(secret)
                }
            } catch (e: IllegalStateException) {
                invoke.reject("key-missing", "key-missing")
            } catch (e: Exception) {
                invoke.reject("io", "io")
            }
        }
    }

    @Command
    fun setup(invoke: Invoke) {
        val args = invoke.parseArgs(SetupArgs::class.java)
        worker.execute {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                return@execute invoke.reject("unsupported", "unsupported")
            }
            val account = args.account.lowercase()
            if (!FillCrypto.isValidAccount(account) || (args.secretKind != "pin" && args.secretKind != "passcode")) {
                return@execute invoke.reject("bad-arg", "bad-arg")
            }
            val fillKey = runCatching { PnBase64.decode(args.fillKeyB64) }.getOrNull()
            val inboxPub = runCatching { PnBase64.decode(args.inboxPublicB64) }.getOrNull()
            val copyBin = runCatching { PnBase64.decode(args.copyBinB64) }.getOrNull()
            if (fillKey == null || fillKey.size != 32 || inboxPub == null || inboxPub.size != 32 || copyBin == null) {
                return@execute invoke.reject("bad-arg", "bad-arg")
            }
            try {
                val store = openStore()
                store.ensureDirs()
                writeSecretWrap(store, account, fillKey, args.secret, args.secretKind)
                store.writeAtomic(store.appWrapFile, args.appWrapJson.toByteArray(StandardCharsets.UTF_8))
                store.writeAtomic(store.copyFile, copyBin)
                store.removePendingCopy()
                AutofillRequestVault.clearAll()
                store.writeFailCount(0, account)

                store.keystore.deleteAllBioKeys()
                store.bioWrapFile.delete()
                var bioStored = false
                if (args.useBiometric && BiometricManager.from(activity).canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS) {
                    val bioWrap = runCatching { store.keystore.createBioWrap(fillKey) }.getOrNull()
                    if (bioWrap != null) {
                        store.writeAtomic(store.bioWrapFile, bioWrap.toJson().toString().toByteArray(StandardCharsets.UTF_8))
                        bioStored = true
                    }
                }

                store.writeMeta(
                    FillMeta(
                        v = 1,
                        account = account,
                        updatedAt = args.updatedAt,
                        itemCount = args.itemCount,
                        secretKind = args.secretKind,
                        biometricEnabled = bioStored,
                        quickTypeEnabled = args.quickTypeEnabled,
                        isPro = args.isPro,
                        wipedByLockout = false,
                        suspendedByPhraseChange = false,
                        inboxPublicB64 = args.inboxPublicB64,
                        cxpEntryId = FillMeta.newCxpEntryId(),
                    )
                )
                syncCxp(store)
                invoke.resolve(buildStatusObject(store, account))
            } catch (e: Exception) {
                invoke.reject("io", "io")
            } finally {
                FillCrypto.zeroize(fillKey)
            }
        }
    }

    @Command
    fun copyWrite(invoke: Invoke) {
        val args = invoke.parseArgs(CopyWriteArgs::class.java)
        worker.execute {
            val account = args.account.lowercase()
            val copyBin = runCatching { PnBase64.decode(args.copyBinB64) }.getOrNull()
            if (!FillCrypto.isValidAccount(account) || !FillStore.validInboxPublic(args.inboxPublicB64) || copyBin == null) {
                return@execute invoke.reject("bad-arg", "bad-arg")
            }
            try {
                val store = openStore()
                val prev = store.ownedMeta(account) ?: return@execute invoke.reject("gone", "gone")
                store.writeAtomic(store.copyFile, copyBin)
                if (args.clearPending) {
                    store.removePendingCopy()
                }
                val hasUnlockWrap = store.secretWrapFile.isFile || store.readBioWrap() != null
                val suspended = prev.suspendedByPhraseChange && !hasUnlockWrap
                store.writeMeta(
                    prev.copy(
                        account = account,
                        itemCount = args.itemCount,
                        updatedAt = args.updatedAt,
                        isPro = args.isPro,
                        quickTypeEnabled = args.quickTypeEnabled,
                        // Preserve phrase-change suspension until an unlock wrap exists, without
                        // turning a remote PIN drop (D3) on a non-biometric phone into suspension.
                        suspendedByPhraseChange = suspended,
                        inboxPublicB64 = args.inboxPublicB64 ?: prev.inboxPublicB64,
                        // A store set up before Credential Exchange gets its entry id here.
                        cxpEntryId = if (!suspended && !prev.wipedByLockout) {
                            prev.cxpEntryId ?: FillMeta.newCxpEntryId()
                        } else {
                            prev.cxpEntryId
                        },
                    )
                )
                syncCxp(store)
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject("io", "io")
            }
        }
    }

    @Command
    fun appWrapWrite(invoke: Invoke) {
        val args = invoke.parseArgs(AppWrapWriteArgs::class.java)
        worker.execute {
            val account = args.account.lowercase()
            if (!FillCrypto.isValidAccount(account) || !FillStore.validInboxPublic(args.inboxPublicB64)) {
                return@execute invoke.reject("bad-arg", "bad-arg")
            }
            try {
                val store = openStore()
                val prev = store.ownedMeta(account) ?: return@execute invoke.reject("gone", "gone")
                store.writeAtomic(store.appWrapFile, args.appWrapJson.toByteArray(StandardCharsets.UTF_8))
                val pub = args.inboxPublicB64
                if (pub != null) {
                    store.writeMeta(prev.copy(inboxPublicB64 = pub))
                }
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject("io", "io")
            }
        }
    }

    private fun writeSecretWrap(store: FillStore, account: String, fillKey: ByteArray, secret: String, secretKind: String) {
        store.keystore.ensureDeviceHmacKey()
        val hkdfSalt = FillCrypto.randomBytes(32)
        val dSec = store.keystore.deriveDeviceSecret(hkdfSalt, FillCrypto.DEVICE_SECRET_CONTEXT)
        val secretWrap = try {
            FillCrypto.sealSecretWrap(
                fillKey = fillKey,
                secret = secret,
                secretKind = secretKind,
                account = account,
                deviceSecret = dSec,
                fixedHkdfSalt = hkdfSalt,
            )
        } finally {
            FillCrypto.zeroize(dSec)
        }
        store.writeAtomic(store.secretWrapFile, secretWrap.toJson().toString().toByteArray(StandardCharsets.UTF_8))
    }

    @Command
    fun secretRewrap(invoke: Invoke) {
        val args = invoke.parseArgs(SecretRewrapArgs::class.java)
        worker.execute {
            val account = args.account.lowercase()
            val fillKey = runCatching { PnBase64.decode(args.fillKeyB64) }.getOrNull()
            if (!FillCrypto.isValidAccount(account) || fillKey == null || fillKey.size != 32 ||
                (args.secretKind != "pin" && args.secretKind != "passcode")
            ) {
                return@execute invoke.reject("bad-arg", "bad-arg")
            }
            try {
                val store = openStore()
                // Refuse a late re-wrap after fill_clear / lockout removed app.wrap, or
                // for another account, so it cannot put a door back on wiped files.
                if (!store.appWrapFile.isFile || (store.readMeta()?.account?.let { it != account } == true)) {
                    return@execute invoke.reject("gone", "gone")
                }
                writeSecretWrap(store, account, fillKey, args.secret, args.secretKind)
                store.writeFailCount(0, account)
                val prev = store.readMeta() ?: FillMeta(v = 1, account = account)
                store.writeMeta(
                    prev.copy(
                        account = account,
                        secretKind = args.secretKind,
                        wipedByLockout = false,
                        // A phrase-change pause ends when the copy lands (copyWrite), not
                        // here: a re-wrap that is not followed by a copy must leave it paused.
                        suspendedByPhraseChange = prev.suspendedByPhraseChange && !store.copyFile.isFile,
                    )
                )
                syncCxp(store)
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject("io", "io")
            } finally {
                FillCrypto.zeroize(fillKey)
            }
        }
    }

    @Command
    fun bioRebind(invoke: Invoke) {
        val args = invoke.parseArgs(BioRebindArgs::class.java)
        worker.execute {
            val account = args.account.lowercase()
            val fillKey = runCatching { PnBase64.decode(args.fillKeyB64) }.getOrNull()
            if (!FillCrypto.isValidAccount(account) || fillKey == null || fillKey.size != 32) {
                return@execute invoke.reject("bad-arg", "bad-arg")
            }
            try {
                val store = openStore()
                val meta = store.ownedMeta(account) ?: return@execute invoke.reject("gone", "gone")
                val rebound = store.rebindBiometric(meta, fillKey, args.enabled) {
                    BiometricManager.from(activity).canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS
                }
                if (!rebound) return@execute invoke.reject("unsupported", "unsupported")
                syncCxp(store)
                val ret = JSObject()
                ret.put("value", args.enabled)
                invoke.resolve(ret)
            } catch (e: Exception) {
                invoke.reject("io", "io")
            } finally {
                FillCrypto.zeroize(fillKey)
            }
        }
    }

    @Command
    fun secretDrop(invoke: Invoke) {
        val args = invoke.parseArgs(AccountArgs::class.java)
        worker.execute {
            val account = args.account.lowercase()
            if (!FillCrypto.isValidAccount(account)) return@execute invoke.reject("bad-arg", "bad-arg")
            try {
                val store = openStore()
                store.ownedMeta(account) ?: return@execute invoke.reject("gone", "gone")
                runCatching { store.secretWrapFile.delete() }
                runCatching { store.counterFile.delete() }
                store.keystore.deleteCounterKey()
                syncCxp(store)
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject("io", "io")
            }
        }
    }

    @Command
    fun suspend(invoke: Invoke) {
        val args = invoke.parseArgs(AccountArgs::class.java)
        worker.execute {
            try {
                openStore().suspendForPhraseChange(args.account.lowercase())
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject("io", "io")
            }
        }
    }

    @Command
    fun clear(invoke: Invoke) {
        val args = runCatching { invoke.parseArgs(ClearArgs::class.java) }.getOrNull()
        worker.execute {
            try {
                openStore().clear(keepOutbox = args?.keepOutbox ?: false)
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject("io", "io")
            }
        }
    }

    @Command
    fun outboxList(invoke: Invoke) {
        worker.execute {
            try {
                val items = openStore().listOutbox()
                val arr = org.json.JSONArray()
                for (item in items) {
                    arr.put(
                        org.json.JSONObject()
                            .put("id", item.id)
                            .put("kind", item.kind)
                            .put("bytes", item.bytes)
                    )
                }
                val ret = JSObject()
                ret.put("items", arr)
                invoke.resolve(ret)
            } catch (_: Exception) {
                invoke.reject("io", "io")
            }
        }
    }

    @Command
    fun outboxRead(invoke: Invoke) {
        val args = invoke.parseArgs(OutboxIdArgs::class.java)
        worker.execute {
            val id = args.id.lowercase()
            if (!FillCrypto.isValidUuid(id)) {
                return@execute invoke.reject("bad-arg", "bad-arg")
            }
            try {
                val entry = openStore().readOutbox(id)
                    ?: return@execute invoke.reject("gone", "gone")
                val ret = JSObject()
                ret.put("id", entry.id)
                ret.put("kind", entry.kind)
                ret.put("payload", entry.payload)
                invoke.resolve(ret)
            } catch (_: Exception) {
                invoke.reject("io", "io")
            }
        }
    }

    @Command
    fun outboxRemove(invoke: Invoke) {
        val args = invoke.parseArgs(OutboxRemoveArgs::class.java)
        worker.execute {
            val id = args.id.lowercase()
            if (!FillCrypto.isValidUuid(id)) {
                return@execute invoke.reject("bad-arg", "bad-arg")
            }
            try {
                openStore().removeOutbox(id, args.clearPending)
                invoke.resolve()
            } catch (_: Exception) {
                invoke.reject("io", "io")
            }
        }
    }

    /** Android Credential Transfer: Android 8+ with a Play services build that
     *  carries it. Exporting is the other app's move (it imports from the entry
     *  `CredentialExportRegistry` keeps), so this app never starts one. */
    @Command
    fun cxpStatus(invoke: Invoke) {
        queue.execute {
            val supported = CredentialExportRegistry.isAvailable(activity)
            val ret = JSObject()
            ret.put("supported", supported)
            ret.put("canImport", supported)
            ret.put("canExport", false)
            // No system decoder in between: a passkey's PRF secret arrives as sent.
            ret.put("supportsPrfExtensions", supported)
            invoke.resolve(ret)
        }
    }

    /**
     * Asks the system to import from another app: its CXF document goes via this
     * app's cache to the web importer (capped at 8 MiB) and the file is deleted
     * here whatever happens. A closed picker answers `{ cancelled: true }`.
     */
    @Command
    fun cxpImport(invoke: Invoke) {
        if (!CredentialExportRegistry.isAvailable(activity)) return invoke.reject("unsupported", "unsupported")
        // One import at a time; a second tap while the picker is up fails plainly.
        if (!cxpImporting.compareAndSet(false, true)) return invoke.reject("io", "io")
        val request = ImportCredentialsRequest(CXP_IMPORT_TYPES, emptySet())
        val callback = object : CredentialManagerCallback<ProviderImportCredentialsResponse, ImportCredentialsException> {
            override fun onResult(result: ProviderImportCredentialsResponse) {
                try {
                    val json = result.response.responseJson
                    if (json.toByteArray(StandardCharsets.UTF_8).size > CxfBuilder.MAX_CXF_JSON_BYTES) {
                        invoke.reject("too-large", "too-large")
                    } else {
                        val ret = JSObject()
                        ret.put("cxfJson", json)
                        invoke.resolve(ret)
                    }
                } catch (_: Exception) {
                    invoke.reject("io", "io")
                } finally {
                    sweepCxpTransferDir()
                    cxpImporting.set(false)
                }
            }

            override fun onError(e: ImportCredentialsException) {
                try {
                    val code = CxpImportError.code(e)
                    if (code == null) invoke.resolve(JSObject().apply { put("cancelled", true) }) else invoke.reject(code, code)
                } finally {
                    sweepCxpTransferDir()
                    cxpImporting.set(false)
                }
            }
        }
        activity.runOnUiThread {
            try {
                ProviderEventsManager.create(activity).importCredentialsAsync(activity, request, null, queue, callback)
            } catch (_: Exception) {
                sweepCxpTransferDir()
                cxpImporting.set(false)
                invoke.reject("io", "io")
            }
        }
    }

    @Command
    fun openOsSettings(invoke: Invoke) {
        val args = runCatching { invoke.parseArgs(OpenOsSettingsArgs::class.java) }.getOrNull()
        val rawBrowserPkg = args?.browserPackage?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }
        if (rawBrowserPkg != null) {
            val cert = AndroidPackageCertResolver.signingCertSha256(activity, rawBrowserPkg)
            if (rawBrowserPkg !in THIRD_PARTY_AUTOFILL_BROWSERS || !BrowserAllowlist.isVerifiedBrowser(rawBrowserPkg, cert)) {
                return invoke.reject("bad-arg", "bad-arg")
            }
        }
        activity.runOnUiThread {
            try {
                if (rawBrowserPkg != null) {
                    val intent = Intent(Intent.ACTION_APPLICATION_PREFERENCES).apply {
                        addCategory(Intent.CATEGORY_DEFAULT)
                        addCategory(Intent.CATEGORY_APP_BROWSER)
                        addCategory(Intent.CATEGORY_PREFERENCE)
                        setPackage(rawBrowserPkg)
                    }
                    if (runCatching { activity.startActivity(intent) }.isSuccess) {
                        invoke.resolve()
                    } else {
                        invoke.reject("unavailable", "unavailable")
                    }
                    return@runOnUiThread
                }

                val candidates = buildList {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                        add(
                            Intent(Settings.ACTION_CREDENTIAL_PROVIDER).apply {
                                data = Uri.parse("package:${activity.packageName}")
                            }
                        )
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        add(
                            Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE).apply {
                                data = Uri.parse("package:${activity.packageName}")
                            }
                        )
                    }
                    add(Intent(Settings.ACTION_SETTINGS))
                }
                var opened = false
                for (candidate in candidates) {
                    if (runCatching { activity.startActivity(candidate) }.isSuccess) {
                        opened = true
                        break
                    }
                }
                if (opened) {
                    invoke.resolve()
                } else {
                    invoke.reject("io", "io")
                }
            } catch (e: Exception) {
                invoke.reject("io", "io")
            }
        }
    }
}
