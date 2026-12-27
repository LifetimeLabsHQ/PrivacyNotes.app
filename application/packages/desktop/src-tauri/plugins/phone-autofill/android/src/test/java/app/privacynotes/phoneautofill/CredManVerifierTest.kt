package app.privacynotes.phoneautofill

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CredManVerifierTest {
    @Test
    fun aHostedTenantCannotShareAnRpWithItsHostingSuffix() {
        val tenant = "tenant.blob.core.windows.net"
        for (parent in listOf("blob.core.windows.net", "core.windows.net", "windows.net")) {
            assertFalse(CredManVerifier.rpIdMatchesBrowserHost(parent, tenant))
        }
        assertTrue(CredManVerifier.rpIdMatchesBrowserHost(tenant, "auth.$tenant"))
    }

    @Test
    fun browserOriginAndRpIdValidation() {
        assertEquals("github.com", CredManVerifier.isValidBrowserOrigin("https://github.com"))
        assertEquals("login.github.com", CredManVerifier.isValidBrowserOrigin("https://login.github.com:443"))
        assertEquals("localhost", CredManVerifier.isValidBrowserOrigin("http://localhost:8080"))
        assertNull(CredManVerifier.isValidBrowserOrigin("http://github.com"))
        assertNull(CredManVerifier.isValidBrowserOrigin("javascript:alert(1)"))

        assertTrue(CredManVerifier.rpIdMatchesBrowserHost("github.com", "github.com"))
        assertTrue(CredManVerifier.rpIdMatchesBrowserHost("github.com", "gist.github.com"))
        assertTrue(CredManVerifier.rpIdMatchesBrowserHost("nintendo.com", "accounts.nintendo.com"))
        assertTrue(CredManVerifier.rpIdMatchesBrowserHost("accounts.nintendo.com", "accounts.nintendo.com"))
        assertFalse(CredManVerifier.rpIdMatchesBrowserHost("accounts.nintendo.com", "nintendo.com"))
        assertFalse(CredManVerifier.rpIdMatchesBrowserHost("evil.com", "github.com"))
        assertFalse(CredManVerifier.rpIdMatchesBrowserHost("github.com", "evil-github.com"))
        assertFalse(CredManVerifier.rpIdMatchesBrowserHost("co.uk", "mail.example.co.uk"))
        assertFalse(CredManVerifier.rpIdMatchesBrowserHost("com", "github.com"))
        // Private hosting suffixes must not be claimable as RP IDs
        assertFalse(CredManVerifier.rpIdMatchesBrowserHost("github.io", "alice.github.io"))
        assertFalse(CredManVerifier.rpIdMatchesBrowserHost("ngrok-free.app", "demo.ngrok-free.app"))
        assertFalse(CredManVerifier.rpIdMatchesBrowserHost("a.run.app", "svc.a.run.app"))
        assertTrue(CredManVerifier.rpIdMatchesBrowserHost("alice.github.io", "alice.github.io"))
    }

    @Test
    fun originResolutionNeverFallsBackToNativeApkWhenPopulatedAndRejectsNativeClientDataHash() {
        // Privileged browser with valid allowlisted origin
        val okBrowser = CredManVerifier.resolveOriginMode(isOriginPopulated = true, privilegedOrigin = "https://github.com")
        assertTrue(okBrowser is OriginResolution.Browser)
        assertEquals("github.com", (okBrowser as OriginResolution.Browser).host)

        // Populated origin that fails allowlist or scheme MUST be rejected, never downgraded to NativeApk
        assertEquals(OriginResolution.Reject, CredManVerifier.resolveOriginMode(isOriginPopulated = true, privilegedOrigin = null))
        assertEquals(OriginResolution.Reject, CredManVerifier.resolveOriginMode(isOriginPopulated = true, privilegedOrigin = ""))
        assertEquals(OriginResolution.Reject, CredManVerifier.resolveOriginMode(isOriginPopulated = true, privilegedOrigin = "http://github.com"))

        // Unpopulated origin -> native APK mode
        assertEquals(OriginResolution.NativeApk, CredManVerifier.resolveOriginMode(isOriginPopulated = false, privilegedOrigin = null))

        val nativeCaller = VerifiedCallerOrigin(
            origin = "android:apk-key-hash:abc",
            host = null,
            isNativeApk = true,
            apkKeyHash = "android:apk-key-hash:abc",
            certSha256Hex = "01".repeat(32),
        )
        val browserCaller = VerifiedCallerOrigin(
            origin = "https://github.com",
            host = "github.com",
            isNativeApk = false,
            apkKeyHash = null,
            certSha256Hex = null,
        )
        assertTrue(CredManVerifier.canAcceptClientDataHash(nativeCaller, null))
        assertFalse(CredManVerifier.canAcceptClientDataHash(nativeCaller, ByteArray(32) { 1 }))
        assertTrue(CredManVerifier.canAcceptClientDataHash(browserCaller, ByteArray(32) { 1 }))
        assertFalse(CredManVerifier.canAcceptClientDataHash(browserCaller, ByteArray(16) { 1 }))
    }

    @Test
    fun nativeApkBindingAndStrictPrfRefusal() {
        val certBytes = ByteArray(64) { (it + 7).toByte() }
        val (apkHash, certHex) = CredManVerifier.apkKeyHashFromCert(certBytes)
        assertTrue(apkHash.startsWith("android:apk-key-hash:"))
        assertEquals(64, certHex.length)

        val boundByHash = FillLoginEntry(
            item = "11111111-1111-4111-8111-111111111111",
            name = "App",
            pinned = false,
            username = "a@b.c",
            password = "",
            totp = "",
            urls = listOf(apkHash),
            passkeys = emptyList(),
        )
        val boundByPkgCert = boundByHash.copy(
            urls = listOf("androidapp://com.example.app#sha256:$certHex"),
        )
        val unbound = boundByHash.copy(
            urls = listOf("https://example.com", "androidapp://com.example.app"),
        )
        assertTrue(CredManVerifier.loginMatchesNativeApk(boundByHash, "com.example.app", apkHash, certHex))
        assertTrue(CredManVerifier.loginMatchesNativeApk(boundByPkgCert, "com.example.app", apkHash, certHex))
        assertFalse(CredManVerifier.loginMatchesNativeApk(unbound, "com.example.app", apkHash, certHex))

        // Trap 9: extensions.prf MUST be parsed for verified browsers, ALWAYS refused for native APKs
        val prfReq = JSONObject().put(
            "extensions",
            JSONObject().put(
                "prf",
                JSONObject().put(
                    "eval",
                    JSONObject()
                        .put("first", PnBase64.encodeUrl(ByteArray(32) { 1 }))
                        .put("second", PnBase64.encodeUrl(ByteArray(32) { 2 })),
                ),
            ),
        )
        val (browserRequested, browserEval) = CredManVerifier.extractPrfRequest(prfReq, null, isNativeApk = false)
        assertTrue(browserRequested)
        assertEquals(32, browserEval!!.first.size)
        assertEquals(32, browserEval.second!!.size)

        val (nativeRequested, nativeEval) = CredManVerifier.extractPrfRequest(prfReq, null, isNativeApk = true)
        assertFalse(nativeRequested)
        assertNull(nativeEval)

        val allowReq = JSONObject().put(
            "allowCredentials",
            JSONArray().put(JSONObject().put("id", "cred-1")).put(JSONObject().put("id", "cred-2")),
        )
        assertEquals(setOf("cred-1", "cred-2"), CredManVerifier.parseAllowCredentialIds(allowReq))
    }

    @Test
    fun appBoundLoginsStayWithTheirApp() {
        fun entry(vararg urls: String) = FillLoginEntry(
            item = "33333333-3333-4333-8333-333333333333",
            name = "x",
            pinned = false,
            username = "u",
            password = "",
            totp = "",
            urls = urls.toList(),
        )
        val apkHash = "android:apk-key-hash:" + "A".repeat(43)
        val certApp = "androidapp://com.example.app#sha256:" + "0".repeat(64)
        assertTrue(CredManVerifier.isAppBoundLogin(entry(apkHash)))
        assertTrue(CredManVerifier.isAppBoundLogin(entry("", certApp)))
        assertFalse(CredManVerifier.isAppBoundLogin(entry(apkHash, "https://google.com")))
        assertFalse(CredManVerifier.isAppBoundLogin(entry(apkHash, "google.com")))
        assertFalse(CredManVerifier.isAppBoundLogin(entry()))
        assertFalse(CredManVerifier.isAppBoundLogin(entry("androidapp://com.example")))
    }
}
