package app.privacynotes.phoneautofill

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.nio.charset.StandardCharsets

/** The Android Credential Exchange document against the known answers the web
 *  export is checked against too (`tools/fixtures/cxf-login-kat.json`). */
class CxfBuilderTest {
    private fun loadKat(): JSONObject {
        var dir = File(System.getProperty("user.dir") ?: ".").absoluteFile
        repeat(10) {
            val candidate = File(dir, "tools/fixtures/cxf-login-kat.json")
            if (candidate.isFile) return JSONObject(candidate.readText(StandardCharsets.UTF_8))
            dir = dir.parentFile ?: return@repeat
        }
        throw IllegalStateException("could not locate tools/fixtures/cxf-login-kat.json from ${System.getProperty("user.dir")}")
    }

    /** JSON as plain Kotlin values, every whole number as a Long, so two
     *  documents compare by value and a failure prints a readable diff. */
    private fun canon(v: Any?): Any? = when (v) {
        is JSONObject -> v.keys().asSequence().sorted().associateWith { canon(v.get(it)) }
        is JSONArray -> (0 until v.length()).map { canon(v.get(it)) }
        is Int -> v.toLong()
        is Long -> v
        is Number -> if (v.toDouble() % 1.0 == 0.0) v.toLong() else v.toDouble()
        JSONObject.NULL -> null
        else -> v
    }

    private fun entry(
        urls: List<String> = emptyList(),
        totp: String = "",
        username: String = "u",
        password: String = "p",
    ) = FillLoginEntry(
        item = "00000000-0000-4000-8000-000000000999",
        name = "Edge",
        pinned = false,
        username = username,
        password = password,
        totp = totp,
        urls = urls,
    )

    @Test
    fun nativeRegistrationKeepsBothAppIdentifiers() {
        val (hash, cert) = CredManVerifier.apkKeyHashFromCert(byteArrayOf(1, 2, 3))
        val caller = VerifiedCallerOrigin(hash, null, true, hash, cert)
        assertEquals(listOf(hash, "androidapp://app.example#sha256:$cert"), caller.appBindings("app.example"))
        assertTrue(VerifiedCallerOrigin("https://example.org", "example.org", false, null, null).appBindings("browser").isEmpty())
    }

    private fun loginWithPasskey(): FillLoginEntry {
        val rows = loadKat().getJSONArray("entries")
        return (0 until rows.length()).map { FillLoginEntry.fromJson(rows.getJSONObject(it)) }.first { it.passkeys.isNotEmpty() }
    }

    @Test
    fun nativeLoginTransfersWithThePinnedPackageAndNoWebScope() {
        val (hash, cert) = CredManVerifier.apkKeyHashFromCert(byteArrayOf(1, 2, 3))
        val login = loginWithPasskey().copy(urls = listOf(hash, "androidapp://app.example#sha256:$cert"), username = "user")
        val item = CxfBuilder.build(listOf(login), 1L, "a").getJSONArray("accounts").getJSONObject(0)
            .getJSONArray("items").getJSONObject(0)
        val scope = item.getJSONObject("scope")
        assertEquals(0, scope.getJSONArray("urls").length())
        val apps = scope.getJSONArray("androidApps")
        assertEquals(1, apps.length())
        val app = apps.getJSONObject(0)
        assertEquals("app.example", app.getString("bundleId"))
        val certificate = app.getJSONObject("certificate")
        assertEquals("sha256", certificate.getString("hashAlg"))
        assertEquals(hash.removePrefix("android:apk-key-hash:"), certificate.getString("fingerprint"))
        val credentials = item.getJSONArray("credentials")
        assertTrue((0 until credentials.length()).none { credentials.getJSONObject(it).getString("type") == "passkey" })
    }

    @Test
    fun certificateCaseDoesNotChangeTheTransfer() {
        val source = loginWithPasskey().copy(username = "user")
        fun transfer(pin: String, web: Boolean): Any? {
            val urls = listOf("androidapp://app.Example#sha256:$pin") + if (web) listOf("https://example.org") else emptyList()
            return canon(CxfBuilder.build(listOf(source.copy(urls = urls)), 1L, "a"))
        }
        for (web in listOf(false, true)) {
            val expected = transfer("ab".repeat(32), web)
            assertTrue(expected == transfer("AB".repeat(32), web))
            assertTrue(expected == transfer("Ab".repeat(32), web))
        }
    }

    @Test
    fun appOnlyPasskeysStayLocalWhileOtherCredentialsAndMixedLoginsTransfer() {
        val source = loginWithPasskey()
        fun types(urls: List<String>): List<String> {
            val login = source.copy(urls = urls, username = "user")
            val creds = CxfBuilder.build(listOf(login), 1L, "a").getJSONArray("accounts").getJSONObject(0)
                .getJSONArray("items").getJSONObject(0).getJSONArray("credentials")
            return (0 until creds.length()).map { creds.getJSONObject(it).getString("type") }
        }
        for (binding in listOf("android:apk-key-hash:" + "a".repeat(43), "androidapp://app.example#sha256:" + "ab".repeat(32))) {
            val app = types(listOf(binding))
            assertTrue("basic-auth" in app && "passkey" !in app)
            assertTrue("passkey" in types(listOf(binding, "https://example.org")))
        }
    }

    @Test
    fun matchesTheSharedKnownAnswers() {
        val kat = loadKat()
        val arr = kat.getJSONArray("entries")
        val entries = (0 until arr.length()).map { FillLoginEntry.fromJson(arr.getJSONObject(it)) }
        val built = CxfBuilder.build(entries, kat.getLong("now"), kat.getString("accountId"))
        assertEquals(canon(kat.getJSONObject("expected")), canon(built))
        // The encoded text parses back to the same document.
        val text = CxfBuilder.encode(entries, kat.getLong("now"), kat.getString("accountId"))
        assertEquals(canon(kat.getJSONObject("expected")), canon(JSONObject(text)))
    }

    @Test
    fun aWebsiteThatDoesNotParseBecomesACustomField() {
        val item = CxfBuilder.build(listOf(entry(urls = listOf("not a url", "android:apk-key-hash:abc", "example.org"))), 1L, "a")
            .getJSONArray("accounts").getJSONObject(0).getJSONArray("items").getJSONObject(0)
        assertEquals(listOf("https://example.org"), canon(item.getJSONObject("scope").getJSONArray("urls")))
        val creds = item.getJSONArray("credentials")
        val custom = creds.getJSONObject(creds.length() - 1)
        assertEquals("custom-fields", custom.getString("type"))
        val fields = canon(custom.getJSONArray("fields"))
        assertEquals(
            listOf(
                mapOf("fieldType" to "string", "label" to "Website", "value" to "not a url"),
                mapOf("fieldType" to "string", "label" to "Website", "value" to "android:apk-key-hash:abc"),
            ),
            fields,
        )
    }

    @Test
    fun anIpAddressGetsHttpAndAnUncertifiedAppKeepsItsName() {
        val scope = CxfBuilder.build(listOf(entry(urls = listOf("192.168.1.1:8080", "androidapp://com.example.app"))), 1L, "a")
            .getJSONArray("accounts").getJSONObject(0).getJSONArray("items").getJSONObject(0).getJSONObject("scope")
        assertEquals(listOf("http://192.168.1.1:8080"), canon(scope.getJSONArray("urls")))
        assertEquals(listOf(mapOf("bundleId" to "com.example.app")), canon(scope.getJSONArray("androidApps")))
    }

    @Test
    fun aKeyThatIsNotTotpGoesOutHidden() {
        val creds = CxfBuilder.build(listOf(entry(totp = "otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP")), 1L, "a")
            .getJSONArray("accounts").getJSONObject(0).getJSONArray("items").getJSONObject(0).getJSONArray("credentials")
        assertEquals("basic-auth", creds.getJSONObject(0).getString("type"))
        val field = creds.getJSONObject(1).getJSONArray("fields").getJSONObject(0)
        assertEquals("concealed-string", field.getString("fieldType"))
        assertEquals("Authenticator key", field.getString("label"))
    }

    @Test
    fun base32IsUpperCaseWithoutPadding() {
        assertEquals("", TotpGenerator.encodeBase32(ByteArray(0)))
        assertEquals("MY", TotpGenerator.encodeBase32("f".toByteArray()))
        assertEquals("MZXW6YTBOI", TotpGenerator.encodeBase32("foobar".toByteArray()))
        val secret = TotpGenerator.decodeBase32("JBSWY3DPEHPK3PXP")!!
        assertEquals("JBSWY3DPEHPK3PXP", TotpGenerator.encodeBase32(secret))
    }

    @Test
    fun ids() {
        assertEquals("AAAAAAAAQACAAAAAAAABAQ", CxfBuilder.idOf("00000000-0000-4000-8000-000000000101"))
        // Not a lower-case UUID: the id's own text.
        assertEquals(PnBase64.encodeUrl("ABC".toByteArray()), CxfBuilder.idOf("ABC"))
        assertNull(CxfBuilder.webUrl("https://exa mple.com"))
    }

    @Test
    fun aWebsiteGoesOutAsTheWebExportWritesIt() {
        // As the web export's `new URL(...).href` writes it: punycode host, UTF-8 path.
        assertEquals("https://xn--mnchen-3ya.de/", CxfBuilder.webUrl("https://münchen.de"))
        assertEquals("https://example.com/%C3%BCber", CxfBuilder.webUrl("https://example.com/über"))
        assertEquals("https://example.com/%C3%BC?q=it%27s#%60x%60", CxfBuilder.webUrl("https://example.com/ü?q=it's#`x`"))
        assertEquals("https://xn--mnchen-3ya.de/%C3%84%7B%7D", CxfBuilder.webUrl("https://MÜNCHEN.de/Ä{}"))
        assertEquals("https://xn--mnchen-3ya.de/x", CxfBuilder.webUrl("münchen.de:443/x"))
        assertEquals("http://xn--mnchen-3ya.de/", CxfBuilder.webUrl("http://münchen.de:80"))
        assertEquals("https://[::1]:8443/%C3%BCber", CxfBuilder.webUrl("https://[::1]:8443/über"))
        assertEquals("https://example.com/a%20b", CxfBuilder.webUrl("https://example.com/a b"))
        // Already ASCII: as typed, an escape never escaped twice.
        assertEquals("https://example.com/a%20b", CxfBuilder.webUrl("https://example.com/a%20b"))
        assertEquals("https://[::1]:8443/login", CxfBuilder.webUrl("https://[::1]:8443/login"))
        // A host IDNA 2003 would map to another domain, another scheme, user
        // info, a port that is none, or a host that is no domain: not a URL here.
        assertNull(CxfBuilder.webUrl("https://straße.de"))
        assertNull(CxfBuilder.webUrl("ftp://münchen.de"))
        assertNull(CxfBuilder.webUrl("https://me@münchen.de"))
        assertNull(CxfBuilder.webUrl("https://münchen.de:99999"))
        assertNull(CxfBuilder.webUrl("https://münchen de"))
        assertNull(CxfBuilder.webUrl("https://[zz]/über"))
    }

    @Test
    fun plainAsciiAndAccentedAddressesPassTheSameChecks() {
        // A port past 65535 is no port, typed in ASCII or not.
        assertNull(CxfBuilder.webUrl("https://example.com:99999"))
        assertNull(CxfBuilder.webUrl("https://example.com:99999/über"))
        assertEquals("https://example.com:65535/x", CxfBuilder.webUrl("https://example.com:65535/x"))
        // Another scheme and user info go out as a custom field either way.
        for (raw in listOf("ftp://example.com", "ftp://example.com/ü", "https://me@example.com", "https://me@example.com/ü", "myapp://open")) {
            assertNull(raw, CxfBuilder.webUrl(raw))
        }
        // An underscore is a host character in RFC 3986, as the web export reads it.
        assertEquals("https://my_host.example", CxfBuilder.webUrl("https://my_host.example"))
        assertEquals("https://my_host.example/%C3%BC", CxfBuilder.webUrl("https://my_host.example/ü"))
        // A host a URL decoder refuses.
        assertNull(CxfBuilder.webUrl("https://ex{ample.com/path"))
        assertNull(CxfBuilder.webUrl("https://ex\"ample.com/path"))
    }

    @Test
    fun anImporterThatAsksForNoCustomFieldsStillGetsAnAccentedWebsite() {
        val types = setOf("basic-auth", "passkey", "totp")
        val urls = listOf("https://münchen.de", "https://example.com/über", "https://example.com/a%20b", "https://[::1]:8443/login")
        val item = CxfBuilder.build(listOf(entry(urls = urls)), 1L, "a", types)
            .getJSONArray("accounts").getJSONObject(0).getJSONArray("items").getJSONObject(0)
        assertEquals(
            listOf("https://xn--mnchen-3ya.de/", "https://example.com/%C3%BCber", "https://example.com/a%20b", "https://[::1]:8443/login"),
            canon(item.getJSONObject("scope").getJSONArray("urls")),
        )
        assertEquals(listOf("basic-auth"), canon(item.getJSONArray("credentials")).let { list -> (list as List<*>).map { (it as Map<*, *>)["type"] } })
    }

    @Test
    fun aCertificateDigestReadsInEitherCase() {
        val lower = "androidapp://com.example.app#sha256:" + "ab".repeat(32)
        val upper = "androidapp://com.example.app#sha256:" + "AB".repeat(32)
        fun apps(url: String) = canon(
            CxfBuilder.build(listOf(entry(urls = listOf(url))), 1L, "a")
                .getJSONArray("accounts").getJSONObject(0).getJSONArray("items").getJSONObject(0)
                .getJSONObject("scope").getJSONArray("androidApps"),
        )
        assertEquals(apps(lower), apps(upper))
        assertEquals("q6urq6urq6urq6urq6urq6urq6urq6urq6urq6urq6s", ((apps(upper) as List<*>)[0] as Map<*, *>).let { (it["certificate"] as Map<*, *>)["fingerprint"] })
    }

    @Test
    fun aStrayPercentInAKeyStaysTextAsTheWebReadsIt() {
        assertEquals(mapOf("secret" to "JBSWY3DPEHPK3PXP", "issuer" to "%zz"), TotpGenerator.parseQuery("secret=JBSWY3DPEHPK3PXP&issuer=%zz"))
        assertEquals(mapOf("issuer" to "%"), TotpGenerator.parseQuery("issuer=%"))
        assertEquals(mapOf("issuer" to "100% a b"), TotpGenerator.parseQuery("issuer=100%25%20a+b"))
        assertEquals(mapOf("issuer" to "a b"), TotpGenerator.parseQuery("Issuer=a%20b"))
        val stray = "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&issuer=%zz"
        assertEquals("JBSWY3DPEHPK3PXP", TotpGenerator.encodeBase32(TotpGenerator.parse(stray)!!.secret))
        val text = CxfBuilder.encode(listOf(entry(totp = stray)), 1L, "a")
        val creds = JSONObject(text).getJSONArray("accounts").getJSONObject(0).getJSONArray("items").getJSONObject(0).getJSONArray("credentials")
        assertEquals(2, creds.length())
        assertEquals(
            mapOf("type" to "totp", "secret" to "JBSWY3DPEHPK3PXP", "period" to 30L, "digits" to 6L, "algorithm" to "sha1", "username" to "x", "issuer" to "%zz"),
            canon(creds.getJSONObject(1)),
        )
    }

    @Test
    fun aKeyThatDoesNotReadDemotesThatKeyAndNothingElse() {
        val bad = listOf("100% not a key", "otpauth://totp/x?secret=%zz")
        val text = CxfBuilder.encode(bad.map { entry(totp = it) } + entry(totp = "JBSWY3DPEHPK3PXP"), 1L, "a")
        val items = JSONObject(text).getJSONArray("accounts").getJSONObject(0).getJSONArray("items")
        for ((i, value) in bad.withIndex()) {
            val creds = items.getJSONObject(i).getJSONArray("credentials")
            assertEquals("custom-fields", creds.getJSONObject(1).getString("type"))
            assertEquals(
                listOf(mapOf("fieldType" to "concealed-string", "label" to "Authenticator key", "value" to value)),
                canon(creds.getJSONObject(1).getJSONArray("fields")),
            )
        }
        // The other login's key still goes out as a TOTP credential.
        assertEquals("totp", items.getJSONObject(2).getJSONArray("credentials").getJSONObject(1).getString("type"))
    }

    @Test
    fun aKeyThatDoesNotReadStaysHomeWhenTheImporterAskedForNoTotp() {
        fun types(entry: FillLoginEntry, types: Set<String>) = canon(
            CxfBuilder.build(listOf(entry), 1L, "a", types)
                .getJSONArray("accounts").getJSONObject(0).getJSONArray("items").getJSONObject(0).getJSONArray("credentials"),
        ).let { list -> (list as List<*>).map { (it as Map<*, *>)["type"] } }
        val bad = entry(totp = "not a key")
        assertEquals(listOf("basic-auth"), types(bad, setOf("basic-auth", "custom-fields")))
        assertEquals(listOf("basic-auth", "custom-fields"), types(bad, setOf("basic-auth", "totp", "custom-fields")))
        // A website that does not fit still goes out to an importer that asked for custom fields.
        assertEquals(listOf("basic-auth", "custom-fields"), types(entry(urls = listOf("not a url"), totp = "not a key"), setOf("basic-auth", "custom-fields")))
    }

    @Test
    fun refusesADocumentOverTheCap() {
        val huge = "x".repeat(CxfBuilder.MAX_CXF_JSON_BYTES)
        try {
            CxfBuilder.encode(listOf(entry(password = huge)), 1L, "a")
            fail("expected TooLargeException")
        } catch (e: CxfBuilder.TooLargeException) {
            assertTrue(e.message!!.contains("8 MiB"))
        }
    }
}
