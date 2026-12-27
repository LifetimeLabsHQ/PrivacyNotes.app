package app.privacynotes.phoneautofill

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.security.GeneralSecurityException
import java.security.InvalidKeyException
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class FillCryptoTest {

    private fun loadKat(): JSONObject {
        var dir = File(System.getProperty("user.dir") ?: ".").absoluteFile
        repeat(10) {
            val candidate = File(dir, "tools/fixtures/phone-fill-kat.json")
            if (candidate.isFile) {
                return JSONObject(candidate.readText(StandardCharsets.UTF_8))
            }
            dir = dir.parentFile ?: return@repeat
        }
        throw IllegalStateException("could not locate tools/fixtures/phone-fill-kat.json from ${System.getProperty("user.dir")}")
    }

    @Test
    fun longestListedSuffixDefinesTheTenant() {
        val suffix = "blob.core.windows.net"
        assertEquals(null, SiteMatcher.registrableDomain(suffix))
        assertEquals("tenant.$suffix", SiteMatcher.registrableDomain("tenant.$suffix"))
        assertEquals("tenant.$suffix", SiteMatcher.registrableDomain("auth.tenant.$suffix"))
    }

    @Test
    fun fillCopyAndPendingCopyKat() {
        val kat = loadKat()
        val account = kat.getString("account")
        val fillKey = PnBase64.decode(kat.getString("fillKeyB64"))

        val fillCopy = kat.getJSONObject("fillCopy")
        val bin = PnBase64.decode(fillCopy.getString("binB64"))
        val opened = FillCrypto.openFillCopy(bin, fillKey, account, pending = false)
        assertEquals(1, opened.v)
        assertEquals(account, opened.account)
        assertEquals(2, opened.items.size)
        assertEquals("11111111-1111-4111-8111-111111111111", opened.items[0].item)
        assertEquals("GitHub", opened.items[0].name)
        assertEquals(1, opened.items[0].passkeys.size)

        // Wrong AAD must throw
        try {
            FillCrypto.openFillCopy(bin, fillKey, account, pending = true)
            fail("expected pending AAD mismatch")
        } catch (_: Exception) {
        }

        // Re-seal round-trip
        val resealed = FillCrypto.sealFillCopy(
            opened,
            fillKey,
            pending = false,
            fixedNonce = PnBase64.decode(fillCopy.getString("nonceB64")),
        )
        assertEquals(opened, FillCrypto.openFillCopy(resealed, fillKey, account, pending = false))

        // pending.bin
        val pendingCopy = kat.getJSONObject("pendingCopy")
        val pendingBin = PnBase64.decode(pendingCopy.getString("binB64"))
        val openedPending = FillCrypto.openFillCopy(pendingBin, fillKey, account, pending = true)
        assertEquals(1, openedPending.items.size)
        assertEquals("11111111-1111-4111-8111-111111111111", openedPending.items[0].item)
    }

    @Test
    fun appWrapKat() {
        val kat = loadKat()
        val localDataKey = PnBase64.decode(kat.getString("localDataKeyB64"))
        val expectedSubkey = PnBase64.decode(kat.getString("fillAppSubkeyB64"))
        val fillKey = PnBase64.decode(kat.getString("fillKeyB64"))
        val dApp = PnBase64.decode(kat.getString("deviceDAppB64"))

        val subkey = FillCrypto.deriveFillAppSubkey(localDataKey)
        assertArrayEquals(expectedSubkey, subkey)

        val appWrap = kat.getJSONObject("appWrap")
        val env = AppWrapEnvelope.fromJson(appWrap.getJSONObject("envelope"))
        val wrapKey = FillCrypto.deriveFillAppWrapKey(subkey, dApp, PnBase64.decode(env.hkdfSalt))
        assertArrayEquals(PnBase64.decode(appWrap.getString("expectedWrapKeyB64")), wrapKey)
        assertArrayEquals(fillKey, FillCrypto.openAppWrap(env, subkey, dApp))

        assertThrows(IllegalArgumentException::class.java) {
            FillCrypto.openAppWrap(env.copy(ct = PnBase64.encode(ByteArray(47))), subkey, dApp)
        }

        // Tampered keyEpoch must fail AAD verification
        try {
            FillCrypto.openAppWrap(env.copy(keyEpoch = env.keyEpoch + 1), subkey, dApp)
            fail("tampered keyEpoch must fail AAD verification")
        } catch (_: Exception) {
        }
    }

    @Test
    fun secretWrapsPinAndNfcPasscodeKat() {
        val kat = loadKat()
        val fillKey = PnBase64.decode(kat.getString("fillKeyB64"))
        val dSec = PnBase64.decode(kat.getString("deviceDSecB64"))
        val wraps = kat.getJSONObject("secretWraps")

        val pinCase = wraps.getJSONObject("pin")
        val pinEnv = SecretWrapEnvelope.fromJson(pinCase.getJSONObject("envelope"))
        assertThrows(IllegalArgumentException::class.java) {
            FillCrypto.openSecretWrap(pinEnv.copy(ct = PnBase64.encode(ByteArray(49))), "sample", dSec)
        }
        val pinWrapKey = FillCrypto.deriveFillSecretWrapKey(
            pinCase.getString("secret"),
            PnBase64.decode(pinEnv.pbkdf2Salt),
            PnBase64.decode(pinEnv.hkdfSalt),
            dSec,
            pinEnv.iterations,
        )
        assertArrayEquals(PnBase64.decode(pinCase.getString("expectedWrapKeyB64")), pinWrapKey)
        assertArrayEquals(fillKey, FillCrypto.openSecretWrap(pinEnv, pinCase.getString("secret"), dSec))
        try {
            FillCrypto.openSecretWrap(pinEnv, pinCase.getString("wrongSecret"), dSec)
            fail("wrong PIN must fail")
        } catch (_: Exception) {
        }

        val passCase = wraps.getJSONObject("passcode")
        val passEnv = SecretWrapEnvelope.fromJson(passCase.getJSONObject("envelope"))
        assertArrayEquals(fillKey, FillCrypto.openSecretWrap(passEnv, passCase.getString("secretNfc"), dSec))
        assertArrayEquals(fillKey, FillCrypto.openSecretWrap(passEnv, passCase.getString("secretNfd"), dSec))
        try {
            FillCrypto.openSecretWrap(passEnv, passCase.getString("wrongNfkc"), dSec)
            fail("NFKC passcode must fail")
        } catch (_: Exception) {
        }
        try {
            FillCrypto.openSecretWrap(passEnv, passCase.getString("wrongTrimmed"), dSec)
            fail("trimmed passcode must fail")
        } catch (_: Exception) {
        }
    }

    @Test
    fun outboxSealInboxAndPhoneProofKat() {
        val kat = loadKat()
        val account = kat.getString("account")
        val fillKey = PnBase64.decode(kat.getString("fillKeyB64"))
        val inboxSecret = PnBase64.decode(kat.getString("inboxSecretB64"))
        val inboxPublic = PnBase64.decode(kat.getString("inboxPublicB64"))
        val outbox = kat.getJSONObject("outbox")

        // login v1
        val login = outbox.getJSONObject("login")
        val loginRowId = login.getString("rowId")
        val loginWire = login.getString("wireB64")
        val loginPlain = FillCrypto.openInbox(loginWire, inboxSecret, account, loginRowId, "login")
        val loginResealed = FillCrypto.sealInbox(
            plaintext = loginPlain,
            inboxPublic = inboxPublic,
            account = account,
            rowId = loginRowId,
            kind = "login",
            fixedEphemeralSecret = PnBase64.decode(login.getString("eskB64")),
            fixedNonce = PnBase64.decode(login.getString("nonceB64")),
        )
        assertEquals(loginWire, loginResealed)

        // Random-nonce Tink subtle XChaCha20Poly1305 round-trip (verifies zero 5-byte prefix)
        val freshWire = FillCrypto.sealInbox(loginPlain, inboxPublic, account, loginRowId, "login")
        assertArrayEquals(loginPlain, FillCrypto.openInbox(freshWire, inboxSecret, account, loginRowId, "login"))

        // loginedit v2 + canonicalJson + phoneProof
        val edit = outbox.getJSONObject("loginedit")
        val editRowId = edit.getString("rowId")
        val editItemId = edit.getString("itemId")
        val editWire = edit.getString("wireB64")
        val editPayload = edit.getJSONObject("payload")

        val stripped = JSONObject(editPayload.toString()).apply { remove("phoneProof") }
        assertEquals(edit.getString("canonicalJsonWithoutPhoneProof"), FillCrypto.canonicalJson(stripped))
        assertEquals(
            edit.getString("expectedPhoneProof"),
            FillCrypto.phoneLoginEditProof(fillKey, account, editRowId, editItemId, editPayload),
        )

        val editPlain = FillCrypto.openInbox(editWire, inboxSecret, account, editRowId, "loginedit")
        val editResealed = FillCrypto.sealInbox(
            plaintext = editPlain,
            inboxPublic = inboxPublic,
            account = account,
            rowId = editRowId,
            kind = "loginedit",
            fixedEphemeralSecret = PnBase64.decode(edit.getString("eskB64")),
            fixedNonce = PnBase64.decode(edit.getString("nonceB64")),
        )
        assertEquals(editWire, editResealed)
    }

    @Test
    fun totpAndSiteMatcherKat() {
        val kat = loadKat()
        val totpArr = kat.getJSONArray("totp")
        for (i in 0 until totpArr.length()) {
            val c = totpArr.getJSONObject(i)
            val params = TotpGenerator.parse(c.getString("input"))!!
            assertEquals(c.getInt("period"), params.period)
            assertEquals(c.getInt("digits"), params.digits)
            assertEquals(c.getString("algorithm"), params.algorithm)
            assertEquals(c.getString("code"), TotpGenerator.generateCode(params, c.getLong("nowMs")))
        }

        val account = kat.getString("account")
        val fillKey = PnBase64.decode(kat.getString("fillKeyB64"))
        val payload = FillCrypto.openFillCopy(
            PnBase64.decode(kat.getJSONObject("fillCopy").getString("binB64")),
            fillKey,
            account,
            pending = false,
        )
        val matchArr = kat.getJSONArray("match")
        for (i in 0 until matchArr.length()) {
            val c = matchArr.getJSONObject(i)
            val expected = mutableListOf<String>()
            val expArr = c.getJSONArray("expectItems")
            for (j in 0 until expArr.length()) expected.add(expArr.getString(j))
            if (c.has("target")) {
                val got = SiteMatcher.matchLogins(payload.items, c.getString("target")).map { it.item }
                assertEquals(c.getString("target"), expected, got)
            } else {
                val got = SiteMatcher.matchAndroidApp(
                    payload.items,
                    c.getString("androidPackage"),
                    c.getString("certSha256"),
                ).map { it.item }
                assertEquals(c.getString("androidPackage"), expected, got)
            }
        }

        if (kat.has("registrableDomain")) {
            val regArr = kat.getJSONArray("registrableDomain")
            for (i in 0 until regArr.length()) {
                val c = regArr.getJSONObject(i)
                val host = c.getString("host")
                val expected = if (c.isNull("expect")) null else c.getString("expect")
                assertEquals("registrableDomain($host)", expected, SiteMatcher.registrableDomain(host))
            }
        }
    }

    @Test
    fun editSequenceSurvivesReopeningAndClockRollback() {
        val dir = Files.createTempDirectory("pn-fill-order").toFile()
        try {
            val store = FillStore(dir, InMemoryFillKeystore())
            assertEquals(100L, store.nextEditSequence(100))
            assertEquals(101L, store.nextEditSequence(100))
            assertEquals(102L, FillStore(dir, InMemoryFillKeystore()).nextEditSequence(50))
            val first = "99999999-9999-4999-8999-999999999999"
            val last = "11111111-1111-4111-8111-111111111111"
            store.writeOutboxItem(first, "loginedit", "first")
            store.writeOutboxItem(last, "loginedit", "last")
            assertTrue(File(store.outboxDir, "$first.json").setLastModified(10_000))
            assertEquals(listOf(first, last), store.listOutbox().map { it.id })
            assertEquals(first, store.listOutbox(1).single().id)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun idleRequiresEveryProviderToFinishEvenAcrossClear() {
        val dir = Files.createTempDirectory("pn-fill-sessions").toFile()
        try {
            val app = FillStore(dir, InMemoryFillKeystore())
            val provider = FillStore(dir, InMemoryFillKeystore())
            assertTrue(app.outboxWritersIdle())
            provider.beginOutboxSession().use {
                provider.beginOutboxSession().use {
                    app.clear(keepOutbox = true)
                    assertTrue(app.listOutbox().isEmpty())
                    assertFalse(app.outboxWritersIdle())
                }
                assertFalse(app.outboxWritersIdle())
                provider.writeOutboxItem("99999999-9999-4999-8999-999999999999", "loginedit", "late")
            }
            assertTrue(app.outboxWritersIdle())
            assertEquals("loginedit", app.listOutbox().single().kind)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun disableKeepsTheEditOnlyUntilAcknowledged() {
        val dir = Files.createTempDirectory("pn-fill-disable").toFile()
        try {
            val store = FillStore(dir, InMemoryFillKeystore())
            val id = "99999999-9999-4999-8999-999999999999"
            store.writeOutboxItem(id, "loginedit", "queued")
            val artifacts = listOf(store.copyFile, store.pendingFile, store.appWrapFile, store.secretWrapFile, store.bioWrapFile)
            artifacts.forEach { it.writeBytes(byteArrayOf(1)) }
            store.clear(keepOutbox = true)
            assertFalse(artifacts.any { it.exists() })
            assertEquals("queued", store.readOutbox(id)?.payload)
            assertTrue(store.removeOutbox(id, clearPending = false))
            assertTrue(store.listOutbox().isEmpty())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun outboxListReadRemoveEnforcesUuidCapAndSymlinkGuards() {
        val tempDir = Files.createTempDirectory("pn-android-outbox-test").toFile()
        try {
            val store = FillStore(tempDir, InMemoryFillKeystore())
            store.ensureDirs()
            val id = "11111111-1111-4111-8111-111111111111"
            store.writeOutboxItem(id, "login", "wire-payload-1")
            // Invalid files ignored
            File(store.outboxDir, "not-a-uuid.json").writeText("""{"v":1,"id":"$id","kind":"login","payload":"x"}""")
            File(store.outboxDir, "22222222-2222-4222-8222-222222222222.json").writeText(
                """{"v":1,"id":"33333333-3333-4333-8333-333333333333","kind":"login","payload":"x"}"""
            )
            val bigId = "44444444-4444-4444-8444-444444444444"
            val bigPayload = "A".repeat(512 * 1024 + 64)
            File(store.outboxDir, "$bigId.json").writeText("""{"v":1,"id":"$bigId","kind":"login","payload":"$bigPayload"}""")

            val listed = store.listOutbox()
            assertEquals(1, listed.size)
            assertEquals(id, listed[0].id)
            assertEquals("login", listed[0].kind)

            val read = store.readOutbox(id)
            assertEquals("wire-payload-1", read?.payload)
            assertEquals(null, store.readOutbox("../etc/passwd"))
            assertEquals(null, store.readOutbox(bigId))

            store.pendingFile.writeBytes(byteArrayOf(1, 2, 3))
            assertTrue(store.removeOutbox(id, clearPending = true))
            assertFalse(File(store.outboxDir, "$id.json").exists())
            assertFalse(store.pendingFile.exists())
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun clearWaitsForAnotherStoresCounterWrite() {
        val dir = Files.createTempDirectory("pn-store-queue").toFile()
        val worker = Executors.newFixedThreadPool(2)
        val sealing = CountDownLatch(1)
        val release = CountDownLatch(1)
        try {
            val keys = InMemoryFillKeystore()
            val writer = FillStore(dir, object : FillKeystoreProtocol by keys {
                override fun sealFailCount(count: Int, account: String): ByteArray {
                    val bytes = keys.sealFailCount(count, account)
                    sealing.countDown()
                    check(release.await(5, TimeUnit.SECONDS))
                    return bytes
                }
            })
            val other = FillStore(dir, keys)
            val write = worker.submit { writer.writeFailCount(0, "ab".repeat(32)) }
            assertTrue(sealing.await(5, TimeUnit.SECONDS))
            val started = CountDownLatch(1)
            val cleared = CountDownLatch(1)
            val clear = worker.submit {
                started.countDown()
                other.clear(keepOutbox = true)
                cleared.countDown()
            }
            assertTrue(started.await(5, TimeUnit.SECONDS))
            val interleaved = cleared.await(250, TimeUnit.MILLISECONDS)
            release.countDown()
            write.get(5, TimeUnit.SECONDS)
            clear.get(5, TimeUnit.SECONDS)
            assertFalse(interleaved)
            assertFalse(other.counterFile.exists())
        } finally {
            release.countDown()
            worker.shutdownNow()
            worker.awaitTermination(5, TimeUnit.SECONDS)
            dir.deleteRecursively()
        }
    }

    @Test
    fun failedAtomicReplaceKeepsTheDestination() {
        val dir = Files.createTempDirectory("pn-atomic").toFile()
        try {
            val store = FillStore(dir, InMemoryFillKeystore())
            val destination = File(dir, "occupied")
            assertTrue(destination.mkdir())
            assertTrue(runCatching { store.writeAtomic(destination, byteArrayOf(1)) }.isFailure)
            assertTrue(destination.isDirectory)
            assertFalse(dir.listFiles().orEmpty().any { it.name.startsWith(".tmp-") })
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun statusWaitsForTheStoreSnapshot() {
        val queue = Executors.newSingleThreadExecutor()
        val started = CountDownLatch(1)
        val read = CountDownLatch(1)
        try {
            val worker = FillStore.storeWorker { job ->
                queue.execute { started.countDown(); job.run() }
            }
            synchronized(FillStore.STORE_LOCK) {
                worker.execute { read.countDown() }
                assertTrue(started.await(5, TimeUnit.SECONDS))
                assertFalse(read.await(250, TimeUnit.MILLISECONDS))
            }
            assertTrue(read.await(5, TimeUnit.SECONDS))
        } finally {
            queue.shutdownNow()
        }
    }

    @Test
    fun pickerCannotUpdateAnotherCopyEvenWithTheSameAccountAndTimestamp() {
        val dir = Files.createTempDirectory("pn-replacement").toFile()
        try {
            val keys = InMemoryFillKeystore()
            val app = FillStore(dir, keys)
            val picker = FillStore(dir, keys)
            val account = "ab".repeat(32)
            val key = FillCrypto.randomBytes(32)
            val entry = FillLoginEntry(item = "11111111-1111-4111-8111-111111111111", name = "Example",
                username = "user", password = "sample", pinned = false, totp = "", urls = listOf("example.org"))
            val existing = entry.copy(passkeys = listOf(FillSitePasskey(
                v = 1, credentialId = "cred-1", rpId = "example.org", userHandle = "sample",
                userName = "user", displayName = "Test", key = "k", prfSecret = "", created = "2026-11-29T00:00:00.000Z",
            )))
            val sites = setOf("example.org")
            fun replace(items: List<FillLoginEntry>) {
                keys.ensureDeviceHmacKey()
                app.writeAtomic(app.copyFile, FillCrypto.sealFillCopy(FillCopyPayload(1, account, 1L, items), key))
                app.writeMeta(FillMeta(v = 1, account = account, updatedAt = 1L))
            }
            for (clear in listOf(false, true)) {
                replace(listOf(existing))
                assertEquals(listOf(existing), picker.loadUnlockedLogins(key, account))
                assertEquals(sites, AutofillRequestVault.knownPasskeyRpIds(account, 1L))
                assertEquals(true, app.hasPasskeyForAnyRpId(account, 1L, sites))
                if (clear) app.clear(keepOutbox = true)
                replace(emptyList())
                assertEquals(null, AutofillRequestVault.knownPasskeyRpIds(account, 1L))
                assertEquals(null, app.hasPasskeyForAnyRpId(account, 1L, sites))
                assertTrue(app.loadUnlockedLogins(key, account).isEmpty())
                picker.upsertPendingLogin(entry, key, account)
                picker.addPasskeyRpIdTag(account, "example.org")
                assertFalse(app.pendingFile.exists())
                assertEquals(false, app.hasPasskeyForAnyRpId(account, 1L, setOf("example.org")))
                assertEquals(emptySet<String>(), AutofillRequestVault.knownPasskeyRpIds(account, 1L))
                assertTrue(picker.loadUnlockedLogins(key, account).isEmpty())
            }
            picker.upsertPendingLogin(entry, key, account)
            picker.addPasskeyRpIdTag(account, "example.org")
            assertEquals(listOf(entry), app.loadUnlockedLogins(key, account))
            assertEquals(true, app.hasPasskeyForAnyRpId(account, 1L, setOf("example.org")))
        } finally {
            AutofillRequestVault.clearAll()
            dir.deleteRecursively()
        }
    }

    @Test
    fun latePendingWriteNeedsTheLiveAccountCopy() {
        val dir = Files.createTempDirectory("pn-pending").toFile()
        try {
            val store = FillStore(dir, InMemoryFillKeystore())
            val account = "ab".repeat(32)
            val key = FillCrypto.randomBytes(32)
            val entry = FillLoginEntry(item = "11111111-1111-4111-8111-111111111111", name = "Example",
                username = "user", password = "sample", pinned = false, totp = "", urls = listOf("example.org"))
            store.writeMeta(FillMeta(v = 1, account = account))
            store.writeAtomic(store.copyFile, FillCrypto.sealFillCopy(FillCopyPayload(1, account, 1L, emptyList()), key))
            store.loadUnlockedLogins(key, account)
            store.upsertPendingLogin(entry, key, account)
            assertEquals(listOf(entry), store.loadUnlockedLogins(key, account))
            store.clear(keepOutbox = true)
            store.upsertPendingLogin(entry, key, account)
            assertFalse(store.pendingFile.exists())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun inboxPublicUpdatesRequireAnOptional32ByteKey() {
        assertTrue(FillStore.validInboxPublic(null))
        assertTrue(FillStore.validInboxPublic(PnBase64.encode(ByteArray(32))))
        assertFalse(FillStore.validInboxPublic(PnBase64.encode(ByteArray(31))))
        assertFalse(FillStore.validInboxPublic("not base64!"))
    }

    @Test
    fun unavailableBiometricsPreserveTheExistingBinding() {
        val dir = Files.createTempDirectory("pn-rebind").toFile()
        try {
            val keys = InMemoryFillKeystore()
            var deletions = 0
            val store = FillStore(dir, object : FillKeystoreProtocol by keys {
                override fun deleteAllBioKeys() {
                    deletions++
                    keys.deleteAllBioKeys()
                }
            })
            val meta = FillMeta(account = "ab".repeat(32), biometricEnabled = true)
            val key = ByteArray(32) { 7 }
            val wrap = keys.createBioWrap(key).toJson().toString().toByteArray()
            store.writeAtomic(store.appWrapFile, byteArrayOf(1))
            store.writeAtomic(store.bioWrapFile, wrap)
            store.writeMeta(meta)

            assertFalse(store.rebindBiometric(meta, key, enabled = true) { false })
            assertEquals(0, deletions)
            assertArrayEquals(wrap, store.bioWrapFile.readBytes())
            assertTrue(store.readMeta()!!.biometricEnabled)

            assertTrue(store.rebindBiometric(meta, key, enabled = false) { error("No prompt on disable") })
            assertEquals(1, deletions)
            assertFalse(store.bioWrapFile.exists())
            assertFalse(store.readMeta()!!.biometricEnabled)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun suspensionRequiresTheMatchingAccountAndAppWrap() {
        val dir = Files.createTempDirectory("pn-ownership").toFile()
        try {
            var cleared = 0
            val store = FillStore(dir, InMemoryFillKeystore(), onCleared = { cleared++ })
            val account = "ab".repeat(32)
            val files = listOf(store.copyFile, store.pendingFile, store.secretWrapFile, store.bioWrapFile)
            files.forEach { store.writeAtomic(it, byteArrayOf(1)) }
            store.writeFailCount(4, account)
            store.writeMeta(FillMeta(account = account))
            store.suspendForPhraseChange(account)
            store.writeAtomic(store.appWrapFile, byteArrayOf(2))
            store.suspendForPhraseChange("cd".repeat(32))
            assertTrue(store.metaFile.delete())
            store.suspendForPhraseChange(account)
            assertEquals(0, cleared)
            assertTrue(files.all { it.isFile })
            assertEquals(4, store.readFailCount(account))
            assertFalse(store.metaFile.exists())
            store.writeMeta(FillMeta(account = account))
            store.suspendForPhraseChange(account)
            assertEquals(1, cleared)
            assertTrue(files.none { it.exists() })
            assertTrue(store.appWrapFile.isFile && store.readMeta()!!.suspendedByPhraseChange)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun lockoutWipesCopyAndWrapsWhilePreservingOutbox() {
        val tempDir = Files.createTempDirectory("pn-android-fill-test").toFile()
        try {
            val account = "ab".repeat(32)
            val ks = InMemoryFillKeystore()
            val store = FillStore(tempDir, ks)
            store.ensureDirs()
            ks.ensureDeviceHmacKey()

            val fillKey = FillCrypto.randomBytes(32)
            val hkdfSalt = FillCrypto.randomBytes(32)
            val dSec = ks.deriveDeviceSecret(hkdfSalt, FillCrypto.DEVICE_SECRET_CONTEXT)
            val wrap = FillCrypto.sealSecretWrap(fillKey, "4829", "pin", account, dSec, fixedHkdfSalt = hkdfSalt)
            store.writeAtomic(store.secretWrapFile, wrap.toJson().toString().toByteArray(StandardCharsets.UTF_8))
            store.writeAtomic(store.appWrapFile, "{}".toByteArray(StandardCharsets.UTF_8))
            store.writeAtomic(
                store.copyFile,
                FillCrypto.sealFillCopy(FillCopyPayload(1, account, 1L, emptyList()), fillKey),
            )
            val bio = ks.createBioWrap(fillKey)
            store.writeAtomic(store.bioWrapFile, bio.toJson().toString().toByteArray(StandardCharsets.UTF_8))
            store.writeFailCount(0, account)

            val outboxId = "55555555-5555-4555-8555-555555555555"
            store.writeOutboxItem(outboxId, "login", "dummy-wire")

            for (attempt in 1..9) {
                try {
                    store.unlockWithSecret("0000", account)
                    fail("expected wrong secret on attempt $attempt")
                } catch (e: WrongSecretException) {
                    assertEquals(10 - attempt, e.remaining)
                }
                assertTrue(store.copyFile.isFile)
                assertTrue(store.secretWrapFile.isFile)
            }

            try {
                store.unlockWithSecret("0000", account)
                fail("expected LockedOutException on attempt 10")
            } catch (_: LockedOutException) {
            }

            assertFalse(store.copyFile.isFile)
            assertFalse(store.secretWrapFile.isFile)
            assertFalse(store.appWrapFile.isFile)
            assertFalse(store.bioWrapFile.isFile)
            assertEquals(true, store.readMeta()?.wipedByLockout)
            assertTrue(File(store.outboxDir, "$outboxId.json").isFile)
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun passkeyAuthenticatorKatAndRoundTrip() {
        val kat = loadKat()
        val pk = kat.getJSONObject("passkey")
        val rpId = pk.getString("rpId")
        val credId = PnBase64.decodeUrl(pk.getString("credentialIdB64Url"))
        val pkcs8 = PnBase64.decodeUrl(pk.getString("pkcs8B64Url"))
        val expectedPub = PasskeyAuthenticator.hexToBytes(pk.getString("publicKeyHex"))
        val expectedCose = PasskeyAuthenticator.hexToBytes(pk.getString("coseKeyHex"))
        val expectedAuthCreate = PasskeyAuthenticator.hexToBytes(pk.getString("authDataCreateHex"))
        val expectedAttObj = PasskeyAuthenticator.hexToBytes(pk.getString("attestationObjectHex"))
        val expectedAuthAssert = PasskeyAuthenticator.hexToBytes(pk.getString("authDataAssertHex"))
        val clientDataHash = PasskeyAuthenticator.hexToBytes(pk.getString("clientDataHashHex"))
        val expectedSignedBytes = PasskeyAuthenticator.hexToBytes(pk.getString("signedBytesHex"))
        val expectedSigDer = PasskeyAuthenticator.hexToBytes(pk.getString("signatureDerHex"))
        val prfSecret = PnBase64.decodeUrl(pk.getString("prfSecretB64Url"))
        val prfFirst = PasskeyAuthenticator.hexToBytes(pk.getString("prfFirstHex"))
        val prfSecond = PasskeyAuthenticator.hexToBytes(pk.getString("prfSecondHex"))
        val expectedPrfFirst = PasskeyAuthenticator.hexToBytes(pk.getString("expectedPrfFirstHex"))
        val expectedPrfSecond = PasskeyAuthenticator.hexToBytes(pk.getString("expectedPrfSecondHex"))

        val pub65 = PasskeyAuthenticator.p256PublicKeyFromPkcs8Long(pkcs8)!!
        assertArrayEquals(expectedPub, pub65)
        assertTrue(PasskeyAuthenticator.p256Pkcs8Scalar(pkcs8) != null)
        assertArrayEquals(expectedCose, PasskeyAuthenticator.coseKeyEs256(pub65))

        val authCreate = PasskeyAuthenticator.authenticatorData(
            rpId,
            PasskeyAuthenticator.FLAG_UP or PasskeyAuthenticator.FLAG_UV or PasskeyAuthenticator.FLAG_BE or PasskeyAuthenticator.FLAG_BS or PasskeyAuthenticator.FLAG_AT,
            credId,
            pub65,
        )
        assertArrayEquals(expectedAuthCreate, authCreate)
        assertArrayEquals(expectedAttObj, PasskeyAuthenticator.noneAttestationObject(authCreate))

        val authAssert = PasskeyAuthenticator.authenticatorData(
            rpId,
            PasskeyAuthenticator.FLAG_UP or PasskeyAuthenticator.FLAG_UV or PasskeyAuthenticator.FLAG_BE or PasskeyAuthenticator.FLAG_BS,
        )
        assertArrayEquals(expectedAuthAssert, authAssert)
        assertArrayEquals(expectedSignedBytes, authAssert + clientDataHash)
        assertTrue(PasskeyAuthenticator.verifyDerSignature(pub65, expectedSignedBytes, expectedSigDer))

        val sitePasskey = FillSitePasskey(
            v = 1,
            credentialId = pk.getString("credentialIdB64Url"),
            rpId = rpId,
            userHandle = pk.getString("userHandleB64Url"),
            userName = "alex@pn.test",
            displayName = "Alex",
            key = pk.getString("pkcs8B64Url"),
            prfSecret = pk.getString("prfSecretB64Url"),
            created = "2026-11-27T00:00:00.000Z",
        )
        val assertion = PasskeyAuthenticator.assertPasskey(
            passkey = sitePasskey,
            clientDataHash = clientDataHash,
            prfEval = PasskeyPrfValues(prfFirst, prfSecond),
        )
        assertArrayEquals(expectedAuthAssert, assertion.authData)
        assertTrue(PasskeyAuthenticator.verifyDerSignature(pub65, expectedSignedBytes, assertion.signatureDer))
        assertArrayEquals(expectedPrfFirst, assertion.prfResults!!.first)
        assertArrayEquals(expectedPrfSecond, assertion.prfResults!!.second)
        assertArrayEquals(expectedPrfFirst, PasskeyAuthenticator.prfFromSecret(prfSecret, prfFirst))
        assertArrayEquals(expectedPrfSecond, PasskeyAuthenticator.prfFromSecret(prfSecret, prfSecond))

        // Fresh create + assert round-trip with clientDataJSON path as well
        val reg = PasskeyAuthenticator.createPasskey(
            rpId = "webauthn.io",
            userHandle = byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8),
            userName = "alice@example.com",
            displayName = "Alice",
            origin = "https://webauthn.io",
            challenge = byteArrayOf(9, 8, 7, 6),
            prfRequested = true,
            prfEval = PasskeyPrfValues(prfFirst),
        )
        val regPub = PasskeyAuthenticator.p256PublicKeyFromPkcs8Long(PnBase64.decodeUrl(reg.passkey.key))!!
        val freshAssert = PasskeyAuthenticator.assertPasskey(
            passkey = reg.passkey,
            origin = "https://webauthn.io",
            challenge = byteArrayOf(9, 8, 7, 6),
            prfEval = PasskeyPrfValues(prfFirst),
        )
        assertArrayEquals(reg.prfResults!!.first, freshAssert.prfResults!!.first)
        val cdjHash = PasskeyAuthenticator.sha256(freshAssert.clientDataJson!!)
        assertTrue(PasskeyAuthenticator.verifyDerSignature(regPub, freshAssert.authData + cdjHash, freshAssert.signatureDer))
    }

    @Test
    fun blindPasskeyRpIdTagsMatchWithoutPlaintextAndWipeOnClearOrLockout() {
        val tempDir = Files.createTempDirectory("pn-android-rpid-tags-test").toFile()
        try {
            val account = "cd".repeat(32)
            val ks = InMemoryFillKeystore()
            val store = FillStore(tempDir, ks)
            store.ensureDirs()
            ks.ensureDeviceHmacKey()

            val items = listOf(
                FillLoginEntry(
                    item = "11111111-1111-4111-8111-111111111111",
                    name = "GitHub",
                    username = "alex",
                    password = "pw",
                    urls = listOf("https://github.com"),
                    totp = "",
                    pinned = false,
                    passkeys = listOf(
                        FillSitePasskey(
                            v = 1,
                            credentialId = "cred-1",
                            rpId = "GitHub.com",
                            userHandle = "uh",
                            userName = "alex",
                            displayName = "Alex",
                            key = "k",
                            prfSecret = "",
                            created = "2026-11-29T00:00:00.000Z",
                        ),
                    ),
                ),
            )

            // Cold start before writing returns null (fail-open).
            assertEquals(null, store.hasPasskeyForAnyRpId(account, 100L, setOf("github.com")))
            assertFalse(store.hasPasskeyRpIdTagsFor(account, 100L))

            val key = FillCrypto.randomBytes(32)
            store.writeAtomic(store.copyFile, FillCrypto.sealFillCopy(FillCopyPayload(1, account, 100L, items), key))
            store.loadUnlockedLogins(key, account)
            assertTrue(store.passkeyRpIdsFile.isFile)
            assertTrue(store.hasPasskeyRpIdTagsFor(account, 100L))
            assertFalse(store.hasPasskeyRpIdTagsFor(account, 101L))
            assertFalse(store.hasPasskeyRpIdTagsFor("ef".repeat(32), 100L))
            val rawText = store.passkeyRpIdsFile.readText(StandardCharsets.UTF_8)
            assertFalse("plaintext RP ID must never appear on disk", rawText.lowercase().contains("github.com"))

            assertEquals(true, store.hasPasskeyForAnyRpId(account, 100L, setOf("github.com")))
            assertEquals(true, store.hasPasskeyForAnyRpId(account, 100L, setOf("nintendo.com", "GITHUB.COM")))
            assertEquals(false, store.hasPasskeyForAnyRpId(account, 100L, setOf("accounts.nintendo.com")))

            // Generation mismatch fails open (returns null).
            assertEquals(null, store.hasPasskeyForAnyRpId(account, 101L, setOf("accounts.nintendo.com")))
            // Account mismatch fails open.
            assertEquals(null, store.hasPasskeyForAnyRpId("ef".repeat(32), 100L, setOf("github.com")))

            // Adding a newly created passkey RP ID updates the tag file in place.
            store.addPasskeyRpIdTag(account, "webauthn.io")
            assertEquals(true, store.hasPasskeyForAnyRpId(account, 100L, setOf("webauthn.io")))
            assertFalse(store.passkeyRpIdsFile.readText(StandardCharsets.UTF_8).lowercase().contains("webauthn.io"))

            // Wipe on lockout removes passkey-rpids.json.
            store.wipeForLockout()
            assertFalse(store.passkeyRpIdsFile.exists())
            assertEquals(null, store.hasPasskeyForAnyRpId(account, 100L, setOf("github.com")))

            // Wipe on clear removes passkey-rpids.json.
            ks.ensureDeviceHmacKey()
            store.writePasskeyRpIdTags(account, 200L, items)
            assertTrue(store.passkeyRpIdsFile.isFile)
            store.clear(keepOutbox = true)
            assertFalse(store.passkeyRpIdsFile.exists())
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun clipUtf16NeverLeavesLoneHighSurrogate() {
        val faces = "\uD83D\uDE00\uD83D\uDE00\uD83D\uDE00" // 6 UTF-16 units (3 surrogate pairs)
        val clipped = PasskeyAuthenticator.clipUtf16(faces, 5)
        assertEquals(4, clipped.length)
        assertEquals("\uD83D\uDE00\uD83D\uDE00", clipped)
        assertEquals("", PasskeyAuthenticator.clipUtf16("\uD83D\uDE00", 1))
    }

    private val copyCases = listOf("fillCopy" to false, "pendingCopy" to true)

    private fun sha256Hex(data: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }

    // Tink refuses known low-order points itself; the require in FillCrypto catches the rest.
    private fun isLowOrderRejection(e: Throwable): Boolean =
        e is InvalidKeyException || (e is IllegalArgumentException && e.message == "low-order peer key")

    @Test
    fun sealFillCopyRawKat() {
        val kat = loadKat()
        val account = kat.getString("account")
        val fillKey = PnBase64.decode(kat.getString("fillKeyB64"))
        for ((name, pending) in copyCases) {
            val case = kat.getJSONObject(name)
            val bin = PnBase64.decode(case.getString("binB64"))
            val nonce = PnBase64.decode(case.getString("nonceB64"))
            val aad = FillCrypto.fillCopyAad(account, pending)
            assertEquals(name, case.getString("aad"), String(aad, StandardCharsets.UTF_8))
            val padded = FillCrypto.aesGcmDecrypt(fillKey, nonce, bin.copyOfRange(17, bin.size), aad)
            assertArrayEquals(name, bin, FillCrypto.sealFillCopyRaw(padded, account, fillKey, pending, nonce))
        }
    }

    @Test
    fun padJsonBytesFillCopyKat() {
        val kat = loadKat()
        val account = kat.getString("account")
        val fillKey = PnBase64.decode(kat.getString("fillKeyB64"))
        for ((name, pending) in copyCases) {
            val case = kat.getJSONObject(name)
            val padded = FillCrypto.padJsonBytes(case.getString("json").toByteArray(StandardCharsets.UTF_8))
            val nonce = PnBase64.decode(case.getString("nonceB64"))
            val sealed = FillCrypto.sealFillCopyRaw(padded, account, fillKey, pending, nonce)
            assertArrayEquals(name, PnBase64.decode(case.getString("binB64")), sealed)
        }
    }

    @Test
    fun padJsonBytesBlockEdgeKat() {
        val vectors = loadKat().getJSONArray("padJson")
        for (i in 0 until vectors.length()) {
            val c = vectors.getJSONObject(i)
            val body = ("\"" + "x".repeat(c.getInt("xCount")) + "\"").toByteArray(StandardCharsets.UTF_8)
            assertEquals(c.getInt("bodyBytes"), body.size)
            val padded = FillCrypto.padJsonBytes(body)
            assertEquals("body ${body.size}", c.getInt("paddedBytes"), padded.size)
            assertEquals("body ${body.size}", c.getString("paddedSha256Hex"), sha256Hex(padded))
        }
    }

    @Test
    fun fillCopyPayloadDecodesInFull() {
        val kat = loadKat()
        val account = kat.getString("account")
        val fillKey = PnBase64.decode(kat.getString("fillKeyB64"))
        for ((name, pending) in copyCases) {
            val case = kat.getJSONObject(name)
            val opened = FillCrypto.openFillCopy(PnBase64.decode(case.getString("binB64")), fillKey, account, pending)
            assertEquals(
                name,
                FillCrypto.canonicalJson(case.getJSONObject("payload")),
                FillCrypto.canonicalJson(opened.toJson()),
            )
        }
    }

    @Test
    fun sealSecretWrapKat() {
        val kat = loadKat()
        val account = kat.getString("account")
        val fillKey = PnBase64.decode(kat.getString("fillKeyB64"))
        val dSec = PnBase64.decode(kat.getString("deviceDSecB64"))
        val wraps = kat.getJSONObject("secretWraps")
        for ((name, secretField) in listOf("pin" to "secret", "passcode" to "secretNfc")) {
            val case = wraps.getJSONObject(name)
            val env = SecretWrapEnvelope.fromJson(case.getJSONObject("envelope"))
            val sealed = FillCrypto.sealSecretWrap(
                fillKey,
                case.getString(secretField),
                env.secretKind,
                account,
                dSec,
                fixedPbkdf2Salt = PnBase64.decode(env.pbkdf2Salt),
                fixedHkdfSalt = PnBase64.decode(env.hkdfSalt),
                fixedNonce = PnBase64.decode(env.nonce),
            )
            assertEquals(name, env, sealed)
        }
    }

    @Test
    fun deriveFillSecretWrapKeyPasscodeKat() {
        val kat = loadKat()
        val dSec = PnBase64.decode(kat.getString("deviceDSecB64"))
        val passCase = kat.getJSONObject("secretWraps").getJSONObject("passcode")
        val env = SecretWrapEnvelope.fromJson(passCase.getJSONObject("envelope"))
        val expected = PnBase64.decode(passCase.getString("expectedWrapKeyB64"))
        for (field in listOf("secretNfc", "secretNfd")) {
            val wrapKey = FillCrypto.deriveFillSecretWrapKey(
                passCase.getString(field),
                PnBase64.decode(env.pbkdf2Salt),
                PnBase64.decode(env.hkdfSalt),
                dSec,
                env.iterations,
            )
            assertArrayEquals(field, expected, wrapKey)
        }
    }

    @Test
    fun constantsMatchWebPort() {
        val kat = loadKat()
        val c = kat.getJSONObject("constants")
        assertEquals(c.getInt("pbkdf2Iterations"), FillCrypto.PBKDF2_ITERATIONS)
        assertEquals(c.getInt("padBlock"), FillCrypto.PAD_BLOCK)
        assertEquals(c.getInt("maxItems"), FillCrypto.MAX_ITEMS)
        assertEquals(c.getInt("maxPlaintextBytes"), FillCrypto.MAX_PLAINTEXT_BYTES)
        // The salt sizes have no constant of their own: they sit in the random path of sealSecretWrap.
        val account = kat.getString("account")
        for ((kind, saltField) in listOf("pin" to "pinSaltBytes", "passcode" to "passcodeSaltBytes")) {
            val env = FillCrypto.sealSecretWrap(FillCrypto.randomBytes(32), "4829", kind, account, FillCrypto.randomBytes(32))
            assertEquals(kind, c.getInt(saltField), PnBase64.decode(env.pbkdf2Salt).size)
            assertEquals(kind, c.getInt("pbkdf2Iterations"), env.iterations)
        }
    }

    @Test
    fun sealInboxRandomNonceLayoutAndRoundTrip() {
        val kat = loadKat()
        val account = kat.getString("account")
        val inboxSecret = PnBase64.decode(kat.getString("inboxSecretB64"))
        val inboxPublic = PnBase64.decode(kat.getString("inboxPublicB64"))
        val outbox = kat.getJSONObject("outbox")
        for (kind in listOf("login", "loginedit")) {
            val case = outbox.getJSONObject(kind)
            val rowId = case.getString("rowId")
            val webRaw = PnBase64.decode(case.getString("wireB64"))
            val plain = FillCrypto.openInbox(case.getString("wireB64"), inboxSecret, account, rowId, kind)
            val first = PnBase64.decode(FillCrypto.sealInbox(plain, inboxPublic, account, rowId, kind))
            val second = PnBase64.decode(FillCrypto.sealInbox(plain, inboxPublic, account, rowId, kind))
            assertEquals(kind, webRaw.size, first.size)
            assertEquals(kind, webRaw[0], first[0])
            assertFalse(kind, first.copyOfRange(1, 33).contentEquals(second.copyOfRange(1, 33)))
            assertFalse(kind, first.copyOfRange(33, 57).contentEquals(second.copyOfRange(33, 57)))
            assertArrayEquals(kind, plain, FillCrypto.openInbox(PnBase64.encode(first), inboxSecret, account, rowId, kind))
        }
    }

    @Test
    fun openInboxRejectsUnknownVersion() {
        val kat = loadKat()
        val account = kat.getString("account")
        val inboxSecret = PnBase64.decode(kat.getString("inboxSecretB64"))
        val outbox = kat.getJSONObject("outbox")
        for ((kind, version) in listOf("login" to 2, "loginedit" to 3)) {
            val case = outbox.getJSONObject(kind)
            val raw = PnBase64.decode(case.getString("wireB64"))
            raw[0] = version.toByte()
            val e = assertThrows(IllegalArgumentException::class.java) {
                FillCrypto.openInbox(PnBase64.encode(raw), inboxSecret, account, case.getString("rowId"), kind)
            }
            assertEquals(kind, "unknown inbox version", e.message)
        }
    }

    @Test
    fun openInboxRejectsLowOrderEphemeralKey() {
        val kat = loadKat()
        val login = kat.getJSONObject("outbox").getJSONObject("login")
        val raw = PnBase64.decode(login.getString("wireB64"))
        raw.fill(0, 1, 33)
        val e = assertThrows(Exception::class.java) {
            FillCrypto.openInbox(
                PnBase64.encode(raw),
                PnBase64.decode(kat.getString("inboxSecretB64")),
                kat.getString("account"),
                login.getString("rowId"),
                "login",
            )
        }
        assertTrue(e.toString(), isLowOrderRejection(e))
    }

    @Test
    fun openInboxRejectsShortRow() {
        val kat = loadKat()
        val account = kat.getString("account")
        val inboxSecret = PnBase64.decode(kat.getString("inboxSecretB64"))
        val login = kat.getJSONObject("outbox").getJSONObject("login")
        val raw = PnBase64.decode(login.getString("wireB64"))
        val minRow = 1 + 32 + 24 + 16
        val e = assertThrows(IllegalArgumentException::class.java) {
            FillCrypto.openInbox(PnBase64.encode(raw.copyOf(minRow - 1)), inboxSecret, account, login.getString("rowId"), "login")
        }
        assertEquals("inbox row too short", e.message)
        // One byte more passes the length check and fails at the tag instead.
        assertThrows(GeneralSecurityException::class.java) {
            FillCrypto.openInbox(PnBase64.encode(raw.copyOf(minRow)), inboxSecret, account, login.getString("rowId"), "login")
        }
    }

    @Test
    fun sealInboxRejectsLowOrderInboxKey() {
        val kat = loadKat()
        val login = kat.getJSONObject("outbox").getJSONObject("login")
        val e = assertThrows(Exception::class.java) {
            FillCrypto.sealInbox(ByteArray(16), ByteArray(32), kat.getString("account"), login.getString("rowId"), "login")
        }
        assertTrue(e.toString(), isLowOrderRejection(e))
    }

    @Test
    fun openFillCopyRejectsBadHeaderAndShortEnvelope() {
        val kat = loadKat()
        val account = kat.getString("account")
        val fillKey = PnBase64.decode(kat.getString("fillKeyB64"))
        val bin = PnBase64.decode(kat.getJSONObject("fillCopy").getString("binB64"))
        fun rejection(bytes: ByteArray): String? =
            assertThrows(IllegalArgumentException::class.java) { FillCrypto.openFillCopy(bytes, fillKey, account) }.message

        // The header is outside the AAD, so only these checks refuse a changed one.
        assertEquals("bad magic", rejection(bin.copyOf().also { it[0] = (it[0].toInt() xor 1).toByte() }))
        assertEquals("unsupported version", rejection(bin.copyOf().also { it[4] = 2 }))
        val minEnvelope = 5 + 12 + 16
        assertEquals("envelope too short", rejection(bin.copyOf(minEnvelope - 1)))
        assertThrows(GeneralSecurityException::class.java) { FillCrypto.openFillCopy(bin.copyOf(minEnvelope), fillKey, account) }
    }
}
