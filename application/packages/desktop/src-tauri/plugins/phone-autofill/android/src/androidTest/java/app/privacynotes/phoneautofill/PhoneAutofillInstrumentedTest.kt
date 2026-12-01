package app.privacynotes.phoneautofill

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.google.crypto.tink.subtle.X25519
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * Instrumented tests executed on Android Emulator verifying real AndroidKeyStore
 * HMAC / AES-GCM counter wraps, Tink raw subtle.* X25519/XChaCha20-Poly1305
 * (no 5-byte prefix), 10-try lockout preserving outbox/, and API 30+ <queries>
 * browser package visibility & signing cert digests.
 */
@RunWith(AndroidJUnit4::class)
class PhoneAutofillInstrumentedTest {
    private val context: Context
        get() = InstrumentationRegistry.getInstrumentation().targetContext

    private val testAccount = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

    @Test
    fun realAndroidKeystoreHmacAndCounterRoundTrip() {
        val ks = AndroidFillKeystore()
        ks.deleteDeviceHmacKey()
        ks.deleteCounterKey()

        ks.ensureDeviceHmacKey()
        val salt = ByteArray(32) { it.toByte() }
        val d1 = ks.deriveDeviceSecret(salt, FillCrypto.DEVICE_APP_CONTEXT)
        val d2 = ks.deriveDeviceSecret(salt, FillCrypto.DEVICE_APP_CONTEXT)
        val dSec = ks.deriveDeviceSecret(salt, FillCrypto.DEVICE_SECRET_CONTEXT)
        assertEquals(32, d1.size)
        assertArrayEquals(d1, d2)
        assertFalse(d1.contentEquals(dSec))

        val sealed = ks.sealFailCount(3, testAccount)
        assertEquals(3, ks.openFailCount(sealed, testAccount))

        // Account AAD mismatch must fail cleanly
        val otherAccount = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"
        assertEquals(null, ks.openFailCount(sealed, otherAccount))

        ks.deleteDeviceHmacKey()
        ks.deleteCounterKey()
    }

    @Test
    fun tinkRawSubtleSealInboxProducesNoKeysetPrefix() {
        val priv = X25519.generatePrivateKey()
        val pub = X25519.publicFromPrivate(priv)
        val rowId = "11111111-2222-4333-8444-555555555555"
        val payload = JSONObject().apply {
            put("title", "GitHub")
            put("username", "alex")
            put("password", "pw")
            put("url", "https://github.com")
        }
        val wire = FillCrypto.sealInbox(
            plaintext = payload.toString().toByteArray(Charsets.UTF_8),
            inboxPublic = pub,
            account = testAccount,
            rowId = rowId,
            kind = "login",
        )
        val raw = PnBase64.decode(wire)
        // Byte 0 MUST be exact wire version 0x01 (NO 5-byte Tink keyset prefix).
        assertEquals(1, raw[0].toInt() and 0xFF)
        assertTrue(raw.size >= 1 + 32 + 24 + 16)
    }

    @Test
    fun lockoutWipesCopyAndWrapsWhilePreservingOutboxWithRealKeystore() {
        val dir = File(context.cacheDir, "pn-fill-lockout-test-${System.currentTimeMillis()}")
        val ks = AndroidFillKeystore()
        val store = FillStore(dir, ks)
        try {
            store.ensureDirs()
            ks.ensureDeviceHmacKey()
            val fillKey = FillCrypto.randomBytes(32)
            val hkdfSalt = FillCrypto.randomBytes(32)
            val dSec = ks.deriveDeviceSecret(hkdfSalt, FillCrypto.DEVICE_SECRET_CONTEXT)
            val wrap = FillCrypto.sealSecretWrap(
                fillKey = fillKey,
                secret = "1111",
                secretKind = "pin",
                account = testAccount,
                deviceSecret = dSec,
                fixedHkdfSalt = hkdfSalt,
            )
            store.writeAtomic(store.secretWrapFile, wrap.toJson().toString().toByteArray())
            val copyBytes = FillCrypto.sealFillCopy(
                FillCopyPayload(v = 1, account = testAccount, updatedAt = 1L, items = emptyList()),
                fillKey,
            )
            store.writeAtomic(store.copyFile, copyBytes)
            store.writeMeta(FillMeta(v = 1, account = testAccount, itemCount = 1))
            store.writeFailCount(0, testAccount)
            store.writeOutboxItem("11111111-2222-4333-8444-555555555555", "login", "sentinel")

            repeat(9) { i ->
                var threw = false
                try {
                    store.unlockWithSecret("9999", testAccount)
                } catch (e: WrongSecretException) {
                    threw = true
                    assertEquals(9 - i, e.remaining)
                }
                assertTrue(threw)
            }

            var lockedOut = false
            try {
                store.unlockWithSecret("9999", testAccount)
            } catch (_: LockedOutException) {
                lockedOut = true
            }
            assertTrue(lockedOut)
            assertFalse(store.copyFile.exists())
            assertFalse(store.secretWrapFile.exists())
            assertTrue(store.readMeta()?.wipedByLockout == true)
            assertTrue(File(store.outboxDir, "11111111-2222-4333-8444-555555555555.json").isFile)
        } finally {
            store.clear(keepOutbox = false)
            dir.deleteRecursively()
        }
    }

    @Test
    fun queriesAllowsReadingChromeSigningCertDigest() {
        val chromeCert = AndroidPackageCertResolver.signingCertSha256(context, "com.android.chrome")
        assertNotNull("Expected com.android.chrome to be visible via <queries>", chromeCert)
        assertEquals(64, chromeCert!!.length)
        // Emulator Google Play image ships release-signed Chrome matching BrowserAllowlist.
        assertTrue(
            "Expected Chrome cert $chromeCert to match BrowserAllowlist",
            BrowserAllowlist.isVerifiedBrowser("com.android.chrome", chromeCert),
        )
    }
}
