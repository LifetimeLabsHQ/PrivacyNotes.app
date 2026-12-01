package app.privacynotes.phoneautofill

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.nio.charset.StandardCharsets
import java.nio.file.Files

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

            store.writePasskeyRpIdTags(account, 100L, items)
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
}
