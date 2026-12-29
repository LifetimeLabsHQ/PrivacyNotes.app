package app.privacynotes.phoneautofill

import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.DataInputStream
import java.io.File
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.StandardCopyOption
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
        // Each activity has its own worker. A wipe must wait for the whole
        // transaction on every instance (FillCryptoTest.clearWaitsForAnotherStoresCounterWrite).
        internal val STORE_LOCK = Any()
        private var copyGeneration = Any()

        private const val RECORD_LIMIT = 64 * 1024
        private const val COPY_LIMIT = FillCrypto.MAX_PLAINTEXT_BYTES + 5 + 12 + 16
        private const val RP_LIMIT = 256 * 1024
        private const val OUTBOX_LIMIT = 512 * 1024

        internal fun validInboxPublic(value: String?): Boolean =
            value == null || runCatching { PnBase64.decode(value).size == 32 }.getOrDefault(false)

        internal fun storeWorker(queue: java.util.concurrent.Executor) = java.util.concurrent.Executor { job ->
            queue.execute { synchronized(STORE_LOCK) { job.run() } }
        }

        private val outboxSessions = mutableSetOf<Any>()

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

    // Both edit activities share this process. Track the entire unlock-to-save
    // interval across store instances, even after clear removes every wrap.
    fun beginOutboxSession(): java.io.Closeable {
        val session = Any()
        synchronized(outboxSessions) { outboxSessions.add(session) }
        return java.io.Closeable { synchronized(outboxSessions) { outboxSessions.remove(session) } }
    }

    fun outboxWritersIdle(): Boolean = synchronized(outboxSessions) { outboxSessions.isEmpty() }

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

    // A picker can outlive a same-account replacement, even within one millisecond.
    private var openedGeneration: Any? = null

    fun writeAtomic(file: File, bytes: ByteArray): Unit = synchronized(STORE_LOCK) {
        ensureDirs()
        val parent = file.parentFile ?: fillDir
        val tmp = File(parent, ".tmp-${UUID.randomUUID()}")
        try {
            tmp.writeBytes(bytes)
            // A second copy can share the timestamp. Retire the disk index before
            // publishing so even a restart between writes cannot reuse old tags.
            if (file == copyFile) check(passkeyRpIdsFile.delete() || !passkeyRpIdsFile.exists())
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } else {
                check(!file.isDirectory && tmp.renameTo(file)) { "atomic rename failed for ${file.name}" }
            }
            if (file == copyFile) {
                copyGeneration = Any()
                AutofillRequestVault.clearPasskeyIndex()
            }
        } finally {
            tmp.delete()
        }
    }

    // Read exactly the measured length from the same open file, even if a writer replaces it.
    private fun File.readBounded(limit: Int): ByteArray {
        require(isFile)
        return inputStream().use { stream ->
            val size = stream.channel.size()
            require(size in 0L..limit.toLong())
            ByteArray(size.toInt()).also { DataInputStream(stream).readFully(it) }
        }
    }

    private fun File.record(limit: Int = RECORD_LIMIT) = String(readBounded(limit), StandardCharsets.UTF_8)

    internal fun readAppWrapJson() = runCatching { appWrapFile.record() }.getOrNull()

    fun readMeta(): FillMeta? = runCatching {
        if (!metaFile.isFile) return null
        FillMeta.fromJson(JSONObject(metaFile.record()))
    }.getOrNull()

    internal fun ownedMeta(account: String): FillMeta? =
        if (appWrapFile.isFile && FillCrypto.isValidAccount(account)) readMeta()?.takeIf { it.account == account } else null

    fun writeMeta(meta: FillMeta) {
        synchronized(STORE_LOCK) {
            writeAtomic(metaFile, meta.toJson().toString().toByteArray(StandardCharsets.UTF_8))
        }
    }

    /** Gives a meta written before Credential Exchange its entry id, read and
     *  written under the store lock so a newer meta is never overwritten. Leaves
     *  a wiped or paused store alone. Returns the meta as it now stands. */
    fun backfillCxpEntryId(): FillMeta? {
        synchronized(STORE_LOCK) {
            val meta = readMeta() ?: return null
            if (CredentialExportRegistry.isEntryId(meta.cxpEntryId) || meta.wipedByLockout || meta.suspendedByPhraseChange) return meta
            return meta.copy(cxpEntryId = FillMeta.newCxpEntryId()).also { writeMeta(it) }
        }
    }

    fun readSecretWrap(): SecretWrapEnvelope? = runCatching {
        if (!secretWrapFile.isFile) return null
        SecretWrapEnvelope.fromJson(JSONObject(secretWrapFile.record()))
    }.getOrNull()

    internal fun rebindBiometric(
        meta: FillMeta, fillKey: ByteArray, enabled: Boolean, canAuthenticate: () -> Boolean,
    ): Boolean = synchronized(STORE_LOCK) {
        if (enabled && !canAuthenticate()) return false
        keystore.deleteAllBioKeys()
        bioWrapFile.delete()
        if (enabled) {
            val wrap = keystore.createBioWrap(fillKey)
            writeAtomic(bioWrapFile, wrap.toJson().toString().toByteArray(StandardCharsets.UTF_8))
        }
        writeMeta(meta.copy(biometricEnabled = enabled))
        true
    }

    fun readBioWrap(): BioWrapEnvelope? = runCatching {
        if (!bioWrapFile.isFile) return null
        BioWrapEnvelope.fromJson(JSONObject(bioWrapFile.record()))
    }.getOrNull()

    /**
     * Initializes the Keystore biometric decrypt cipher, cleaning up `bio.wrap`
     * if the underlying Keystore key was missing or invalidated by a new
     * biometric enrollment so Settings accurately prompts PIN re-bind.
     */
    fun openBioDecryptCipher(): Pair<BioWrapEnvelope, Cipher>? = synchronized(STORE_LOCK) {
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

    fun removePendingCopy(): Unit = synchronized(STORE_LOCK) {
        runCatching { pendingFile.delete() }
    }

    fun readFailCount(account: String): Int? {
        if (!counterFile.isFile) return null
        return keystore.openFailCount(counterFile.readBounded(RECORD_LIMIT), account)
    }

    fun writeFailCount(count: Int, account: String): Unit = synchronized(STORE_LOCK) {
        val sealed = keystore.sealFailCount(count, account)
        writeAtomic(counterFile, sealed)
    }

    fun unlockWithSecret(secret: String, account: String): ByteArray = synchronized(STORE_LOCK) {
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

    fun wipeForLockout(): Unit = synchronized(STORE_LOCK) {
        copyGeneration = Any()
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

    fun suspendForPhraseChange(account: String): Unit = synchronized(STORE_LOCK) {
        val prev = ownedMeta(account) ?: return
        copyGeneration = Any()
        listOf(copyFile, pendingFile, secretWrapFile, bioWrapFile, counterFile, passkeyRpIdsFile).forEach {
            runCatching { it.delete() }
        }
        keystore.deleteAllBioKeys()
        keystore.deleteCounterKey()
        AutofillRequestVault.clearAll()
        notifyCleared()
        writeMeta(
            prev.copy(
                account = account,
                biometricEnabled = false,
                itemCount = 0,
                suspendedByPhraseChange = true,
            )
        )
    }

    fun clear(keepOutbox: Boolean): Unit = synchronized(STORE_LOCK) {
        copyGeneration = Any()
        listOf(copyFile, pendingFile, appWrapFile, secretWrapFile, bioWrapFile, counterFile, passkeyRpIdsFile).forEach {
            runCatching { it.delete() }
        }
        runCatching { metaFile.delete() }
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
        if (!passkeyRpIdsFile.isFile) return false
        return runCatching {
            val obj = JSONObject(passkeyRpIdsFile.record(RP_LIMIT))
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
    fun writePasskeyRpIdTags(account: String, copyUpdatedAt: Long, items: List<FillLoginEntry>): Unit = synchronized(STORE_LOCK) {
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

    fun addPasskeyRpIdTag(account: String, rpId: String): Unit = synchronized(STORE_LOCK) {
        if (openedGeneration !== copyGeneration) return
        AutofillRequestVault.addKnownPasskeyRpId(account, rpId)
        runCatching {
            val clean = rpId.trim().lowercase(java.util.Locale.US)
            if (clean.isEmpty() || !passkeyRpIdsFile.isFile) return
            val obj = JSONObject(passkeyRpIdsFile.record(RP_LIMIT))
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
    fun hasPasskeyForAnyRpId(account: String, copyUpdatedAt: Long, requestedRpIds: Set<String>): Boolean? = synchronized(STORE_LOCK) {
        if (requestedRpIds.isEmpty() || !passkeyRpIdsFile.isFile) return null
        return runCatching {
            val obj = JSONObject(passkeyRpIdsFile.record(RP_LIMIT))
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

    fun loadUnlockedLogins(fillKey: ByteArray, account: String): List<FillLoginEntry> =
        loadUnlockedPayload(fillKey, account).items

    fun loadUnlockedPayload(fillKey: ByteArray, account: String): FillCopyPayload = synchronized(STORE_LOCK) {
        openedGeneration = null
        if (!copyFile.isFile) return FillCopyPayload(account = account, updatedAt = 0, items = emptyList())
        val main = FillCrypto.openFillCopy(copyFile.readBounded(COPY_LIMIT), fillKey, account, pending = false)
        openedGeneration = copyGeneration
        val merged = main.items.toMutableList()
        if (pendingFile.isFile) {
            val pending = runCatching {
                FillCrypto.openFillCopy(pendingFile.readBounded(COPY_LIMIT), fillKey, account, pending = true)
            }.getOrNull()
            if (pending != null && pending.updatedAt >= main.updatedAt) {
                for (item in pending.items) {
                    val idx = merged.indexOfFirst { it.item == item.item }
                    if (item.spaceId != "personal" && main.spaces.none { it.id == item.spaceId }) continue
                    // A move keeps the original item ID until the app applies the signed row.
                    if (item.touchesShared && idx < 0) {
                        if (!item.shared || !item.item.startsWith("pending:") ||
                            !FillCrypto.isValidUuid(item.item.substringAfter(':'))) continue
                    }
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
        return main.copy(items = merged)
    }

    // Autofill activities can hold different store instances in the same process.
    fun nextEditSequence(now: Long = System.currentTimeMillis()): Long = synchronized(STORE_LOCK) {
        val file = File(fillDir, "edit-sequence")
        val last = if (file.exists()) file.record().toLong() else 0L
        require(last in 0L until 9_007_199_254_740_991L)
        val next = maxOf(now, last + 1)
        writeAtomic(file, next.toString().toByteArray(StandardCharsets.UTF_8))
        next
    }

    fun writeOutboxItem(id: String, kind: String, wirePayload: String): Unit = synchronized(STORE_LOCK) {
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
        if (len <= 0L || len > OUTBOX_LIMIT) return false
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
        if (!outboxDir.exists()) return emptyList()
        val canonicalDir = outboxDir.canonicalPath
        val files = checkNotNull(outboxDir.listFiles())
        val now = System.currentTimeMillis()
        val out = mutableListOf<OutboxSummary>()
        // Legacy saves carry no sequence. Sort before applying the batch limit.
        for (f in files.sortedWith(compareBy<File> { it.lastModified() }.thenBy { it.name })) {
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
            val bytes = runCatching { f.readBounded(OUTBOX_LIMIT) }.getOrNull() ?: continue
            val parsed = parseOutboxBytes(stem, bytes) ?: continue
            out.add(OutboxSummary(id = parsed.id, kind = parsed.kind, bytes = bytes.size.toLong()))
            if (out.size >= maxFiles) break
        }
        return out
    }

    fun readOutbox(id: String): OutboxEntry? {
        val lower = id.lowercase()
        if (!FillCrypto.isValidUuid(lower) || !outboxDir.isDirectory) return null
        val canonicalDir = runCatching { outboxDir.canonicalPath }.getOrNull() ?: return null
        val file = File(outboxDir, "$lower.json")
        if (!isSafeRegularOutboxFile(file, canonicalDir)) return null
        val bytes = runCatching { file.readBounded(OUTBOX_LIMIT) }.getOrNull() ?: return null
        return parseOutboxBytes(lower, bytes)
    }

    fun removeOutbox(id: String, clearPending: Boolean): Boolean = synchronized(STORE_LOCK) {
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

    fun upsertPendingLogin(entry: FillLoginEntry, fillKey: ByteArray, account: String): Unit = synchronized(STORE_LOCK) {
        if (openedGeneration !== copyGeneration) return
        val meta = readMeta() ?: return
        if (meta.account != account || meta.wipedByLockout || meta.suspendedByPhraseChange || !copyFile.isFile) return
        val floor = meta.updatedAt
        // Keep only entries `loadUnlockedLogins` would still accept: re-sealing an
        // older pending.bin above the floor would bring back logins a newer copy
        // changed, removed or made PIN-protected.
        val existing = if (pendingFile.isFile) {
            runCatching {
                FillCrypto.openFillCopy(pendingFile.readBounded(COPY_LIMIT), fillKey, account, pending = true)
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
