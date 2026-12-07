package app.privacynotes.phoneautofill

import android.view.autofill.AutofillId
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
)

data class SavePendingRequest(
    val callingPackage: String,
    val callingCertSha256: String?,
    val isVerifiedBrowser: Boolean,
    val webOrigin: String?,
    val webHost: String?,
    val username: String,
    val password: String,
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
 * Spec: docs/internal/plans/mobile-password-manager.md (section 4.3)
 */
object AutofillRequestVault {
    const val EXTRA_REQUEST_TOKEN = "pn_af_req_token"
    const val EXTRA_CM_TOKEN = "pn_cm_token"

    private const val AUTOFILL_TTL_MS = 60 * 60 * 1000L
    private const val SAVE_TTL_MS = 5 * 60 * 1000L
    private const val CREDMAN_TTL_MS = 60 * 1000L
    private const val MAX_ENTRIES = 64

    private data class Box<T>(val value: T, val expiresAt: Long)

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
    fun knownPasskeyRpIds(account: String, copyUpdatedAt: Long): Set<String>? {
        if (passkeyIndexAccount != account || passkeyIndexUpdatedAt != copyUpdatedAt) return null
        return passkeyIndexRpIds
    }
    private val reaper = Executors.newSingleThreadScheduledExecutor { runnable ->
        Thread(runnable, "pn-af-vault-reaper").apply { isDaemon = true }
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
            if (it.next().value.expiresAt <= now) it.remove()
        }
        while (map.size >= MAX_ENTRIES) {
            val oldest = map.entries.minByOrNull { it.value.expiresAt }?.key ?: break
            map.remove(oldest)
        }
    }

    private fun scheduleCredManPrune() {
        runCatching {
            reaper.schedule(
                { prune(credManMap, System.currentTimeMillis()) },
                CREDMAN_TTL_MS + 2_000L,
                TimeUnit.MILLISECONDS,
            )
        }
    }

    fun storeFill(req: AutofillPendingRequest): String {
        val now = System.currentTimeMillis()
        prune(fillMap, now)
        val token = nextToken()
        fillMap[token] = Box(req, now + AUTOFILL_TTL_MS)
        return token
    }

    fun peekFill(token: String?): AutofillPendingRequest? {
        if (token.isNullOrBlank()) return null
        val now = System.currentTimeMillis()
        val box = fillMap[token] ?: return null
        if (box.expiresAt <= now) {
            fillMap.remove(token, box)
            return null
        }
        return box.value
    }

    fun removeFill(token: String?) {
        if (!token.isNullOrBlank()) fillMap.remove(token)
    }

    fun takeFill(token: String?): AutofillPendingRequest? {
        if (token.isNullOrBlank()) return null
        val box = fillMap.remove(token) ?: return null
        return if (box.expiresAt > System.currentTimeMillis()) box.value else null
    }

    fun storeSave(req: SavePendingRequest): String {
        val now = System.currentTimeMillis()
        prune(saveMap, now)
        val token = nextToken()
        saveMap[token] = Box(req, now + SAVE_TTL_MS)
        runCatching {
            reaper.schedule(
                { prune(saveMap, System.currentTimeMillis()) },
                SAVE_TTL_MS + 2_000L,
                TimeUnit.MILLISECONDS,
            )
        }
        return token
    }

    fun peekSave(token: String?): SavePendingRequest? {
        if (token.isNullOrBlank()) return null
        val now = System.currentTimeMillis()
        val box = saveMap[token] ?: return null
        if (box.expiresAt <= now) {
            saveMap.remove(token, box)
            return null
        }
        return box.value
    }

    fun removeSave(token: String?) {
        if (!token.isNullOrBlank()) saveMap.remove(token)
    }

    fun takeSave(token: String?): SavePendingRequest? {
        if (token.isNullOrBlank()) return null
        val box = saveMap.remove(token) ?: return null
        return if (box.expiresAt > System.currentTimeMillis()) box.value else null
    }

    fun storeCredManSelection(sel: CredManSelectionEntry): String {
        val now = System.currentTimeMillis()
        prune(credManMap, now)
        val token = nextToken()
        credManMap[token] = Box(sel, now + CREDMAN_TTL_MS)
        scheduleCredManPrune()
        return token
    }

    /**
     * Atomically consumes `token`, purges all other entries from the same
     * `batchId`, and prunes any expired entries so no unselected decrypted
     * credential stays in RAM after the user makes a selection.
     */
    fun takeCredManSelection(token: String?): CredManSelectionEntry? {
        val now = System.currentTimeMillis()
        if (token.isNullOrBlank()) {
            prune(credManMap, now)
            return null
        }
        val box = credManMap.remove(token)
        if (box != null) {
            val batchId = box.value.batchId
            val it = credManMap.entries.iterator()
            while (it.hasNext()) {
                val e = it.next()
                if (e.value.value.batchId == batchId || e.value.expiresAt <= now) {
                    it.remove()
                }
            }
            return if (box.expiresAt > now) box.value else null
        }
        prune(credManMap, now)
        return null
    }

    fun clearAll() {
        fillMap.clear()
        saveMap.clear()
        credManMap.clear()
        passkeyIndexAccount = null
        passkeyIndexUpdatedAt = -1L
        passkeyIndexRpIds = null
    }
}
