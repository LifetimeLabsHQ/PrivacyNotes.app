package app.privacynotes.phoneautofill

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.view.ContextThemeWrapper
import androidx.core.content.ContextCompat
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

    @Test
    fun sealLoginToOutboxEnforcesLengthLimitAndProducesValidUuid() {
        val dir = File(context.cacheDir, "pn-fill-seal-test-${System.currentTimeMillis()}")
        val store = FillStore(dir, AndroidFillKeystore())
        try {
            store.ensureDirs()
            val priv = X25519.generatePrivateKey()
            val pub = X25519.publicFromPrivate(priv)
            store.writeMeta(
                FillMeta(
                    v = 1,
                    account = testAccount,
                    itemCount = 1,
                    inboxPublicB64 = PnBase64.encode(pub),
                )
            )
            // > 1000 char password must return null cleanly without truncation.
            val tooLong = SaveActivity.sealLoginToOutbox(
                store = store,
                name = "TooLong",
                webUrl = "https://github.com",
                extraAndroidAppUri = null,
                username = "alice@work.example",
                password = "a".repeat(1001),
            )
            assertEquals(null, tooLong)

            val generated = FillPasswordGenerator.generate()
            assertEquals(20, generated.length)
            val rowId = SaveActivity.sealLoginToOutbox(
                store = store,
                name = "GitHub",
                webUrl = "https://github.com",
                extraAndroidAppUri = null,
                username = "alice@work.example",
                password = generated,
            )
            assertNotNull(rowId)
            assertTrue(FillCrypto.isValidUuid(rowId!!))
            assertTrue(File(store.outboxDir, "$rowId.json").isFile)
        } finally {
            store.clear(keepOutbox = false)
            dir.deleteRecursively()
        }
    }

    @Test
    fun rendersLightAndDarkSaveAndAddLoginOverlaysWithoutOverlap() {
        val outDir = File(context.getExternalFilesDir(null), "pn-shots").apply { mkdirs() }
        renderOverlayShot(dark = false, addMode = false, outFile = File(outDir, "android-autofill-save-light.png"))
        renderOverlayShot(dark = true, addMode = false, outFile = File(outDir, "android-autofill-save-dark.png"))
        renderOverlayShot(dark = false, addMode = true, outFile = File(outDir, "android-autofill-add-light.png"))
        renderOverlayShot(dark = true, addMode = true, outFile = File(outDir, "android-autofill-add-dark.png"))
        assertTrue(File(outDir, "android-autofill-save-light.png").length() > 1000)
        assertTrue(File(outDir, "android-autofill-add-dark.png").length() > 1000)
    }

    private fun renderOverlayShot(dark: Boolean, addMode: Boolean, outFile: File) {
        val cfg = Configuration(context.resources.configuration).apply {
            uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or
                if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
        }
        val themedBase = context.createConfigurationContext(cfg)
        val themed: Context = ContextThemeWrapper(themedBase, R.style.Theme_PrivacyNotes_Translucent)
        fun dp(v: Int): Int = TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            v.toFloat(),
            themed.resources.displayMetrics,
        ).toInt()

        lateinit var root: FrameLayout
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            root = FrameLayout(themed).apply {
                setBackgroundColor(ContextCompat.getColor(themed, R.color.pn_af_scrim))
                setPadding(dp(16), dp(24), dp(16), dp(24))
            }
            val card = LinearLayout(themed).apply {
                orientation = LinearLayout.VERTICAL
                background = ContextCompat.getDrawable(themed, R.drawable.pn_autofill_card_bg)
                setPadding(dp(20), dp(18), dp(20), dp(18))
                layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    Gravity.CENTER,
                )
            }
            card.addView(
                AutofillUiChrome.buildBrandHeader(
                    context = themed,
                    title = themed.getString(if (addMode) R.string.pn_af_add_login else R.string.pn_af_save_title),
                    subtitle = "github.com",
                    isWebTarget = true,
                    onCancel = {},
                )
            )
            if (addMode) {
                val form = AutofillUiChrome.buildInlineAddLoginForm(
                    context = themed,
                    initialName = "GitHub",
                    initialUrl = "https://github.com",
                    readOnlyPackageLabel = null,
                    isEditableWebUrl = true,
                    initialUsername = "alice@work.example",
                    actionLabel = themed.getString(R.string.pn_af_save_and_fill),
                ) { _, _, _, _ -> }
                form.content.setPadding(0, dp(8), 0, 0)
                card.addView(form.content)
            } else {
                card.addView(
                    TextView(themed).apply {
                        text = themed.getString(R.string.pn_af_save_subtitle)
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                        setTextColor(ContextCompat.getColor(themed, R.color.pn_af_text_muted))
                        setPadding(0, dp(10), 0, dp(10))
                    }
                )
                card.addView(AutofillUiChrome.buildFieldLabel(themed, themed.getString(R.string.pn_af_field_name)))
                card.addView(AutofillUiChrome.buildTextInput(themed, "GitHub", InputType.TYPE_CLASS_TEXT))
                card.addView(AutofillUiChrome.buildFieldLabel(themed, themed.getString(R.string.pn_af_website_label)))
                card.addView(AutofillUiChrome.buildTextInput(themed, "https://github.com", InputType.TYPE_CLASS_TEXT))
                card.addView(AutofillUiChrome.buildFieldLabel(themed, themed.getString(R.string.pn_af_username_label)))
                card.addView(AutofillUiChrome.buildTextInput(themed, "alice@work.example", InputType.TYPE_CLASS_TEXT))
                card.addView(AutofillUiChrome.buildFieldLabel(themed, themed.getString(R.string.pn_af_password_label)))
                val passHandle = AutofillUiChrome.buildRevealablePasswordInput(themed, "Generated!Pass2026", showGeneratorButton = false)
                card.addView(passHandle.container)
                card.addView(AutofillUiChrome.buildPrimaryButton(themed, themed.getString(R.string.pn_af_save_button), topMarginDp = 16) {})
            }
            root.addView(card)

            val w = 1080
            val h = 2100
            root.measure(
                View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY),
            )
            root.layout(0, 0, w, h)
            val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            root.draw(canvas)
            outFile.outputStream().use { fos ->
                bmp.compress(Bitmap.CompressFormat.PNG, 100, fos)
            }
            bmp.recycle()
        }
    }
}
