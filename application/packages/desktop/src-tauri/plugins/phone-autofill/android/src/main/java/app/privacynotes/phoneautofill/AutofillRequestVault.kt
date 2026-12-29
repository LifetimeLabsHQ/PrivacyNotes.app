package app.privacynotes.phoneautofill

import android.content.Context
import android.content.Intent
import android.view.autofill.AutofillId
import androidx.annotation.RequiresApi
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

data class AutofillPendingRequest(
    val callingPackage: String,
    val callingCertSha256: String?,
    val isVerifiedBrowser: Boolean,
    val webOrigin: String?,
    val webHost: String?,
    val usernameIds: List<AutofillId>,
    val passwordIds: List<AutofillId>,
    val otpIds: List<AutofillId>,
    val ignoredAutofillIds: List<AutofillId> = emptyList(),
    val inlineSpecs: List<Any> = emptyList(),
    val initialUsername: String = "",
    val checkoutFields: List<ParsedField> = emptyList(),
)

data class SavePendingRequest(
    val callingPackage: String,
    val callingCertSha256: String?,
    val isVerifiedBrowser: Boolean,
    val webOrigin: String?,
    val webHost: String?,
    val username: String,
    val password: String,
    val name: String? = null,
)

/**
 * Minimal per-entry payload held in RAM between Credential Manager step 1
 * (`BeginGetCredentialResponse`) and step 2 (`ProviderGetCredentialRequest`).
 * Holds only the fields required for the selected entry type so unselected
 * passkeys or passwords never linger alongside each other.
 */
sealed class CredManSelectionPayload {
    data class Passkey(
        val passkey: FillSitePasskey,
    ) : CredManSelectionPayload()

    data class Password(
        val username: String,
        val password: String,
        val totp: String,
    ) : CredManSelectionPayload()
}

data class CredManSelectionEntry(
    val batchId: String,
    val payload: CredManSelectionPayload,
    val expectedCallerOrigin: String,
    val expectedPackage: String,
    val isNativeApk: Boolean,
)

/**
 * Process-local, opaque token store for Android `PendingIntent`s.
 *
 * Android requires `FLAG_MUTABLE` `PendingIntent`s for Autofill and Credential
 * Manager responses so the framework can fill in result extras. Storing
 * verified origin/package/field metadata in RAM under a 128-bit random token
 * ensures no target app can spoof or overwrite extras via `IntentSender.fillIn()`.
 *
 * - Autofill / Save entries are peeked in `onCreate` and removed on completion
 *   (or TTL expiry) so configuration changes or cancel-and-reopen stay intact.
 * - Credential Manager step-2 entries share a `batchId`; taking any entry purges
 *   the entire batch immediately, and a daemon timer purges abandoned batches
 *   shortly after TTL expiry so decrypted credentials never linger in RAM.
 */
internal object AutofillRequestVault : RequestVault() {
    const val EXTRA_REQUEST_TOKEN = "pn_af_req_token"
    const val EXTRA_CM_TOKEN = "pn_cm_token"
}

internal object PasswordPickerAction {
    private const val FORCE = "pn_cm_force_password_picker"
    private const val BATCH = "pn_cm_picker_batch"

    @RequiresApi(34)
    fun create(context: Context, batch: String) = Intent(context, PasskeyActivity::class.java).apply {
        putExtra(PnCredentialProviderService.EXTRA_MODE, PnCredentialProviderService.MODE_GET)
        write(batch, { k, v -> putExtra(k, v) }, { k, v -> putExtra(k, v) })
    }

    fun open(intent: Intent) = open({ intent.getBooleanExtra(it, false) }, intent::getStringExtra)

    fun write(batch: String, putFlag: (String, Boolean) -> Unit, putString: (String, String) -> Unit) {
        putFlag(FORCE, true)
        putString(BATCH, batch)
    }

    fun open(flag: (String) -> Boolean, string: (String) -> String?): Boolean {
        if (!flag(FORCE)) return false
        string(BATCH)?.let(AutofillRequestVault::purgeCredManBatch)
        return true
    }
}

internal open class RequestVault(
    private val nanoTime: () -> Long = System::nanoTime,
    private val schedule: (Long, () -> Unit) -> Unit = { ms, task ->
        reaper.schedule(task, ms, TimeUnit.MILLISECONDS)
    },
) {
    private companion object {
        private const val AUTOFILL_TTL_MS = 60 * 60 * 1000L
        private const val SAVE_TTL_MS = 5 * 60 * 1000L
        private const val CREDMAN_TTL_MS = 60 * 1000L
        private const val MAX_ENTRIES = 64
        private val reaper = Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, "pn-af-vault-reaper").apply { isDaemon = true }
        }
    }

    private class Deadline(now: Long, ttlMs: Long) {
        private val end = now + TimeUnit.MILLISECONDS.toNanos(ttlMs)
        fun remaining(now: Long) = end - now
        fun expired(now: Long) = remaining(now) <= 0
    }

    private data class Box<T>(val value: T, val deadline: Deadline)

    private val rng = SecureRandom()
    private val fillMap = ConcurrentHashMap<String, Box<AutofillPendingRequest>>()
    private val saveMap = ConcurrentHashMap<String, Box<SavePendingRequest>>()
    private val credManMap = ConcurrentHashMap<String, Box<CredManSelectionEntry>>()

    // Process-RAM-only cache of passkey RP IDs present in the current fill-copy
    // generation (`account` + `copyUpdatedAt`). Never written to disk. Lets
    // PnCredentialProviderService skip popping up the modal passkey unlock sheet
    // on sites where the user only has passwords (e.g. accounts.nintendo.com).
    @Volatile
    private var passkeyIndexAccount: String? = null
    @Volatile
    private var passkeyIndexUpdatedAt: Long = -1L
    @Volatile
    private var passkeyIndexRpIds: Set<String>? = null

    fun recordPasskeyRpIds(account: String, copyUpdatedAt: Long, items: List<FillLoginEntry>) {
        val rpIds = HashSet<String>()
        for (entry in items) {
            // The index serves browser tabs only, which never get an app's own passkeys.
            if (CredManVerifier.isAppBoundLogin(entry)) continue
            for (pk in entry.passkeys) {
                val rp = pk.rpId.trim().lowercase(java.util.Locale.US)
                if (rp.isNotEmpty()) rpIds.add(rp)
            }
        }
        passkeyIndexAccount = account
        passkeyIndexUpdatedAt = copyUpdatedAt
        passkeyIndexRpIds = rpIds
    }

    fun addKnownPasskeyRpId(account: String, rpId: String) {
        if (passkeyIndexAccount != account) return
        val existing = passkeyIndexRpIds ?: return
        val clean = rpId.trim().lowercase(java.util.Locale.US)
        if (clean.isEmpty()) return
        passkeyIndexRpIds = existing + clean
    }

    /**
     * Returns the cached set of lowercased passkey RP IDs if populated for the
     * exact `(account, copyUpdatedAt)` generation, or `null` if not yet unlocked
     * (or if the copy changed since the last unlock).
     */
    fun knownPasskeyRpIds(account: String, copyUpdatedAt: Long): Set<String>? = synchronized(FillStore.STORE_LOCK) {
        if (passkeyIndexAccount != account || passkeyIndexUpdatedAt != copyUpdatedAt) return null
        return passkeyIndexRpIds
    }

    fun nextRequestCode(): Int = rng.nextInt(Int.MAX_VALUE - 1) + 1

    private fun nextToken(): String {
        val bytes = ByteArray(16)
        rng.nextBytes(bytes)
        val sb = StringBuilder(32)
        for (b in bytes) sb.append(String.format("%02x", b.toInt() and 0xFF))
        return sb.toString()
    }

    private fun <T> prune(map: ConcurrentHashMap<String, Box<T>>, now: Long) {
        val it = map.entries.iterator()
        while (it.hasNext()) {
            if (it.next().value.deadline.expired(now)) it.remove()
        }
    }

    private fun <T> store(map: ConcurrentHashMap<String, Box<T>>, value: T, ttlMs: Long): String {
        val now = nanoTime()
        prune(map, now)
        // Credential Manager may still display every offered choice until selection or expiry.
        while (map !== credManMap && map.size >= MAX_ENTRIES) {
            val oldest = map.entries.minByOrNull { it.value.deadline.remaining(now) }?.key ?: break
            map.remove(oldest)
        }
        val token = nextToken()
        map[token] = Box(value, Deadline(now, ttlMs))
        schedule(ttlMs) { prune(map, nanoTime()) }
        return token
    }

    private fun <T> peek(map: ConcurrentHashMap<String, Box<T>>, token: String?): T? {
        if (token.isNullOrBlank()) return null
        val now = nanoTime()
        val box = map[token] ?: return null
        if (box.deadline.expired(now)) {
            map.remove(token, box)
            return null
        }
        return box.value
    }

    private fun <T> remove(map: ConcurrentHashMap<String, Box<T>>, token: String?) {
        if (!token.isNullOrBlank()) map.remove(token)
    }

    private fun <T> take(map: ConcurrentHashMap<String, Box<T>>, token: String?): T? {
        if (token.isNullOrBlank()) return null
        val box = map.remove(token) ?: return null
        return if (!box.deadline.expired(nanoTime())) box.value else null
    }

    fun storeFill(req: AutofillPendingRequest) = store(fillMap, req, AUTOFILL_TTL_MS)
    fun peekFill(token: String?) = peek(fillMap, token)
    fun removeFill(token: String?) = remove(fillMap, token)
    fun takeFill(token: String?) = take(fillMap, token)

    fun storeSave(req: SavePendingRequest) = store(saveMap, req, SAVE_TTL_MS)
    fun peekSave(token: String?) = peek(saveMap, token)
    fun removeSave(token: String?) = remove(saveMap, token)
    fun takeSave(token: String?) = take(saveMap, token)

    fun storeCredManSelection(sel: CredManSelectionEntry) = store(credManMap, sel, CREDMAN_TTL_MS)

    fun purgeCredManBatch(batchId: String) {
        val it = credManMap.entries.iterator()
        while (it.hasNext()) {
            if (it.next().value.value.batchId == batchId) it.remove()
        }
    }

    /**
     * Atomically consumes `token`, purges all other entries from the same
     * `batchId`, and prunes any expired entries so no unselected decrypted
     * credential stays in RAM after the user makes a selection.
     */
    fun takeCredManSelection(token: String?): CredManSelectionEntry? {
        val now = nanoTime()
        if (token.isNullOrBlank()) {
            prune(credManMap, now)
            return null
        }
        val box = credManMap.remove(token)
        box?.let { purgeCredManBatch(it.value.batchId) }
        prune(credManMap, now)
        return box?.takeUnless { it.deadline.expired(now) }?.value
    }

    fun clearAll() {
        fillMap.clear()
        saveMap.clear()
        credManMap.clear()
        clearPasskeyIndex()
    }

    internal fun clearPasskeyIndex() {
        passkeyIndexAccount = null
        passkeyIndexUpdatedAt = -1L
        passkeyIndexRpIds = null
    }
}
