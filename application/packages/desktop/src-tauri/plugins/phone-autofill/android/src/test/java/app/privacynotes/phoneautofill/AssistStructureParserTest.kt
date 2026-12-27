package app.privacynotes.phoneautofill

import android.text.InputType
import android.view.View
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Anti-spoofing unit tests for AssistStructureParser covering Section 4.3
 * and Section 7.1 item 5 invariants.
 */
class AssistStructureParserTest {
    private val chromeCert = "f0fd6c5b410f25cb25c3b53346c8972fae30f8ee7411df910480ad6b2d60db83"
    private val bogusCert = "0000000000000000000000000000000000000000000000000000000000000000"

    private fun loginFormNodes(
        domain: String? = "github.com",
        scheme: String? = "https",
        secondDomain: String? = null,
        pwVisibility: Int = View.VISIBLE,
        pwWidth: Int = 200,
        pwHeight: Int = 48,
    ): List<ViewNodeSnapshot> {
        val user = ViewNodeSnapshot(
            id = "u",
            webDomain = domain,
            webScheme = scheme,
            htmlTag = "input",
            htmlAttrs = mapOf("type" to "text", "autocomplete" to "username"),
            width = 200,
            height = 48,
        )
        val pass = ViewNodeSnapshot(
            id = "p",
            visibility = pwVisibility,
            webDomain = secondDomain ?: domain,
            webScheme = scheme,
            htmlTag = "input",
            htmlAttrs = mapOf("type" to "password", "autocomplete" to "current-password"),
            width = pwWidth,
            height = pwHeight,
        )
        return listOf(ViewNodeSnapshot(id = "root", children = listOf(user, pass)))
    }

    private val field = ViewNodeSnapshot("input", isFocused = true, htmlTag = "input", htmlAttrs = mapOf("type" to "password"))
    private val page = ViewNodeSnapshot("page", webDomain = "login.example", webScheme = "https")

    private fun parseChild(child: ViewNodeSnapshot, parent: ViewNodeSnapshot = page) =
        AssistStructureParser.parseSnapshots("com.android.chrome", chromeCert,
            listOf(parent.copy(children = listOf(child))), screenWidth = 600, screenHeight = 800)

    @Test
    fun visibilityIncludesOpacityAndFrameBounds() {
        assertNull(parseChild(field.copy(alpha = 0.05f)))
        assertNull(parseChild(field.copy(alpha = 0.2f), page.copy(alpha = 0.2f)))
        assertNotNull(parseChild(field.copy(alpha = 0.3f), page.copy(alpha = 0.2f)))
        val frame = page.copy(id = "frame", htmlTag = "iframe", width = 100, height = 100)
        assertNull(parseChild(frame.copy(children = listOf(field.copy(top = 100)))))
        assertNotNull(parseChild(frame.copy(children = listOf(field.copy(top = 99)))))
        val wrapper = ViewNodeSnapshot("wrapper", autofillHints = listOf("password"), autofillType = View.AUTOFILL_TYPE_NONE)
        val child = ViewNodeSnapshot("child", alpha = 0.2f)
        assertNull(parseChild(wrapper.copy(alpha = 0.2f, children = listOf(child))))
    }

    @Test
    fun clippedContainersConstrainDirectAndRedirectedFields() {
        val box = ViewNodeSnapshot("box", htmlTag = "div", htmlAttrs = mapOf("overflow" to "hidden"),
            width = 80, height = 60)
        val wrapper = ViewNodeSnapshot("wrapper", autofillHints = listOf("password"), autofillType = View.AUTOFILL_TYPE_NONE)
        val child = ViewNodeSnapshot("child", htmlTag = "input", top = 60)
        val nested = box.copy(children = listOf(child))
        assertNull(parseChild(wrapper.copy(children = listOf(nested))))
        val visible = child.copy(id = "visible", top = 59)
        val choices = box.copy(children = listOf(child, visible))
        assertEquals("visible", parseChild(wrapper.copy(children = listOf(choices)))?.fields?.single()?.id)
        assertNull(parseChild(box.copy(children = listOf(field.copy(left = 80)))))
        assertNull(parseChild(box.copy(children = listOf(field.copy(top = 60, isFocused = false)))))
        assertNotNull(parseChild(box.copy(children = listOf(field.copy(left = 79)))))
    }

    @Test
    fun scrollingMovesFieldsButNotTheViewport() {
        val box = ViewNodeSnapshot("box", left = 32, top = 48, width = 80, height = 60,
            scrollX = 130, scrollY = 240, htmlTag = "div", htmlAttrs = mapOf("overflow" to "hidden"))
        val frame = box.copy(htmlTag = "iframe", htmlAttrs = emptyMap(), webDomain = page.webDomain, webScheme = page.webScheme)
        for (viewport in listOf(box, frame, box.copy(htmlAttrs = mapOf("style" to "overflow: clip")))) {
            fun at(x: Int, y: Int) = parseChild(viewport.copy(children = listOf(field.copy(left = x, top = y))))
            assertNotNull(at(130, 240))
            assertNotNull(at(209, 299))
            assertNull(at(210, 240))
            assertNull(at(130, 300))
        }
    }

    @Test
    fun redirectedFieldsRespectTheScrolledViewport() {
        val wrapper = ViewNodeSnapshot("wrapper", autofillHints = listOf("password"), autofillType = View.AUTOFILL_TYPE_NONE)
        val off = ViewNodeSnapshot("off", htmlTag = "input", left = 70, top = 150)
        val on = off.copy(id = "on", top = 149)
        val box = ViewNodeSnapshot("box", htmlTag = "div", htmlAttrs = mapOf("overflow" to "hidden"),
            scrollX = 70, scrollY = 110, height = 40, children = listOf(off, on))
        assertEquals("on", parseChild(wrapper.copy(children = listOf(box)))?.fields?.single()?.id)
    }

    @Test
    fun nestedClipsIntersectWithoutClippingOrdinaryScrolledForms() {
        val inner = ViewNodeSnapshot("inner", htmlTag = "section", top = 30, height = 100,
            htmlAttrs = mapOf("style" to "overflow: clip;"), children = listOf(field.copy(top = 30)))
        val outer = ViewNodeSnapshot("outer", htmlTag = "div", height = 60,
            htmlAttrs = mapOf("overflow" to "hidden"), children = listOf(inner))
        assertNotNull(parseChild(inner))
        assertNull(parseChild(outer))
        assertNull(parseChild(inner.copy(children = listOf(field.copy(top = 100)))))
        val form = ViewNodeSnapshot("form", htmlTag = "form", children = listOf(field.copy(top = 1600)))
        assertNotNull(parseChild(form))
        assertNotNull(parseChild(outer.copy(scrollY = 1600, children = listOf(form))))
    }

    @Test
    fun aFrameNeedsItsOwnValidOriginAndAnUnbrokenChainToThePage() {
        val frame = page.copy(id = "frame", htmlTag = "iframe", children = listOf(field))
        assertEquals("login.example", parseChild(frame)?.webHost)
        assertNull(parseChild(frame, page.copy(webScheme = "http")))
        assertNull(parseChild(frame.copy(webDomain = null, webScheme = null)))
        for (scheme in listOf("data", "about", "blob", "https")) {
            val opaque = frame.copy(webDomain = "", webScheme = scheme, htmlTag = null)
            assertNull(parseChild(opaque))
            assertNull(parseChild(opaque.copy(children = listOf(frame))))
        }
    }

    @Test
    fun focusDoesNotWaiveTheBoundsCheck() {
        assertNull(parseChild(field.copy(top = -field.height)))
        assertNotNull(parseChild(field.copy(top = 1 - field.height)))
        assertNull(parseChild(field.copy(top = 6400)))
        assertNotNull(parseChild(field.copy(top = 1600)))
    }

    @Test
    fun aWrapperCannotRedirectAcrossADocumentOrToAnExcludedControl() {
        val wrapper = ViewNodeSnapshot("wrapper", autofillHints = listOf("password"), autofillType = View.AUTOFILL_TYPE_NONE)
        val child = ViewNodeSnapshot("child", htmlTag = "input")
        for (excluded in listOf(child.copy(webScheme = "about"), child.copy(htmlTag = "iframe"),
            child.copy(htmlTag = "button"), child.copy(htmlAttrs = mapOf("type" to "search")),
            child.copy(htmlAttrs = mapOf("type" to "hidden")))) {
            assertNull(parseChild(wrapper.copy(children = listOf(excluded))))
        }
        assertEquals("child", parseChild(wrapper.copy(children = listOf(child)))?.fields?.single()?.id)
    }

    @Test
    fun verifiedBrowserHttpsMatchesOrigin() {
        val parsed = AssistStructureParser.parseSnapshots(
            callingPackage = "com.android.chrome",
            callingCertSha256 = chromeCert,
            roots = loginFormNodes("github.com", "https"),
        )
        assertNotNull(parsed)
        assertTrue(parsed!!.isVerifiedBrowser)
        assertEquals("https://github.com", parsed.webOrigin)
        assertEquals("github.com", parsed.webHost)
        assertEquals(1, parsed.usernameFields.size)
        assertEquals(1, parsed.passwordFields.size)
    }

    @Test
    fun spoofedChromePackageWithWrongCertIgnoresWebDomain() {
        val parsed = AssistStructureParser.parseSnapshots(
            callingPackage = "com.android.chrome",
            callingCertSha256 = bogusCert,
            roots = loginFormNodes("bank.example.com", "https"),
        )
        assertNotNull(parsed)
        assertFalse(parsed!!.isVerifiedBrowser)
        assertNull(parsed.webOrigin)
        assertNull(parsed.webHost)
    }

    @Test
    fun untrustedWebViewAppCannotSpoofWebDomain() {
        val parsed = AssistStructureParser.parseSnapshots(
            callingPackage = "com.evil.phishingapp",
            callingCertSha256 = bogusCert,
            roots = loginFormNodes("github.com", "https"),
        )
        assertNotNull(parsed)
        assertFalse(parsed!!.isVerifiedBrowser)
        assertNull(parsed.webOrigin)
        assertNull(parsed.webHost)
        assertEquals("com.evil.phishingapp", parsed.callingPackage)
    }

    @Test
    fun verifiedBrowserRejectsInsecureHttpNonLocalhost() {
        val parsed = AssistStructureParser.parseSnapshots(
            callingPackage = "com.android.chrome",
            callingCertSha256 = chromeCert,
            roots = loginFormNodes("github.com", "http"),
        )
        assertNull(parsed)
    }

    @Test
    fun verifiedBrowserAllowsHttpLocalhost() {
        val parsed = AssistStructureParser.parseSnapshots(
            callingPackage = "com.android.chrome",
            callingCertSha256 = chromeCert,
            roots = loginFormNodes("localhost", "http"),
        )
        assertNotNull(parsed)
        assertEquals("http://localhost", parsed!!.webOrigin)
    }

    @Test
    fun verifiedBrowserRejectsMixedDomainCrossOriginIframeForm() {
        val parsed = AssistStructureParser.parseSnapshots(
            callingPackage = "com.android.chrome",
            callingCertSha256 = chromeCert,
            roots = loginFormNodes(domain = "github.com", scheme = "https", secondDomain = "evil.example"),
        )
        assertNull(parsed)
    }

    @Test
    fun invisibleAndZeroSizeFieldsAreRejected() {
        val invisible = AssistStructureParser.parseSnapshots(
            callingPackage = "com.android.chrome",
            callingCertSha256 = chromeCert,
            roots = loginFormNodes(pwVisibility = View.INVISIBLE),
        )
        assertNotNull(invisible)
        assertEquals(1, invisible!!.usernameFields.size)
        assertEquals(0, invisible.passwordFields.size)

        val zeroSize = AssistStructureParser.parseSnapshots(
            callingPackage = "com.android.chrome",
            callingCertSha256 = chromeCert,
            roots = loginFormNodes(pwWidth = 0, pwHeight = 0),
        )
        assertNotNull(zeroSize)
        assertEquals(1, zeroSize!!.usernameFields.size)
        assertEquals(0, zeroSize.passwordFields.size)

        // Off-screen fields (positioned outside viewport) must be rejected
        val offscreenTree = listOf(
            ViewNodeSnapshot(
                id = "root",
                width = 1080,
                height = 2400,
                children = listOf(
                    ViewNodeSnapshot(
                        id = "u",
                        left = 50,
                        top = 100,
                        width = 300,
                        height = 50,
                        webDomain = "github.com",
                        webScheme = "https",
                        htmlTag = "input",
                        htmlAttrs = mapOf("type" to "text", "autocomplete" to "username"),
                    ),
                    ViewNodeSnapshot(
                        id = "offscreen_pw",
                        left = 2000,
                        top = 100,
                        width = 300,
                        height = 50,
                        webDomain = "github.com",
                        webScheme = "https",
                        htmlTag = "input",
                        htmlAttrs = mapOf("type" to "password", "autocomplete" to "current-password"),
                    ),
                ),
            )
        )
        val offscreenParsed = AssistStructureParser.parseSnapshots(
            callingPackage = "com.android.chrome",
            callingCertSha256 = chromeCert,
            roots = offscreenTree,
            screenWidth = 1080,
            screenHeight = 2400,
        )
        assertNotNull(offscreenParsed)
        assertEquals(1, offscreenParsed!!.usernameFields.size)
        assertEquals(0, offscreenParsed.passwordFields.size)

        // Null webScheme rejected on API 28+ (allowNullScheme=false), permitted only on API 26-27
        assertNull(
            AssistStructureParser.parseSnapshots(
                callingPackage = "com.android.chrome",
                callingCertSha256 = chromeCert,
                roots = loginFormNodes("github.com", null),
                allowNullScheme = false,
            )
        )
        assertNotNull(
            AssistStructureParser.parseSnapshots(
                callingPackage = "com.android.chrome",
                callingCertSha256 = chromeCert,
                roots = loginFormNodes("github.com", null),
                allowNullScheme = true,
            )
        )
    }

    @Test
    fun invisibleAncestorHidesAllDescendantFields() {
        val hiddenTree = listOf(
            ViewNodeSnapshot(
                id = "hiddenParent",
                visibility = View.GONE,
                children = loginFormNodes(),
            )
        )
        val parsed = AssistStructureParser.parseSnapshots(
            callingPackage = "com.android.chrome",
            callingCertSha256 = chromeCert,
            roots = hiddenTree,
        )
        assertNull(parsed)
    }

    @Test
    fun certBoundNativeAppMatchesOnlyMatchingCertDigest() {
        val appCert = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        val items = listOf(
            FillLoginEntry(
                item = "pinned",
                name = "Acme App",
                pinned = false,
                username = "alice",
                password = "pw",
                totp = "",
                urls = listOf("androidapp://com.acme.app#sha256:$appCert"),
            ),
            FillLoginEntry(
                item = "unpinned",
                name = "Legacy Acme",
                pinned = false,
                username = "bob",
                password = "pw2",
                totp = "",
                urls = listOf("androidapp://com.acme.app"),
            ),
        )

        val exact = SiteMatcher.matchAndroidApp(items, "com.acme.app", appCert)
        assertEquals(listOf("pinned"), exact.map { it.item })

        val wrongCert = SiteMatcher.matchAndroidApp(items, "com.acme.app", bogusCert)
        assertTrue(wrongCert.isEmpty())

        val manual = SiteMatcher.matchUnpinnedAndroidApp(items, "com.acme.app")
        assertEquals(listOf("unpinned"), manual.map { it.item })
    }

    @Test
    fun nativeAndroidInputTypeAndHintsClassifyCleanly() {
        val nativeForm = listOf(
            ViewNodeSnapshot(
                id = "u",
                autofillHints = listOf(View.AUTOFILL_HINT_EMAIL_ADDRESS),
                width = 300,
                height = 50,
            ),
            ViewNodeSnapshot(
                id = "p",
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD,
                width = 300,
                height = 50,
            ),
            ViewNodeSnapshot(
                id = "o",
                htmlTag = "input",
                htmlAttrs = mapOf("autocomplete" to "one-time-code"),
                width = 200,
                height = 50,
            ),
        )
        val parsed = AssistStructureParser.parseSnapshots("com.acme.native", bogusCert, nativeForm)
        assertNotNull(parsed)
        assertEquals(1, parsed!!.usernameFields.size)
        assertEquals(1, parsed.passwordFields.size)
        assertEquals(1, parsed.otpFields.size)
    }

    @Test
    fun containerWithHintRedirectsToFirstAutofillableTextChild() {
        val composeWrapper = listOf(
            ViewNodeSnapshot(
                id = "wrapper",
                autofillType = View.AUTOFILL_TYPE_NONE,
                autofillHints = listOf(View.AUTOFILL_HINT_USERNAME),
                width = 400,
                height = 80,
                children = listOf(
                    ViewNodeSnapshot(
                        id = "inner_edit",
                        autofillType = View.AUTOFILL_TYPE_TEXT,
                        textValue = "alice@example.com",
                        width = 380,
                        height = 60,
                    ),
                ),
            ),
        )
        val parsed = AssistStructureParser.parseSnapshots("com.acme.compose", bogusCert, composeWrapper)
        assertNotNull(parsed)
        assertEquals(1, parsed!!.usernameFields.size)
        assertEquals("inner_edit", parsed.usernameFields.first().id)
        assertEquals("alice@example.com", parsed.usernameFields.first().value)
    }

    @Test
    fun focusedPartitionOriginScopingIgnoresUnrelatedIframesAndNeverMixesOrigins() {
        // Page has a legitimate https://accounts.nintendo.com login form (focused),
        // an unrelated about:blank/http ad iframe with no fillable fields, and a
        // third-party captcha/widget iframe with an input. Focused origin wins cleanly
        // and only fields from https://accounts.nintendo.com are returned.
        val roots = listOf(
            ViewNodeSnapshot(
                id = "chrome_root",
                width = 1080,
                height = 2400,
                children = listOf(
                    ViewNodeSnapshot(
                        id = "ad_frame",
                        webDomain = "ads.example.com",
                        webScheme = "http",
                        width = 1080,
                        height = 100,
                    ),
                    ViewNodeSnapshot(
                        id = "login_frame",
                        webDomain = "accounts.nintendo.com",
                        webScheme = "https",
                        width = 1080,
                        height = 1200,
                        children = listOf(
                            ViewNodeSnapshot(
                                id = "nintendo_user",
                                isFocused = true,
                                htmlTag = "input",
                                htmlAttrs = mapOf("type" to "email", "autocomplete" to "username"),
                                width = 800,
                                height = 100,
                            ),
                            ViewNodeSnapshot(
                                id = "nintendo_pass",
                                htmlTag = "input",
                                htmlAttrs = mapOf("type" to "password", "autocomplete" to "current-password"),
                                width = 800,
                                height = 100,
                            ),
                        ),
                    ),
                    ViewNodeSnapshot(
                        id = "third_party_frame",
                        webDomain = "captcha.example.org",
                        webScheme = "https",
                        width = 800,
                        height = 300,
                        children = listOf(
                            ViewNodeSnapshot(
                                id = "captcha_email",
                                htmlTag = "input",
                                htmlAttrs = mapOf("type" to "email", "name" to "email"),
                                width = 400,
                                height = 60,
                            ),
                        ),
                    ),
                ),
            ),
        )
        val parsed = AssistStructureParser.parseSnapshots(
            callingPackage = "com.android.chrome",
            callingCertSha256 = chromeCert,
            roots = roots,
            screenWidth = 1080,
            screenHeight = 2400,
        )
        assertNotNull(parsed)
        assertEquals("https://accounts.nintendo.com", parsed!!.webOrigin)
        assertEquals("accounts.nintendo.com", parsed.webHost)
        assertEquals(listOf("nintendo_user", "nintendo_pass"), parsed.fields.map { it.id })

        // If the user focused a field inside an insecure http:// iframe, fail closed.
        val insecureFocused = listOf(
            ViewNodeSnapshot(
                id = "insecure_frame",
                webDomain = "insecure.example.com",
                webScheme = "http",
                children = listOf(
                    ViewNodeSnapshot(
                        id = "bad_u",
                        isFocused = true,
                        htmlTag = "input",
                        htmlAttrs = mapOf("type" to "text", "autocomplete" to "username"),
                        width = 400,
                        height = 60,
                    ),
                ),
            ),
        )
        assertNull(
            AssistStructureParser.parseSnapshots("com.android.chrome", chromeCert, insecureFocused)
        )
    }

    @Test
    fun chromeVirtualScrolledInputsAcceptedWhileNegativeAndZeroTrapsRejected() {
        val roots = listOf(
            ViewNodeSnapshot(
                id = "content_view",
                width = 1080,
                height = 2400,
                scrollY = 0,
                webDomain = "accounts.nintendo.com",
                webScheme = "https",
                children = listOf(
                    ViewNodeSnapshot(
                        id = "scrolled_user",
                        left = 40,
                        top = 2800,
                        width = 900,
                        height = 120,
                        htmlTag = "input",
                        htmlAttrs = mapOf("type" to "text", "autocomplete" to "username"),
                    ),
                    ViewNodeSnapshot(
                        id = "scrolled_pass",
                        left = 40,
                        top = 2960,
                        width = 900,
                        height = 120,
                        htmlTag = "input",
                        htmlAttrs = mapOf("type" to "password", "autocomplete" to "current-password"),
                    ),
                    ViewNodeSnapshot(
                        id = "css_hidden_negative",
                        left = 40,
                        top = -9999,
                        width = 900,
                        height = 120,
                        htmlTag = "input",
                        htmlAttrs = mapOf("type" to "password", "autocomplete" to "current-password"),
                    ),
                    ViewNodeSnapshot(
                        id = "css_hidden_zero",
                        left = 40,
                        top = 200,
                        width = 0,
                        height = 0,
                        htmlTag = "input",
                        htmlAttrs = mapOf("type" to "password", "autocomplete" to "current-password"),
                    ),
                ),
            ),
        )
        val parsed = AssistStructureParser.parseSnapshots(
            callingPackage = "com.android.chrome",
            callingCertSha256 = chromeCert,
            roots = roots,
            screenWidth = 1080,
            screenHeight = 2400,
        )
        assertNotNull(parsed)
        assertEquals(listOf("scrolled_user", "scrolled_pass"), parsed!!.fields.map { it.id })

        // Far-below-page unfocused CSS decoy must be rejected while focused/reasonable scrolled fields stay accepted.
        val deepDecoy = listOf(
            ViewNodeSnapshot(
                id = "deep_decoy",
                left = 40,
                top = 50000,
                width = 900,
                height = 120,
                webDomain = "accounts.nintendo.com",
                webScheme = "https",
                htmlTag = "input",
                htmlAttrs = mapOf("type" to "password", "autocomplete" to "current-password"),
            ),
        )
        assertNull(
            AssistStructureParser.parseSnapshots("com.android.chrome", chromeCert, deepDecoy, screenWidth = 1080, screenHeight = 2400)
        )
    }

    @Test
    fun wrapperWithNoFillableChildDoesNotEmitPhantomField() {
        val emptyWrapper = listOf(
            ViewNodeSnapshot(
                id = "label_wrapper",
                autofillType = View.AUTOFILL_TYPE_NONE,
                autofillHints = listOf(View.AUTOFILL_HINT_USERNAME),
                width = 400,
                height = 80,
                children = listOf(
                    ViewNodeSnapshot(
                        id = "static_label",
                        autofillType = View.AUTOFILL_TYPE_NONE,
                        width = 380,
                        height = 60,
                    ),
                ),
            ),
        )
        assertNull(AssistStructureParser.parseSnapshots("com.acme.app", bogusCert, emptyWrapper))
    }

    @Test
    fun obfuscatedMasksAreRejectedAndNewPasswordFieldsDetected() {
        assertTrue(AssistStructureParser.isObfuscatedMask("\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022"))
        assertTrue(AssistStructureParser.isObfuscatedMask("********"))
        assertTrue(AssistStructureParser.isObfuscatedMask("\u25cf\u25cf\u25cf\u25cf"))
        assertFalse(AssistStructureParser.isObfuscatedMask("\u2022\u2022\u2022"))
        assertFalse(AssistStructureParser.isObfuscatedMask("realPass!1"))

        val roots = listOf(
            ViewNodeSnapshot(
                id = "root",
                children = listOf(
                    ViewNodeSnapshot(
                        id = "u",
                        webDomain = "example.com",
                        webScheme = "https",
                        htmlTag = "input",
                        htmlAttrs = mapOf("type" to "text", "autocomplete" to "username"),
                        textValue = "alice@example.com",
                    ),
                    ViewNodeSnapshot(
                        id = "cur",
                        webDomain = "example.com",
                        webScheme = "https",
                        htmlTag = "input",
                        htmlAttrs = mapOf("type" to "password", "autocomplete" to "current-password"),
                        textValue = "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022",
                    ),
                    ViewNodeSnapshot(
                        id = "nxt",
                        webDomain = "example.com",
                        webScheme = "https",
                        htmlTag = "input",
                        htmlAttrs = mapOf("type" to "password", "autocomplete" to "new-password"),
                        textValue = "FreshSecret!2026",
                    ),
                    ViewNodeSnapshot(
                        id = "confirm",
                        webDomain = "example.com",
                        webScheme = "https",
                        autofillHints = listOf("password"),
                        hint = "Confirm password",
                        textValue = "FreshSecret!2026",
                    ),
                ),
            )
        )
        val parsed = AssistStructureParser.parseSnapshots("com.android.chrome", chromeCert, roots)
        assertNotNull(parsed)
        val pws = parsed!!.passwordFields
        assertEquals(3, pws.size)
        assertNull(pws[0].value)
        assertFalse(pws[0].isNewPassword)
        assertTrue(pws[1].isNewPassword)
        assertEquals("FreshSecret!2026", pws[1].value)
        assertTrue(pws[2].isNewPassword)
        assertEquals(2, parsed.newPasswordFields.size)
    }
}
