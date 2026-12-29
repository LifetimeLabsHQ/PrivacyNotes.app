package app.privacynotes.phoneautofill

import android.content.pm.ApplicationInfo
import android.view.View
import app.privacynotes.phoneautofill.FillPasswordGenerator.Options
import app.privacynotes.phoneautofill.FillVaultGenerator as Gen
import app.privacynotes.phoneautofill.ParsedFieldKind as Kind
import app.privacynotes.phoneautofill.VaultGeneratorContract as Contract
import com.google.crypto.tink.subtle.X25519
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import kotlin.math.log2

class FillVaultGeneratorTest {
    private val account = "ab".repeat(32)
    private val key = FillCrypto.randomBytes(32)
    private val custom = listOf(
        FillCustomField("text", "Project", "South"),
        FillCustomField("hidden", "Token", "private"),
        FillCustomField("question", "First pet?", "cat"),
    )
    private val login = FillLoginEntry(
        item = "11111111-1111-4111-8111-111111111111", name = "Example", pinned = true,
        username = "user", password = "sample", totp = "", urls = listOf("https://example.org/", "androidapp://example"),
        extrasV = 1, notes = "two\nlines", fields = custom, signIn = "google", expires = "2030-01-02",
    )
    private val card = FillCardEntry(item = "card", name = "Personal", pinned = false, holder = "A Test",
        number = "4242 4242 4242 4242", expMonth = "3", expYear = "2030", cvv = "123", network = "Visa",
        billingZip = "01234", extrasV = 1, notes = "card note", fields = custom)
    private val person = FillIdentityEntry(item = "identity", name = "Home", pinned = false, firstName = "A",
        lastName = "Test", email = "a@example.org", phone = "1234", address1 = "Main Street", address2 = "Unit 9",
        city = "Portland", state = "OR", postalCode = "97201", country = "US", ssn = "hidden", passportNumber = "private",
        licenseNumber = "123", extrasV = 1, notesOmitted = true, fieldsOmitted = true)
    private val alias = FillAliasConfig("plus", "User+old@EXAMPLE.org", "test.example", true, false)
    private val payload = FillCopyPayload(1, account, 1L, listOf(login), listOf(card), listOf(person), alias)

    @Test fun releaseOnlyScreenshotGuard() {
        assertTrue(shouldApplyFlagSecure(0))
        assertTrue(shouldApplyFlagSecure(ApplicationInfo.FLAG_SYSTEM))
        assertFalse(shouldApplyFlagSecure(ApplicationInfo.FLAG_DEBUGGABLE))
        assertFalse(shouldApplyFlagSecure(ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_DEBUGGABLE))
    }

    @Test fun wordListIsPackagedAndComplete() {
        assertEquals(2048, Gen.wordList.size)
        assertEquals(2048, Gen.wordList.toSet().size)
        assertEquals("abandon", Gen.wordList.first())
        assertEquals("zoo", Gen.wordList.last())
    }

    @Test fun passwordsAlwaysSatisfyTheSelectedClasses() {
        for (mask in 0..15) {
            val o = Options(4, mask and 1 != 0, mask and 2 != 0, mask and 4 != 0, mask and 8 != 0)
            repeat(12) {
                val result = Gen.generatePassword(o)
                assertEquals(4, result.length)
                assertEquals(o.includeUppercase, result.any(Char::isUpperCase))
                assertEquals(o.includeLowercase || mask == 0, result.any(Char::isLowerCase))
                assertEquals(o.includeDigits, result.any(Char::isDigit))
                assertEquals(o.includeSymbols, result.any { it in Contract.SYMBOLS })
                if (mask != 4) assertFalse(result.any { it in Contract.AMBIGUOUS_CHARS })
            }
        }
        assertEquals(Contract.PASSWORD_LENGTH_MIN, Gen.generatePassword(Options(0)).length)
        assertEquals(Contract.PASSWORD_LENGTH_MAX, Gen.generatePassword(Options(999)).length)
    }

    @Test fun pinUsesAllDigitsEvenWithAmbiguousFilter() {
        val pin = Options(64, false, false, true, false)
        val seen = List(12) { Gen.generatePassword(pin) }.joinToString("").toSet()
        assertEquals(Contract.FULL_DIGITS.toSet(), seen)
        assertEquals(64 * log2(10.0), Gen.passwordBits(pin), 1e-10)
    }

    @Test fun entropyMatchesWebVectorsAtBothLengthBounds() {
        assertEquals(19.076815597050828, Gen.passwordBits(Options(4)), 1e-10)
        assertEquals(118.23262173426812, Gen.passwordBits(Options()), 1e-10)
        assertEquals(776.4593459488935, Gen.passwordBits(Options(128, avoidAmbiguous = false)), 1e-10)
        val phrase = Gen.Phrase(5, "-", Gen.Capitalize.NONE, 2, 3)
        assertEquals(77.00195789721556, Gen.passphraseBits(phrase), 1e-10)
        assertEquals(79.32388599210293, Gen.passphraseBits(phrase.copy(capitalize = Gen.Capitalize.ONE)), 1e-10)
        assertEquals(84.92677040082134, Gen.passphraseBits(phrase.copy(capitalize = Gen.Capitalize.RANDOM)), 1e-10)
        assertEquals(220.0, Gen.passphraseBits(Gen.Phrase(20, "-", Gen.Capitalize.UPPER, 0, 0)), 1e-10)
    }

    @Test fun strengthBoundariesAreInclusiveAtTheNextTier() {
        assertEquals(FillStrength.WEAK, Gen.strengthOf(39.99))
        assertEquals(FillStrength.FAIR, Gen.strengthOf(40.0))
        assertEquals(FillStrength.FAIR, Gen.strengthOf(59.99))
        assertEquals(FillStrength.STRONG, Gen.strengthOf(60.0))
        assertEquals(FillStrength.STRONG, Gen.strengthOf(89.99))
        assertEquals(FillStrength.VERY_STRONG, Gen.strengthOf(90.0))
    }

    @Test fun phrasesHonorEveryModeAndExactSuffixCounts() {
        for (mode in Gen.Capitalize.entries) for (separator in Contract.PASSPHRASE_SEPARATORS) {
            for (count in 0..9) {
                val phrase = Gen.generatePassphrase(Gen.Phrase(5, separator, mode, count, 9 - count))
                val words = phrase.split(separator).map { it.takeWhile(Char::isLetter) }
                assertEquals(5, words.size)
                assertTrue(words.all { it.lowercase() in Gen.wordList })
                assertEquals(count, phrase.count { it in Contract.DIGITS })
                assertEquals(9 - count, phrase.count { it in Contract.SYMBOLS })
                val titles = words.count { it.first().isUpperCase() }
                when (mode) {
                    Gen.Capitalize.NONE -> assertEquals(0, titles)
                    Gen.Capitalize.ONE -> assertEquals(1, titles)
                    Gen.Capitalize.ALL -> assertTrue(words.all { it.first().isUpperCase() && it.last().isLowerCase() })
                    Gen.Capitalize.UPPER -> assertTrue(words.all { it == it.uppercase() })
                    Gen.Capitalize.RANDOM -> assertTrue(words.all { it == it.lowercase() || it.first().isUpperCase() })
                }
            }
        }
        val clamped = Gen.generatePassphrase(Gen.Phrase(1, digits = -2, symbols = 15))
        assertEquals(3, clamped.split('-').size)
        assertEquals(9, clamped.count { it in Contract.SYMBOLS })
        assertFalse(clamped.any(Char::isDigit))
    }

    @Test fun usernamesUseOnlyWordsAndEnabledSuffixes() {
        assertTrue(Gen.generateUsername(Gen.Username(0, "", false, false, false)) in Gen.wordList)
        repeat(50) {
            val result = Gen.generateUsername(Gen.Username(7, ".", true, true, true))
            assertTrue(result.last() in Contract.SYMBOLS)
            assertTrue(result.dropLast(1).takeLast(3).toInt() in 100..999)
            val words = result.dropLast(4).split('.')
            assertEquals(4, words.size)
            assertTrue(words.all { it.first().isUpperCase() && it.lowercase() in Gen.wordList })
        }
    }

    @Test fun aliasParsingAndWebsiteTagsMatchWeb() {
        assertEquals("store", Gen.extractSiteTag("https://www.store.co.uk:443/path"))
        assertEquals("shopname", Gen.extractSiteTag("a.shop-name.com"))
        assertEquals("example", Gen.extractSiteTag("EXAMPLE.ORG"))
        for (input in listOf(null, "", "localhost", "127.0.0.1", "[::1]")) assertEquals("", Gen.extractSiteTag(input))
        assertEquals(Gen.Email("User", "example.org"), Gen.parseAliasEmail(alias.email))
        for (bad in listOf("a@b", "a@@b.org", "a b@c.org", "+old@example.org", "a@foo-.org", "x".repeat(255) + "@a.b")) {
            assertNull(Gen.parseAliasEmail(bad))
        }
        assertEquals("test.org", Gen.parseAliasDomain(" @@HTTPS://Test.Org/demo "))
        assertEquals("bücher.de", Gen.parseAliasDomain("@BÜCHER.de"))
        for (bad in listOf("a..org", "-a.org", "a.org:443", "@", "a_b.org")) assertNull(Gen.parseAliasDomain(bad))
        assertEquals("User+store@example.org", Gen.generateAlias(alias, "store.co.uk"))
        assertEquals("", Gen.generateAlias(alias.copy(email = ""), null))
        val tag = Gen.generateAlias(alias.copy(style = "catchall", random = true), "store.co.uk")
        assertTrue(tag.startsWith("store.") && tag.endsWith("@test.example"))
        val random = tag.substringAfter('.').substringBefore('@')
        assertEquals(4, random.length)
        assertTrue(random.all { it in Contract.ALIAS_TAG_CHARS })
        val fallback = Gen.generateAlias(alias.copy(useSite = false), "neverused.example")
        assertTrue(fallback.substringAfter('+').substringBefore('@') in Gen.wordList)
    }

    @Test fun payloadRoundTripAndLegacyDecoding() {
        assertEquals(payload, FillCopyPayload.fromJson(JSONObject(payload.toJson().toString())))
        assertEquals(payload, FillCrypto.openFillCopy(FillCrypto.sealFillCopy(payload, key), key, account))
        val old = JSONObject("""{"v":1,"account":"old","updatedAt":1,"items":[{"item":"id","name":"Legacy"}]}""")
        val result = FillCopyPayload.fromJson(old)
        assertNull(result.items.single().extrasV)
        assertTrue(result.cards.isEmpty() && result.identities.isEmpty())
        assertNull(result.aliasConfig)
        assertThrows(IllegalArgumentException::class.java) { payload.copy(cards = List(FillCrypto.MAX_ITEMS) { card }).toJson() }
    }

    private val personal = FillSpace("personal", "Personal", false)
    private val work = FillSpace("work", "Work", false)
    private val team = FillSpace("shared:22222222-2222-4222-8222-222222222222", "Team", true)
    private val sharedLogin = login.copy(item = "${team.id}:${login.item}", spaceId = team.id, password = "team-only")
    private val scoped = payload.copy(spaces = listOf(personal, work, team), items = listOf(login, sharedLogin))

    @Test fun spacesSurviveSealingAndScopeSearchBeforeTheLimit() {
        val opened = FillCrypto.openFillCopy(FillCrypto.sealFillCopy(scoped, key), key, account)
        assertEquals(scoped, opened)
        assertEquals(scoped.items, SiteMatcher.searchLogins(opened.items, "example"))
        assertEquals(listOf(sharedLogin), SiteMatcher.searchLogins(opened.items, "user", 1, team.id))
        assertEquals(listOf(login), SiteMatcher.searchLogins(opened.items, "", 1, personal.id))
        assertTrue(SiteMatcher.searchLogins(opened.items, "", 1, work.id).isEmpty())
        assertNull(defaultUpdateTarget(opened.items, login.username))
        assertNull(defaultUpdateTarget(listOf(sharedLogin), login.username))
        assertNull(defaultUpdateTarget(listOf(login), "someone else"))
        assertEquals(login.item, defaultUpdateTarget(listOf(login), login.username.uppercase()))
    }

    @Test fun malformedSharedRoutesNeverBecomePrivateLogins() {
        for (bad in listOf(scoped.copy(spaces = listOf(personal)), scoped.copy(spaces = listOf(team, team)),
            scoped.copy(items = listOf(sharedLogin.copy(spaceId = "personal"))),
            scoped.copy(items = listOf(sharedLogin.copy(item = login.item))),
            scoped.copy(items = listOf(sharedLogin.copy(item = "${team.id}:bad:${login.item}"))),
            scoped.copy(items = listOf(sharedLogin.copy(item = "shared:${login.item}:${login.item}"))))) {
            assertThrows(IllegalArgumentException::class.java) { FillCopyPayload.fromJson(bad.toJson()) }
        }
        val json = scoped.toJson()
        json.getJSONArray("spaces").getJSONObject(2).put("shared", false)
        assertThrows(IllegalArgumentException::class.java) { FillCopyPayload.fromJson(json) }
        assertThrows(IllegalArgumentException::class.java) { FillSpace("s5", "Unknown", false) }
    }

    @Test fun sharedCreateSignsDestinationAndStaysOutOfCredentialTransfer() = withStore(scoped) { store, meta, secret ->
        val draft = LoginDraft("Added", "", "user", "shared-only", "", emptyList(), team)
        val added = store.queueLogin(meta, key, draft, null, null)
        val row = store.openRow(secret)
        val id = row.getString("id")
        assertEquals(team.id, row.getString("spaceId"))
        assertFalse(row.has("sourceSpaceId"))
        assertEquals(row.getString("phoneProof"), FillCrypto.phoneLoginEditProof(key, account, id, id, row))
        val items = store.loadUnlockedLogins(key, account)
        assertEquals(scoped.items + added, items)
        assertEquals(CxfBuilder.encode(listOf(login), 0, account), CxfBuilder.encode(items, 0, account))
    }

    @Test fun explicitMovesSignBothRoutesAndPendingMovesCannotBeExportedOrEdited() {
        for ((source, destination) in listOf(login to team, sharedLogin to work, sharedLogin to personal)) withStore(scoped) { store, meta, secret ->
            val draft = LoginDraft(source.name, source.website, source.username, source.password, source.notes!!, custom, destination)
            val next = store.queueLogin(meta, key, draft, source, null)
            val row = store.openRow(secret)
            assertEquals(source.item, row.getString("item"))
            assertEquals(destination.id, row.getString("spaceId"))
            assertEquals(source.shared, row.has("sourceSpaceId"))
            assertEquals(0, row.getJSONObject("set").length())
            val proof = row.getString("phoneProof")
            val id = row.getString("id")
            assertEquals(proof, FillCrypto.phoneLoginEditProof(key, account, id, source.item, row))
            row.put("spaceId", "s1")
            assertFalse(proof == FillCrypto.phoneLoginEditProof(key, account, id, source.item, row))
            assertEquals(next, store.loadUnlockedLogins(key, account).single { it.item == source.item })
            assertFalse(next.canEdit)
            assertEquals(CxfBuilder.encode(emptyList(), 0, account), CxfBuilder.encode(listOf(next), 0, account))
        }
    }

    @Test fun privateDestinationIsExplicitOnCreateAndOmittedWhenUpdatingInPlace() {
        val draft = LoginDraft("New", login.website, login.username, "changed", login.notes!!, custom, work)
        withStore(scoped) { store, meta, secret ->
            store.queueLogin(meta, key, draft, null, null)
            val row = store.openRow(secret)
            assertEquals("work", row.getString("spaceId"))
            assertFalse(row.has("sourceSpaceId"))
        }
        val old = login.copy(spaceId = work.id)
        withStore(scoped.copy(items = listOf(old))) { store, meta, secret ->
            store.queueLogin(meta, key, draft, old, null)
            val row = store.openRow(secret)
            assertFalse(row.has("sourceSpaceId") || row.has("spaceId"))
            assertEquals("work", store.loadUnlockedLogins(key, account).single().spaceId)
        }
    }

    @Test fun sharedWritesRejectPasskeysAndDirectMovesBetweenSharedSpaces() = withStore(scoped) { store, meta, _ ->
        val passkey = FillSitePasskey(1, "id", "example.org", "user", "name", "display", "key", "prf", "today")
        val draft = LoginDraft("Edit", login.website, login.username, login.password, "", emptyList(), team)
        assertThrows(IllegalArgumentException::class.java) {
            store.queueLogin(meta, key, draft, login.copy(passkeys = listOf(passkey)), null)
        }
        assertThrows(IllegalArgumentException::class.java) {
            store.queueLogin(meta, key, draft.copy(destination = team.copy(id = "shared:${login.item}")), sharedLogin, null)
        }
        assertTrue(store.listOutbox().isEmpty())
    }

    @Test fun pendingSharedLoginCannotOutliveTheSpaceInTheMainCopy() = withStore(scoped) { store, meta, _ ->
        val draft = LoginDraft("Added", "", "user", "shared-only", "", emptyList(), team)
        store.queueLogin(meta, key, draft, null, null)
        store.writeAtomic(store.copyFile, FillCrypto.sealFillCopy(payload, key))
        assertEquals(payload, store.loadUnlockedPayload(key, account))
    }

    @Test fun sharedPasswordUpdateAndAppPinKeepSourceWithoutImplicitMove() = withStore(scoped) { store, meta, secret ->
        val draft = LoginDraft(login.name, login.website, login.username, "changed", login.notes!!, custom, team)
        val uri = "androidapp://example#sha256:" + "aa".repeat(32)
        val updated = store.queueLogin(meta, key, draft, sharedLogin, uri)
        assertEquals(sharedLogin.copy(password = "changed", urls = login.urls + uri), updated)
        val row = store.openRow(secret)
        assertEquals(uri, row.getJSONArray("addExtraUrls").getString(0))
        assertEquals(team.id, row.getString("sourceSpaceId"))
        assertFalse(row.has("spaceId"))
        assertEquals("changed", row.getJSONObject("set").getString("password"))
        assertEquals(row.getString("phoneProof"), FillCrypto.phoneLoginEditProof(key, account, row.getString("id"), sharedLogin.item, row))
    }

    private fun withStore(payload: FillCopyPayload = this.payload, test: (FillStore, FillMeta, ByteArray) -> Unit) {
        val directory = Files.createTempDirectory("pn-vault").toFile()
        try {
            val store = FillStore(directory, InMemoryFillKeystore().apply { ensureDeviceHmacKey() })
            val secret = X25519.generatePrivateKey()
            val meta = FillMeta(account = account, updatedAt = 1, inboxPublicB64 = PnBase64.encode(X25519.publicFromPrivate(secret)))
            store.writeMeta(meta)
            store.writeAtomic(store.copyFile, FillCrypto.sealFillCopy(payload, key))
            assertEquals(payload, store.loadUnlockedPayload(key, account))
            test(store, meta, secret)
        } finally {
            directory.deleteRecursively()
        }
    }

    private fun FillStore.openRow(secret: ByteArray): JSONObject {
        val row = requireNotNull(readOutbox(listOutbox().single().id))
        return JSONObject(String(FillCrypto.openInbox(row.payload, secret, account, row.id, row.kind)))
    }

    @Test fun loginEditProofCoversFieldRemovalAndPendingKeepsTheRestOfTheVault() = withStore { store, meta, secret ->
        val draft = LoginDraft("Changed", "", login.username, login.password, "", emptyList())
        val changed = store.queueLogin(meta, key, draft, login, null)
        assertEquals(listOf("androidapp://example"), changed.urls)
        assertEquals(payload.copy(items = listOf(changed)), store.loadUnlockedPayload(key, account))
        val row = store.openRow(secret)
        assertTrue(row.getLong("queuedAt") > 0)
        assertEquals(0, row.getJSONArray("setFields").length())
        assertEquals("", row.getJSONObject("set").getString("notes"))
        assertEquals("", row.getJSONObject("set").getString("url"))
        assertFalse(row.getJSONObject("set").has("password"))
        val proof = row.getString("phoneProof")
        assertEquals(proof, FillCrypto.phoneLoginEditProof(key, account, row.getString("id"), login.item, row))
        row.getJSONArray("setFields").put(custom.first().toJson())
        assertFalse(proof == FillCrypto.phoneLoginEditProof(key, account, row.getString("id"), login.item, row))
    }

    @Test fun omittedOrLegacyFieldsAreNeverReplacedByAnEdit() {
        for (old in listOf(login.copy(extrasV = null), login.copy(notesOmitted = true, fieldsOmitted = true))) {
            withStore { store, meta, secret ->
                val draft = LoginDraft("Changed", login.website, login.username, login.password, "", emptyList())
                assertEquals(old.copy(name = "Changed"), store.queueLogin(meta, key, draft, old, null))
                val row = store.openRow(secret)
                assertFalse(row.has("setFields"))
                assertFalse(row.getJSONObject("set").has("notes"))
            }
        }
    }

    @Test fun newLoginQueuesNotesQuestionsAndAppPinWithoutReplacingExistingLogins() = withStore { store, meta, secret ->
        val draft = LoginDraft("New", "", "user", "new password", "A note", custom)
        val uri = "androidapp://example#sha256:" + "aa".repeat(32)
        val added = store.queueLogin(meta, key, draft, null, uri)
        val row = store.openRow(secret)
        assertEquals("pending:" + row.getString("id"), added.item)
        assertEquals("personal", added.spaceId)
        assertFalse(row.has("spaceId") || row.has("sourceSpaceId") || row.has("phoneProof"))
        assertEquals(uri, row.getJSONArray("extraUrls").getString(0))
        assertEquals("A note", row.getString("notes"))
        assertEquals(custom.last(), FillCustomField.fromJson(row.getJSONArray("fields").getJSONObject(2)))
        assertEquals(payload.copy(items = listOf(login, added)), store.loadUnlockedPayload(key, account))
        assertThrows(IllegalArgumentException::class.java) { store.queueLogin(meta, key, draft, added, null) }
    }

    @Test fun noOpAndInvalidEditsNeverReachOutbox() = withStore { store, meta, _ ->
        val draft = LoginDraft(login.name, login.website, login.username, login.password, login.notes!!, custom)
        assertEquals(login, store.queueLogin(meta, key, draft, login, null))
        assertThrows(IllegalArgumentException::class.java) {
            store.queueLogin(meta, key, draft.copy(fields = listOf(FillCustomField("hidden", "", "value"))), login, null)
        }
        store.writeMeta(meta.copy(suspendedByPhraseChange = true))
        assertThrows(IllegalArgumentException::class.java) { store.queueLogin(meta, key, draft, null, null) }
        assertTrue(store.listOutbox().isEmpty())
    }

    @Test fun appBoundLoginRefusesWebUrlEditButAllowsCredentialEdits() = withStore { store, meta, secret ->
        val certUri = "androidapp://com.example.app#sha256:" + "ab".repeat(32)
        val apkHash = "android:apk-key-hash:" + "A".repeat(43)
        for (appUrls in listOf(listOf(certUri), listOf(apkHash), listOf(apkHash, certUri))) {
            val appBound = login.copy(urls = appUrls)
            val withUrl = LoginDraft(appBound.name, "https://evil.example", appBound.username, appBound.password, "", emptyList())
            assertThrows(IllegalArgumentException::class.java) {
                withUrl.applyTo(appBound, "11111111-1111-4111-8111-111111111111", null)
            }
            assertThrows(IllegalArgumentException::class.java) {
                store.queueLogin(meta, key, withUrl, appBound, null)
            }
        }
        assertTrue(store.listOutbox().isEmpty())

        val appBound = login.copy(urls = listOf(certUri))
        val credEdit = LoginDraft(appBound.name, "", "new-user", "new-secret", appBound.notes!!, custom)
        val updated = store.queueLogin(meta, key, credEdit, appBound, null)
        assertEquals("new-user", updated.username)
        assertEquals("new-secret", updated.password)
        assertEquals(listOf(certUri), updated.urls)
        val row = store.openRow(secret)
        assertEquals("new-user", row.getJSONObject("set").getString("username"))
        assertEquals("new-secret", row.getJSONObject("set").getString("password"))
        assertFalse(row.getJSONObject("set").has("url"))
    }

    @Test fun checkoutHintsSelectOnlyMatchingValuesAndNeverTriggerAutomaticLogin() {
        val hints = listOf("creditCardNumber", "creditCardExpirationDate", "creditCardExpirationMonth",
            "creditCardExpirationYear", "creditCardSecurityCode", "personName", "emailAddress", "phoneNumber",
            "postalAddress", "streetAddress", "addressLocality", "addressRegion", "postalCode")
        val nodes = hints.map { ViewNodeSnapshot(it, autofillHints = listOf(it)) }
        val parsed = requireNotNull(AssistStructureParser.parseSnapshots("test.app", null, nodes))
        assertEquals(hints.size, parsed.fields.size)
        assertEquals(listOf("emailAddress"), parsed.usernameFields.map { it.id })
        assertTrue(parsed.passwordFields.isEmpty())
        assertFalse(allowAutomaticLogin(parsed.fields, true))
        assertTrue(allowAutomaticLogin(parsed.usernameFields, true))
        assertFalse(allowAutomaticLogin(parsed.usernameFields, false))
        val numbers = parsed.fields.map(card::fieldValue).filter(String::isNotEmpty)
        assertEquals(listOf("4242424242424242", "03/30", "03", "2030", "123", "01234"), numbers)
        val address = parsed.fields.map(person::fieldValue).filter(String::isNotEmpty)
        assertEquals(listOf("A Test", "a@example.org", "1234", "Main Street\nUnit 9\nPortland OR 97201\nUS",
            "Main Street\nUnit 9", "Portland", "OR", "97201"), address)
        assertFalse(address.contains(person.ssn))
    }

    @Test fun focusedCheckoutRespectsHttpsFrameVisibilityAndTypedControls() {
        val cert = "f0fd6c5b410f25cb25c3b53346c8972fae30f8ee7411df910480ad6b2d60db83"
        val cvv = ViewNodeSnapshot("cvv", isFocused = true, webDomain = "checkout.example", webScheme = "https",
            htmlTag = "input", htmlAttrs = mapOf("autocomplete" to "billing cc-csc", "type" to "password"))
        val month = cvv.copy(id = "month", isFocused = false, htmlTag = "select", autofillType = View.AUTOFILL_TYPE_LIST,
            options = listOf("Pick", "January", "March"), htmlAttrs = mapOf("autocomplete" to "cc-exp-month"))
        val date = month.copy(id = "date", htmlTag = null, autofillType = View.AUTOFILL_TYPE_DATE,
            htmlAttrs = emptyMap(), autofillHints = listOf("creditCardExpirationDate"))
        val nodes = listOf(cvv, month, date, month.copy(id = "other", webDomain = "other.example"),
            cvv.copy(id = "hidden", visibility = View.GONE), month.copy(id = "invisible", alpha = 0f))
        val parsed = requireNotNull(AssistStructureParser.parseSnapshots("com.android.chrome", cert, nodes))
        assertEquals(listOf(Kind.CARD_CVV, Kind.CARD_MONTH, Kind.CARD_DATE), parsed.fields.map { it.kind })
        assertEquals(2, parsed.fields[1].optionIndex("03"))
        assertTrue(parsed.passwordFields.isEmpty())
        assertNull(AssistStructureParser.parseSnapshots("com.android.chrome", cert, listOf(cvv.copy(webScheme = "http"))))
        assertNull(AssistStructureParser.parseSnapshots("com.android.chrome", cert, nodes.map { it.copy(isFocused = false) }))
    }
}
