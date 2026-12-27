package app.privacynotes.phoneautofill

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test
import java.nio.file.Files

class FillStoreReadTest {
    @Test
    fun phoneDomainsIncludePublicPrivateAndExceptionRules() {
        for (suffix in listOf("storage.googleapis.com", "ondigitalocean.app", "s3.us-east-1.amazonaws.com", "co.at", "gov.it", "gc.ca")) {
            fun login(tenant: String) = FillLoginEntry(
                item = tenant, name = tenant, username = "", password = "", pinned = false,
                totp = "", urls = listOf("https://mail.$tenant.$suffix")
            )
            val own = login("alice")
            val rows = listOf(login("bob"), own)
            assertEquals(listOf(own), SiteMatcher.matchLogins(rows, "https://auth.alice.$suffix"))
            assertFalse(CredManVerifier.rpIdMatchesBrowserHost(suffix, "auth.alice.$suffix"))
        }
        assertEquals("sample.k12.ak.us", SiteMatcher.registrableDomain("a.sample.k12.ak.us"))
        assertEquals("sample.readthedocs.io", SiteMatcher.registrableDomain("a.sample.readthedocs.io"))
        assertEquals("sample.b.ck", SiteMatcher.registrableDomain("a.sample.b.ck"))
        assertEquals("www.ck", SiteMatcher.registrableDomain("a.www.ck"))
        assertFalse(CredManVerifier.rpIdMatchesBrowserHost("readthedocs.io", "sample.readthedocs.io"))
    }

    @Test
    fun loginLabelsNameTheSavedHostOnlyForNonExactWebMatches() {
        val entry = FillLoginEntry(
            item = "one", name = "Work", username = "alice", password = "pw", pinned = false,
            totp = "", urls = listOf("https://auth.company.example/login"),
        )
        val billing = "billing.company.example"
        fun label(login: FillLoginEntry, host: String?) = loginDisplayLabel(login, "Fallback", host)
        assertEquals("auth.company.example - Work", label(entry, billing))
        assertEquals("Work", label(entry, "auth.company.example"))
        assertEquals("Work", label(entry.copy(urls = entry.urls + "https://$billing/login"), billing))
        assertEquals("Work", label(entry, null))
        assertEquals("auth.company.example", label(entry.copy(name = "auth.company.example"), billing))
        assertEquals("auth.company.example", loginDisplayLabel(entry.copy(name = ""), billing, billing))
        assertEquals("Fallback", label(entry.copy(name = ""), null))
    }

    @Test
    fun credManTileUsesTheSavedHostForAnUnnamedSiblingLogin() {
        val entry = FillLoginEntry(
            item = "one", name = " ", username = "alice", password = "pw", pinned = false,
            totp = "", urls = listOf("https://auth.company.example/login"),
        )
        val billing = "billing.company.example"
        val hint = SiteMatcher.nonExactSavedHost(entry, billing)
        assertEquals("auth.company.example", loginTileTitle(entry, billing, hint, true, "PrivacyNotes"))
        assertEquals("Work", loginTileTitle(entry.copy(name = "Work"), billing, hint, true, "PrivacyNotes"))
        assertEquals(billing, loginTileTitle(entry.copy(urls = emptyList()), billing, null, true, "PrivacyNotes"))
    }

    @Test
    fun credManAllLoginsUsesTheSavedSiteOrAppTitleForUnnamedEntries() {
        val app = "androidapp://app.saved"
        val entry = FillLoginEntry(
            item = "other", name = " ", username = "alice", password = "pw", pinned = false,
            totp = "", urls = listOf(app, "https://saved.example/login"),
        )
        fun title(login: FillLoginEntry) = loginTileTitle(login, "requesting.app", null, false, "PrivacyNotes")
        assertEquals("saved.example", title(entry))
        assertEquals(app, title(entry.copy(urls = listOf(app))))
        assertEquals("PrivacyNotes", title(entry.copy(urls = emptyList())))
    }

    @Test
    fun unicodeWebAuthoritiesMatchAsciiWithoutMergingTenantsOrAmbiguousMappings() {
        val unicode = "https://MÜNCHEN.de:443/login"
        val ascii = "xn--mnchen-3ya.de"
        fun login(url: String) = FillLoginEntry(
            item = url, name = "", username = "", password = "pw", pinned = false, totp = "", urls = listOf(url),
        )
        for ((saved, target) in listOf(unicode to ascii, ascii to unicode)) {
            assertEquals(listOf(login(saved)), SiteMatcher.matchExactHost(listOf(login(saved)), target))
        }
        val own = login("auth.münchen.de")
        assertEquals(listOf(own), SiteMatcher.matchLogins(listOf(own), "billing.$ascii"))
        assertEquals(emptyList<FillLoginEntry>(), SiteMatcher.matchLogins(listOf(login("münchen.github.io")), "other.github.io"))
        assertEquals(ascii, SiteMatcher.matchableHost("MÜNCHEN.de."))
        assertEquals("127.0.0.1", SiteMatcher.matchableHost("http://127.0.0.1:8080/"))
        assertEquals("[::1]", SiteMatcher.matchableHost("https://[::1]/"))
        for (bad in listOf("ftp://münchen.de", "https://user@münchen.de", "münchen.de:65536", "münchen.de:bad", "straße.de")) {
            assertEquals(bad, null, SiteMatcher.matchableHost(bad))
        }
        assertEquals(emptyList<FillLoginEntry>(), SiteMatcher.matchLogins(listOf(login("straße.de")), "strasse.de"))
    }

    @Test
    fun nonExactSavedHostSurfacesSubdomainAndCrossSiteHostsOnly() {
        val multi = FillLoginEntry(
            item = "1",
            name = "Work SSO",
            username = "alice@company.example",
            password = "pw",
            pinned = false,
            totp = "",
            urls = listOf("https://other.net/login", "https://auth.company.example/signin"),
        )
        assertEquals(null, SiteMatcher.nonExactSavedHost(multi, "https://auth.company.example/login"))
        assertEquals("auth.company.example", SiteMatcher.nonExactSavedHost(multi, "https://billing.company.example/login"))
        assertEquals("other.net", SiteMatcher.nonExactSavedHost(multi, "https://unrelated.org"))
        assertEquals(null, SiteMatcher.nonExactSavedHost(multi, null))

        val appOnly = multi.copy(urls = listOf("androidapp://com.example.app#sha256:" + "0".repeat(64)))
        assertEquals(null, SiteMatcher.nonExactSavedHost(appOnly, "https://billing.company.example"))
    }

    @Test
    fun metadataAndWrapsUseBoundedReads() {
        val dir = Files.createTempDirectory("phone-read").toFile()
        try {
            val store = FillStore(dir, InMemoryFillKeystore())
            val meta = FillMeta(account = "a".repeat(64), secretKind = "passcode")
            val json = meta.toJson().toString()
            val wrap = SecretWrapEnvelope(
                account = meta.account!!, secretKind = "passcode", iterations = 600_000,
                pbkdf2Salt = PnBase64.encode(ByteArray(24)), hkdfSalt = PnBase64.encode(ByteArray(32)),
                nonce = PnBase64.encode(ByteArray(12)), ct = PnBase64.encode(ByteArray(48)),
            )
            for (size in listOf(65536, 65537)) {
                store.secretWrapFile.writeText(wrap.toJson().toString().padEnd(size))
                assertEquals(if (size == 65536) wrap else null, store.readSecretWrap())
                store.appWrapFile.writeText("{}".padEnd(size))
                assertEquals(size == 65536, store.readAppWrapJson() != null)
                store.metaFile.writeText(json.padEnd(size))
                assertEquals(if (size == 65536) meta else null, store.readMeta())
            }
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun secretWrapWorkIsBounded() {
        assertThrows(IllegalArgumentException::class.java) {
            FillCrypto.deriveFillSecretWrapKey("sample", ByteArray(16), ByteArray(32), ByteArray(32), 10_000_001)
        }
    }

    @Test
    fun challengeMustBeNonemptyText() {
        for (json in listOf(JSONObject(), JSONObject().put("challenge", JSONObject.NULL), JSONObject().put("challenge", ""))) {
            assertEquals(null, CredManVerifier.challenge(json))
        }
        assertArrayEquals(byteArrayOf(1), CredManVerifier.challenge(JSONObject().put("challenge", "AQ")))
    }

    @Test
    fun nativeClientDataRequiresChallengeAndMatchingOrigin() {
        val origin = "https://login.example.org"
        fun create(site: String, challenge: ByteArray) = PasskeyAuthenticator.createPasskey(
            "example.org", byteArrayOf(1), "sample", "Sample", origin = site, challenge = challenge,
        )
        val challenge = byteArrayOf(1)
        val row = create(origin, challenge).passkey
        for ((site, bytes) in listOf(origin to byteArrayOf(), "https://example.net" to challenge)) {
            assertThrows(IllegalArgumentException::class.java) { create(site, bytes) }
            assertThrows(IllegalArgumentException::class.java) {
                PasskeyAuthenticator.assertPasskey(row, origin = site, challenge = bytes)
            }
        }
        assertThrows(IllegalArgumentException::class.java) {
            create("android:apk-key-hash:AQ", challenge)
        }
        val apk = "android:apk-key-hash:" + PnBase64.encodeUrl(ByteArray(32))
        val upper = row.copy(rpId = "EXAMPLE.ORG")
        val result = PasskeyAuthenticator.assertPasskey(upper, origin = apk, challenge = challenge)
        assertArrayEquals(PasskeyAuthenticator.sha256("example.org".toByteArray()), result.authData.copyOf(32))
    }

    @Test
    fun phoneCopyRequiresAes256AndTwelveByteNonce() {
        val empty = ByteArray(0)
        for ((key, nonce) in listOf(ByteArray(16) to ByteArray(12), ByteArray(32) to ByteArray(16))) {
            assertThrows(IllegalArgumentException::class.java) { FillCrypto.aesGcmEncrypt(key, nonce, empty, empty) }
            assertThrows(IllegalArgumentException::class.java) { FillCrypto.aesGcmDecrypt(key, nonce, ByteArray(16), empty) }
        }
    }

    @Test
    fun totpDiagnosticsOmitSeed() {
        val params = TotpGenerator.parse("JBSWY3DPEHPK3PXP")!!
        assertFalse(params.toString().contains(params.secret.contentToString()))
        val bytes = TotpGenerator.withParams("JBSWY3DPEHPK3PXP") { it.secret }!!
        assertArrayEquals(ByteArray(bytes.size), bytes)
    }
}
