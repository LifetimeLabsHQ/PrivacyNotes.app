package app.privacynotes.phoneautofill

import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.charset.StandardCharsets
import java.util.UUID
import javax.crypto.Cipher

/**
 * On-disk store in `filesDir/fill/` (wraps, fill-copy, pending.bin, outbox,
 * 10-try lockout counter). `onCleared` runs after a wipe, a clear and a
 * phrase-change pause; `onChanged` after the biometric wrap was dropped. [forApp]
 * points both at the Credential Exchange entry, so no stale transfer is offered.
 */
class FillStore(
    val fillDir: File,
    val keystore: FillKeystoreProtocol,
    private val onCleared: (() -> Unit)? = null,
    private val onChanged: ((FillStore) -> Unit)? = null,
) {
    companion object {
        /** One lock for `meta.json` across every store of the process: they share the file. */
        private val META_LOCK = Any()

        /** The store every production component opens: the app's `filesDir/fill/`
         *  with the hardware Keystore, wired to the Credential Exchange entry. */
        fun forApp(ctx: Context): FillStore {
            val app = ctx.applicationContext ?: ctx
            return FillStore(
                File(app.filesDir, "fill"),
                AndroidFillKeystore(),
                onCleared = { CredentialExportRegistry.clear(app) },
                onChanged = { store -> CredentialExportRegistry.sync(app, store) },
            )
        }
    }

    private fun notifyCleared() {
        runCatching { onCleared?.invoke() }
    }

    val outboxDir: File get() = File(fillDir, "outbox")
    val copyFile: File get() = File(fillDir, "fill-copy.bin")
    val pendingFile: File get() = File(fillDir, "pending.bin")
    val metaFile: File get() = File(fillDir, "meta.json")
    val appWrapFile: File get() = File(fillDir, "app.wrap")
    val secretWrapFile: File get() = File(fillDir, "secret.wrap")
    val bioWrapFile: File get() = File(fillDir, "bio.wrap")
    val counterFile: File get() = File(fillDir, "counter.wrap")
    val passkeyRpIdsFile: File get() = File(fillDir, "passkey-rpids.json")

    fun ensureDirs() {
        fillDir.mkdirs()
        outboxDir.mkdirs()
    }

    fun writeAtomic(file: File, bytes: ByteArray) {
        ensureDirs()
        val parent = file.parentFile ?: fillDir
        val tmp = File(parent, ".tmp-${UUID.randomUUID()}")
        tmp.writeBytes(bytes)
        if (!tmp.renameTo(file)) {
            file.delete()
            if (!tmp.renameTo(file)) {
                tmp.delete()
                throw IllegalStateException("atomic rename failed for ${file.name}")
            }
        }
    }

    fun readMeta(): FillMeta? = runCatching {
        if (!metaFile.isFile) return null
        FillMeta.fromJson(JSONObject(metaFile.readText(StandardCharsets.UTF_8)))
    }.getOrNull()

    fun writeMeta(meta: FillMeta) {
        synchronized(META_LOCK) {
            writeAtomic(metaFile, meta.toJson().toString().toByteArray(StandardCharsets.UTF_8))
        }
    }

    /** Gives a meta written before Credential Exchange its entry id, read and
     *  written under the meta lock so a newer meta is never overwritten. Leaves
     *  a wiped or paused store alone. Returns the meta as it now stands. */
    fun backfillCxpEntryId(): FillMeta? {
        synchronized(META_LOCK) {
            val meta = readMeta() ?: return null
            if (CredentialExportRegistry.isEntryId(meta.cxpEntryId) || meta.wipedByLockout || meta.suspendedByPhraseChange) return meta
            return meta.copy(cxpEntryId = FillMeta.newCxpEntryId()).also { writeMeta(it) }
        }
    }

    fun readSecretWrap(): SecretWrapEnvelope? = runCatching {
        if (!secretWrapFile.isFile) return null
        SecretWrapEnvelope.fromJson(JSONObject(secretWrapFile.readText(StandardCharsets.UTF_8)))
    }.getOrNull()

    fun readBioWrap(): BioWrapEnvelope? = runCatching {
        if (!bioWrapFile.isFile) return null
        BioWrapEnvelope.fromJson(JSONObject(bioWrapFile.readText(StandardCharsets.UTF_8)))
    }.getOrNull()

    /**
     * Initializes the Keystore biometric decrypt cipher, cleaning up `bio.wrap`
     * if the underlying Keystore key was missing or invalidated by a new
     * biometric enrollment so Settings accurately prompts PIN re-bind.
     */
    fun openBioDecryptCipher(): Pair<BioWrapEnvelope, Cipher>? {
        val wrap = readBioWrap() ?: return null
        val cipher = keystore.initBioDecryptCipher(wrap.alias)
        if (cipher != null) return wrap to cipher
        runCatching { bioWrapFile.delete() }
        readMeta()?.let { meta ->
            if (meta.biometricEnabled) {
                runCatching { writeMeta(meta.copy(biometricEnabled = false)) }
            }
        }
        runCatching { onChanged?.invoke(this) }
        return null
    }

    fun removePendingCopy() {
        runCatching { pendingFile.delete() }
    }

    fun readFailCount(account: String): Int? {
        if (!counterFile.isFile) return null
        return keystore.openFailCount(counterFile.readBytes(), account)
    }

    fun writeFailCount(count: Int, account: String) {
        val sealed = keystore.sealFailCount(count, account)
        writeAtomic(counterFile, sealed)
    }

    fun unlockWithSecret(secret: String, account: String): ByteArray {
        val wrap = readSecretWrap()
            ?: throw IllegalStateException("secret wrap missing")
        require(wrap.account == account) { "account mismatch" }

        val current = readFailCount(account) ?: FillCrypto.MAX_LOCKOUT_FAILS
        if (current >= FillCrypto.MAX_LOCKOUT_FAILS) {
            wipeForLockout()
            throw LockedOutException()
        }

        val next = current + 1
        writeFailCount(next, account)

        val hkdfSalt = PnBase64.decode(wrap.hkdfSalt)
        val dSec = try {
            keystore.deriveDeviceSecret(hkdfSalt, FillCrypto.DEVICE_SECRET_CONTEXT)
        } catch (e: Exception) {
            if (next >= FillCrypto.MAX_LOCKOUT_FAILS) {
                wipeForLockout()
                throw LockedOutException()
            }
            throw WrongSecretException(FillCrypto.MAX_LOCKOUT_FAILS - next)
        }

        return try {
            val fillKey = FillCrypto.openSecretWrap(wrap, secret, dSec)
            writeFailCount(0, account)
            fillKey
        } catch (e: Exception) {
            if (next >= FillCrypto.MAX_LOCKOUT_FAILS) {
                wipeForLockout()
                throw LockedOutException()
            }
            throw WrongSecretException(FillCrypto.MAX_LOCKOUT_FAILS - next)
        } finally {
            FillCrypto.zeroize(dSec)
        }
    }

    fun wipeForLockout() {
        listOf(copyFile, pendingFile, secretWrapFile, appWrapFile, bioWrapFile, counterFile, passkeyRpIdsFile).forEach {
            runCatching { it.delete() }
        }
        keystore.deleteAllBioKeys()
        keystore.deleteDeviceHmacKey()
        keystore.deleteCounterKey()
        AutofillRequestVault.clearAll()
        writeMeta(FillMeta(v = 1, wipedByLockout = true))
        notifyCleared()
    }

    fun suspendForPhraseChange(account: String) {
        listOf(copyFile, pendingFile, secretWrapFile, bioWrapFile, counterFile, passkeyRpIdsFile).forEach {
            runCatching { it.delete() }
        }
        keystore.deleteAllBioKeys()
        keystore.deleteCounterKey()
        AutofillRequestVault.clearAll()
        notifyCleared()
        // Nothing set up for this account (never turned on, or already cleared):
        // leave no meta.json, or Settings would show a pause that never ends.
        val stored = readMeta()
        if (!appWrapFile.isFile || stored?.account?.let { it != account } == true) return
        val prev = stored ?: FillMeta(v = 1, account = account)
        writeMeta(
            prev.copy(
                account = account,
                biometricEnabled = false,
                itemCount = 0,
                suspendedByPhraseChange = true,
            )
        )
    }

    fun clear(keepOutbox: Boolean) {
        listOf(copyFile, pendingFile, appWrapFile, secretWrapFile, bioWrapFile, counterFile, passkeyRpIdsFile).forEach {
            runCatching { it.delete() }
        }
        // Under the lock every meta.json write holds, so a backfill running on
        // the registry worker cannot write it back after sign-out.
        synchronized(META_LOCK) { runCatching { metaFile.delete() } }
        keystore.deleteAllBioKeys()
        keystore.deleteDeviceHmacKey()
        keystore.deleteCounterKey()
        AutofillRequestVault.clearAll()
        if (!keepOutbox && outboxDir.isDirectory) {
            outboxDir.listFiles()?.forEach { runCatching { it.delete() } }
        }
        notifyCleared()
    }

    private fun blindRpIdTag(account: String, rpId: String): String {
        val clean = rpId.trim().lowercase(java.util.Locale.US)
        val label = "privacynotes-phone-fill-passkey-rpid-v1\u0000".toByteArray(StandardCharsets.UTF_8)
        val payload = "$account|${clean.length}|$clean".toByteArray(StandardCharsets.UTF_8)
        val tag = keystore.deriveDeviceSecret(label, payload)
        return PnBase64.encode(tag)
    }

    fun hasPasskeyRpIdTagsFor(account: String, copyUpdatedAt: Long): Boolean {
        if (!passkeyRpIdsFile.isFile || passkeyRpIdsFile.length() > 256L * 1024L) return false
        return runCatching {
            val obj = JSONObject(passkeyRpIdsFile.readText(StandardCharsets.UTF_8))
            obj.optInt("v", -1) == 1 &&
                obj.optString("account", "") == account &&
                obj.optLong("updatedAt", -1L) == copyUpdatedAt
        }.getOrDefault(false)
    }

    /**
     * Persists hardware-keyed (Keystore HMAC-SHA256) blind tags of the passkey
     * RP IDs in the current copy generation so CredentialProviderService can
     * skip prompting on sites with zero passkeys even across process kills and
     * reboots, without ever writing plaintext domain names to disk.
     */
    fun writePasskeyRpIdTags(account: String, copyUpdatedAt: Long, items: List<FillLoginEntry>) {
        runCatching {
            val tags = LinkedHashSet<String>()
            for (entry in items) {
                // The tags serve browser tabs only, which never get an app's own passkeys.
                if (CredManVerifier.isAppBoundLogin(entry)) continue
                for (pk in entry.passkeys) {
                    val rp = pk.rpId.trim().lowercase(java.util.Locale.US)
                    if (rp.isNotEmpty()) tags.add(blindRpIdTag(account, rp))
                }
            }
            val arr = JSONArray()
            for (t in tags.sorted()) arr.put(t)
            val obj = JSONObject().apply {
                put("v", 1)
                put("account", account)
                put("updatedAt", copyUpdatedAt)
                put("tags", arr)
            }
            writeAtomic(passkeyRpIdsFile, obj.toString().toByteArray(StandardCharsets.UTF_8))
        }
    }

    fun addPasskeyRpIdTag(account: String, rpId: String) {
        runCatching {
            val clean = rpId.trim().lowercase(java.util.Locale.US)
            if (clean.isEmpty() || !passkeyRpIdsFile.isFile) return
            if (passkeyRpIdsFile.length() > 256L * 1024L) return
            val obj = JSONObject(passkeyRpIdsFile.readText(StandardCharsets.UTF_8))
            if (obj.optInt("v", -1) != 1 || obj.optString("account", "") != account) return
            val existing = obj.optJSONArray("tags") ?: JSONArray()
            val newTag = blindRpIdTag(account, clean)
            val sorted = sortedSetOf<String>()
            for (i in 0 until existing.length()) {
                val t = existing.optString(i, "")
                if (t.isNotEmpty()) sorted.add(t)
            }
            if (!sorted.add(newTag)) return
            val nextArr = JSONArray()
            for (t in sorted) nextArr.put(t)
            obj.put("tags", nextArr)
            writeAtomic(passkeyRpIdsFile, obj.toString().toByteArray(StandardCharsets.UTF_8))
        }
    }

    /**
     * Returns `true` if any requested RP ID matches a hardware-keyed blind tag
     * on disk for `(account, copyUpdatedAt)`, `false` if none match, or `null`
     * if no fresh tag index exists yet.
     */
    fun hasPasskeyForAnyRpId(account: String, copyUpdatedAt: Long, requestedRpIds: Set<String>): Boolean? {
        if (requestedRpIds.isEmpty() || !passkeyRpIdsFile.isFile) return null
        if (passkeyRpIdsFile.length() > 256L * 1024L) return null
        return runCatching {
            val obj = JSONObject(passkeyRpIdsFile.readText(StandardCharsets.UTF_8))
            if (obj.optInt("v", -1) != 1) return null
            if (obj.optString("account", "") != account) return null
            if (obj.optLong("updatedAt", -1L) != copyUpdatedAt) return null
            val arr = obj.optJSONArray("tags") ?: return null
            val tags = HashSet<String>(arr.length())
            for (i in 0 until arr.length()) {
                val t = arr.optString(i, "")
                if (t.isNotEmpty()) tags.add(t)
            }
            requestedRpIds.any { rp -> tags.contains(blindRpIdTag(account, rp)) }
        }.getOrNull()
    }

    fun loadUnlockedLogins(fillKey: ByteArray, account: String): List<FillLoginEntry> {
        if (!copyFile.isFile) return emptyList()
        val main = FillCrypto.openFillCopy(copyFile.readBytes(), fillKey, account, pending = false)
        val merged = main.items.toMutableList()
        if (pendingFile.isFile) {
            val pending = runCatching {
                FillCrypto.openFillCopy(pendingFile.readBytes(), fillKey, account, pending = true)
            }.getOrNull()
            if (pending != null && pending.updatedAt >= main.updatedAt) {
                for (item in pending.items) {
                    val idx = merged.indexOfFirst { it.item == item.item }
                    if (idx >= 0) merged[idx] = item else merged.add(item)
                }
            }
        }
        // Bind both the RAM cache and the blind tag file to the authenticated
        // `main.updatedAt` from the decrypted copy so a concurrent copyWrite
        // cannot stamp stale tags onto a newer copy generation; skip rewriting
        // disk tags when this exact generation is already persisted.
        AutofillRequestVault.recordPasskeyRpIds(account, main.updatedAt, merged)
        if (!hasPasskeyRpIdTagsFor(account, main.updatedAt)) {
            writePasskeyRpIdTags(account, main.updatedAt, merged)
        }
        return merged
    }

    fun writeOutboxItem(id: String, kind: String, wirePayload: String) {
        val lowerId = id.lowercase()
        require(FillCrypto.isValidUuid(lowerId)) { "invalid outbox uuid" }
        val json = JSONObject().apply {
            put("v", 1)
            put("id", lowerId)
            put("kind", kind)
            put("payload", wirePayload)
        }
        writeAtomic(File(outboxDir, "$lowerId.json"), json.toString().toByteArray(StandardCharsets.UTF_8))
    }

    data class OutboxSummary(val id: String, val kind: String, val bytes: Long)
    data class OutboxEntry(val id: String, val kind: String, val payload: String)

    private fun isSafeRegularOutboxFile(file: File, canonicalDir: String): Boolean {
        if (!file.isFile) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val isLink = runCatching { java.nio.file.Files.isSymbolicLink(file.toPath()) }.getOrDefault(true)
            if (isLink) return false
        }
        val len = file.length()
        if (len <= 0L || len > 512L * 1024L) return false
        // Reject symlinks or path escapes by requiring exact canonical placement inside outboxDir.
        val canonicalPath = runCatching { file.canonicalPath }.getOrNull() ?: return false
        return canonicalPath == "$canonicalDir${File.separator}${file.name}"
    }

    private fun parseOutboxBytes(expectedId: String, bytes: ByteArray): OutboxEntry? {
        return runCatching {
            val obj = JSONObject(String(bytes, StandardCharsets.UTF_8))
            if (obj.optInt("v", -1) != 1) return null
            val id = obj.optString("id", "").lowercase()
            if (id != expectedId.lowercase()) return null
            val kind = obj.optString("kind", "")
            if (kind != "login" && kind != "loginedit") return null
            val payload = obj.optString("payload", "")
            if (payload.isEmpty()) return null
            OutboxEntry(id = id, kind = kind, payload = payload)
        }.getOrNull()
    }

    fun listOutbox(maxFiles: Int = 500): List<OutboxSummary> {
        if (!outboxDir.isDirectory) return emptyList()
        val canonicalDir = runCatching { outboxDir.canonicalPath }.getOrNull() ?: return emptyList()
        val files = outboxDir.listFiles() ?: return emptyList()
        val now = System.currentTimeMillis()
        val out = mutableListOf<OutboxSummary>()
        for (f in files) {
            val name = f.name
            if (name.startsWith(".tmp-")) {
                if (f.isFile && now - f.lastModified() > 3600_000L) {
                    runCatching { f.delete() }
                }
                continue
            }
            if (!name.endsWith(".json")) continue
            val stem = name.removeSuffix(".json").lowercase()
            if (!FillCrypto.isValidUuid(stem)) continue
            if (!isSafeRegularOutboxFile(f, canonicalDir)) continue
            val bytes = runCatching { f.readBytes() }.getOrNull() ?: continue
            if (bytes.size > 512 * 1024) continue
            val parsed = parseOutboxBytes(stem, bytes) ?: continue
            out.add(OutboxSummary(id = parsed.id, kind = parsed.kind, bytes = bytes.size.toLong()))
            if (out.size >= maxFiles) break
        }
        return out.sortedBy { it.id }
    }

    fun readOutbox(id: String): OutboxEntry? {
        val lower = id.lowercase()
        if (!FillCrypto.isValidUuid(lower) || !outboxDir.isDirectory) return null
        val canonicalDir = runCatching { outboxDir.canonicalPath }.getOrNull() ?: return null
        val file = File(outboxDir, "$lower.json")
        if (!isSafeRegularOutboxFile(file, canonicalDir)) return null
        val bytes = runCatching { file.readBytes() }.getOrNull() ?: return null
        if (bytes.size > 512 * 1024) return null
        return parseOutboxBytes(lower, bytes)
    }

    fun removeOutbox(id: String, clearPending: Boolean): Boolean {
        val lower = id.lowercase()
        if (!FillCrypto.isValidUuid(lower)) return false
        val file = File(outboxDir, "$lower.json")
        if (file.exists()) {
            runCatching { file.delete() }
        }
        if (clearPending) {
            removePendingCopy()
        }
        return true
    }

    fun upsertPendingLogin(entry: FillLoginEntry, fillKey: ByteArray, account: String) {
        val floor = readMeta()?.updatedAt ?: 0L
        // Keep only entries `loadUnlockedLogins` would still accept: re-sealing an
        // older pending.bin above the floor would bring back logins a newer copy
        // changed, removed or made PIN-protected.
        val existing = if (pendingFile.isFile) {
            runCatching {
                FillCrypto.openFillCopy(pendingFile.readBytes(), fillKey, account, pending = true)
                    .takeIf { it.updatedAt >= floor }?.items ?: emptyList()
            }.getOrDefault(emptyList())
        } else {
            emptyList()
        }.filter { it.item != entry.item }.toMutableList()
        existing.add(entry)
        val payload = FillCopyPayload(
            v = 1,
            account = account,
            updatedAt = maxOf(System.currentTimeMillis(), floor),
            items = existing,
        )
        val sealed = FillCrypto.sealFillCopy(payload, fillKey, pending = true)
        writeAtomic(pendingFile, sealed)
    }
}
