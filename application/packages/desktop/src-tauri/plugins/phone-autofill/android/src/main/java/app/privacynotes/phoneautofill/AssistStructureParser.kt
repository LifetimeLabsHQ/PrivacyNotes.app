package app.privacynotes.phoneautofill

import android.app.assist.AssistStructure
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.text.InputType
import android.view.View
import android.view.autofill.AutofillId
import androidx.annotation.RequiresApi
import java.security.MessageDigest

enum class ParsedFieldKind {
    USERNAME,
    PASSWORD,
    OTP,
}

/**
 * Pure data snapshot of one AssistStructure ViewNode so anti-spoofing logic
 * can be unit-tested exhaustively on the JVM without Android framework mocks.
 */
data class ViewNodeSnapshot(
    val id: String,
    val autofillId: AutofillId? = null,
    val visibility: Int = View.VISIBLE,
    val left: Int = 0,
    val top: Int = 0,
    val width: Int = 100,
    val height: Int = 40,
    val scrollX: Int = 0,
    val scrollY: Int = 0,
    val isFocused: Boolean = false,
    val webDomain: String? = null,
    val webScheme: String? = null,
    val autofillHints: List<String> = emptyList(),
    val inputType: Int = 0,
    val idEntry: String? = null,
    val hint: String? = null,
    val htmlTag: String? = null,
    val htmlAttrs: Map<String, String> = emptyMap(),
    val textValue: String? = null,
    val autofillType: Int = View.AUTOFILL_TYPE_TEXT,
    val children: List<ViewNodeSnapshot> = emptyList(),
)

data class ParsedField(
    val id: String,
    val autofillId: AutofillId?,
    val kind: ParsedFieldKind,
    val value: String?,
    val isNewPassword: Boolean = false,
)

data class ParsedAutofillRequest(
    val callingPackage: String,
    val callingCertSha256: String?,
    val isVerifiedBrowser: Boolean,
    val webOrigin: String?,
    val webHost: String?,
    val fields: List<ParsedField>,
    val ignoredAutofillIds: List<AutofillId> = emptyList(),
) {
    val usernameFields: List<ParsedField> get() = fields.filter { it.kind == ParsedFieldKind.USERNAME }
    val passwordFields: List<ParsedField> get() = fields.filter { it.kind == ParsedFieldKind.PASSWORD }
    val newPasswordFields: List<ParsedField> get() = fields.filter { it.kind == ParsedFieldKind.PASSWORD && it.isNewPassword }
    val otpFields: List<ParsedField> get() = fields.filter { it.kind == ParsedFieldKind.OTP }
    val hasFillableFields: Boolean get() = fields.isNotEmpty()
}

/**
 * Cert-pinned release-only browser allowlist authored from official vendor
 * signing fingerprints (no GPL third-party data files). WebView `webDomain`
 * values are ignored completely outside packages verified here.
 * Spec: docs/internal/plans/mobile-password-manager.md (decision D10 & section 4.3)
 */
object BrowserAllowlist {
    private val releaseCertsByPackage: Map<String, Set<String>> = mapOf(
        "com.android.chrome" to setOf(
            "f0fd6c5b410f25cb25c3b53346c8972fae30f8ee7411df910480ad6b2d60db83",
        ),
        "com.chrome.beta" to setOf(
            "da633d34b69e63ae2103b49d53ce052fc5f7f3c53aab94fdc2a208bdfd14249c",
            "3d7a1223019aa39d9ea0e3436ab7c0896bfb4fb679f4de5fe7c23f326c8f994a",
        ),
        "com.chrome.dev" to setOf(
            "9044ee5fee4bbc5e21dd44665431c4eb1f1f71a32716a0bc927bcbb39233cabf",
            "3d7a1223019aa39d9ea0e3436ab7c0896bfb4fb679f4de5fe7c23f326c8f994a",
        ),
        "com.chrome.canary" to setOf(
            "2019dfa1fb23efbf70c5bcd1443c5beab04f3f2ff4366e9ac1e3457639a24cfc",
        ),
        "org.mozilla.firefox" to setOf(
            "a78b62a5165b4494b2fead9e76a280d22d937fee6251aece599446b2ea319b04",
        ),
        "org.mozilla.firefox_beta" to setOf(
            "a78b62a5165b4494b2fead9e76a280d22d937fee6251aece599446b2ea319b04",
        ),
        "org.mozilla.fenix" to setOf(
            "5004779088e7f988d5bc5cc5f8798febf4f8cd084a1b2a46efd4c8ee4aeaf211",
        ),
        "com.microsoft.emmx" to setOf(
            "01e1999710a82c2749b4d50c445dc85d670b6136089d0a766a73827c82a1eac9",
        ),
        "com.brave.browser" to setOf(
            "9c2db70513515fdbfbbc585b3edf3d7123d4dc67c94ffd306361c1d79bbf18ac",
        ),
        "com.brave.browser_beta" to setOf(
            "9c2db70513515fdbfbbc585b3edf3d7123d4dc67c94ffd306361c1d79bbf18ac",
        ),
        "com.brave.browser_nightly" to setOf(
            "9c2db70513515fdbfbbc585b3edf3d7123d4dc67c94ffd306361c1d79bbf18ac",
        ),
        "app.vanadium.browser" to setOf(
            "c6adb8b83c6d4c17d292afde56fd488a51d316ff8f2c11c5410223bff8a7dbb3",
        ),
        "com.vivaldi.browser" to setOf(
            "e8a78544655ba8c09817f732768f5689b1662ec4b2bc5a0bc0ec138d33ca3d1e",
        ),
        "com.sec.android.app.sbrowser" to setOf(
            "34df0e7a9f1cf1892e45c056b4973cd81ccf148a4050d11aea4ac5a65f900a42",
        ),
        "com.duckduckgo.mobile.android" to setOf(
            "bb7bb31c573c46a1da7fc5c528a6acf432108456feec50810c7f33694eb3d2d4",
        ),
        "com.opera.browser" to setOf(
            "5d6afbf87f652af04647ada0df634cf22370900b164b09d50bd23aa2cb5285b8",
        ),
    )

    val packageNames: Set<String> get() = releaseCertsByPackage.keys

    fun isVerifiedBrowser(packageName: String?, certSha256Hex: String?): Boolean {
        if (packageName.isNullOrBlank() || certSha256Hex.isNullOrBlank()) return false
        val allowed = releaseCertsByPackage[packageName.lowercase()] ?: return false
        return allowed.contains(certSha256Hex.lowercase())
    }
}

interface PackageCertResolver {
    fun signingCertSha256(packageName: String): String?
}

object AndroidPackageCertResolver {
    fun signingCertSha256(context: Context, packageName: String): String? {
        return runCatching {
            val pm = context.packageManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
                val signingInfo = info.signingInfo ?: return null
                // Multi-signer packages are refused to avoid certificate-set confusion.
                if (signingInfo.hasMultipleSigners()) return null
                val sig = signingInfo.apkContentsSigners?.singleOrNull() ?: return null
                sha256Hex(sig.toByteArray())
            } else {
                @Suppress("DEPRECATION")
                val info = pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES)
                @Suppress("DEPRECATION")
                val sigs = info.signatures ?: return null
                if (sigs.size != 1) return null
                sha256Hex(sigs[0].toByteArray())
            }
        }.getOrNull()
    }

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) sb.append(String.format("%02x", b.toInt() and 0xFF))
        return sb.toString()
    }
}

/**
 * Parses Android AssistStructure trees with strict anti-spoofing invariants:
 * 1. `callingPackage` comes ONLY from `AssistStructure.activityComponent.packageName`.
 * 2. `webDomain` is ignored completely unless `callingPackage` + its SHA-256 signing
 *    certificate match `BrowserAllowlist`.
 * 3. Verified browsers must use `https` (or `http://localhost` / `127.0.0.1`) and must
 *    not mix distinct web domains across fillable nodes (anti cross-origin iframe).
 * 4. Invisible, zero-width, or zero-height fields (or fields under invisible ancestors)
 *    are never filled.
 */
object AssistStructureParser {
    private val PASSWORD_TOKENS = listOf("password", "passwd", "passcode", "pwd", "new-password", "current-password")
    private val NEW_PASSWORD_TOKENS = listOf("new-password", "new_password", "newpassword", "confirm", "retype", "repeat", "signup")
    private val USERNAME_TOKENS = listOf("username", "email", "e-mail", "login", "userid", "user_id", "account")
    private val OTP_TOKENS = listOf("one-time-code", "onetimecode", "totp", "2fa", "mfa", "otp", "verification_code")

    /** Rejects obfuscated password mask strings (length >= 4 of bullets/asterisks). */
    fun isObfuscatedMask(text: String): Boolean {
        if (text.length < 4) return false
        return text.all { it == '\u2022' || it == '*' || it == '\u25cf' || it == '\u25e6' }
    }

    internal fun isNewPasswordNode(node: ViewNodeSnapshot): Boolean {
        val ac = node.htmlAttrs["autocomplete"]?.lowercase() ?: ""
        if (ac.contains("new-password")) return true
        if (node.autofillHints.any { h ->
                val lower = h.lowercase()
                lower == "newpassword" || lower == "new-password" || lower.contains("new_password")
            }
        ) {
            return true
        }
        val combined = listOfNotNull(
            node.htmlAttrs["name"],
            node.htmlAttrs["id"],
            node.htmlAttrs["placeholder"],
            node.idEntry,
            node.hint,
        ).joinToString(" ").lowercase()
        return NEW_PASSWORD_TOKENS.any { combined.contains(it) }
    }

    @RequiresApi(Build.VERSION_CODES.O)
    fun parse(structure: AssistStructure, context: Context): ParsedAutofillRequest? {
        val callingPkg = structure.activityComponent?.packageName?.trim()
        if (callingPkg.isNullOrEmpty()) return null
        val certSha = AndroidPackageCertResolver.signingCertSha256(context, callingPkg)
        val dm = context.resources.displayMetrics
        val screenWidth = if (dm.widthPixels > 0) dm.widthPixels else Int.MAX_VALUE
        val screenHeight = if (dm.heightPixels > 0) dm.heightPixels else Int.MAX_VALUE
        val roots = mutableListOf<ViewNodeSnapshot>()
        for (i in 0 until structure.windowNodeCount) {
            val win = structure.getWindowNodeAt(i)
            val root = win.rootViewNode ?: continue
            roots.add(snapshotNode(root, "w$i"))
        }
        return parseSnapshots(
            callingPackage = callingPkg,
            callingCertSha256 = certSha,
            roots = roots,
            screenWidth = screenWidth,
            screenHeight = screenHeight,
            allowNullScheme = Build.VERSION.SDK_INT < Build.VERSION_CODES.P,
        )
    }

    @RequiresApi(Build.VERSION_CODES.O)
    private fun snapshotNode(node: AssistStructure.ViewNode, path: String): ViewNodeSnapshot {
        val attrs = mutableMapOf<String, String>()
        val html = node.htmlInfo
        html?.attributes?.forEach { pair ->
            val k = pair.first?.lowercase()
            val v = pair.second
            if (k != null && v != null) attrs[k] = v
        }
        val scheme = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) node.webScheme else null
        val children = ArrayList<ViewNodeSnapshot>(node.childCount)
        for (i in 0 until node.childCount) {
            val child = node.getChildAt(i) ?: continue
            children.add(snapshotNode(child, "$path.$i"))
        }
        val textVal = node.autofillValue?.takeIf { it.isText }?.textValue?.toString()
            ?: node.text?.toString()
        return ViewNodeSnapshot(
            id = path,
            autofillId = node.autofillId,
            visibility = node.visibility,
            left = node.left,
            top = node.top,
            width = node.width,
            height = node.height,
            scrollX = node.scrollX,
            scrollY = node.scrollY,
            isFocused = node.isFocused,
            webDomain = node.webDomain,
            webScheme = scheme,
            autofillHints = node.autofillHints?.toList().orEmpty(),
            inputType = node.inputType,
            idEntry = node.idEntry,
            hint = node.hint,
            htmlTag = html?.tag?.lowercase(),
            htmlAttrs = attrs,
            textValue = textVal,
            autofillType = node.autofillType,
            children = children,
        )
    }

    private data class CandidateField(
        val field: ParsedField,
        val origin: String?,
        val originInvalid: Boolean,
        val isFocused: Boolean,
    )

    private data class RedirectTarget(
        val node: ViewNodeSnapshot,
        val absLeft: Int,
        val absTop: Int,
    )

    private fun findFirstAutofillableChild(
        node: ViewNodeSnapshot,
        offsetX: Int,
        offsetY: Int,
    ): RedirectTarget? {
        for (child in node.children) {
            if (child.visibility != View.VISIBLE) continue
            if (!child.webDomain.isNullOrBlank()) continue
            val absLeft = offsetX + child.left
            val absTop = offsetY + child.top
            if (child.autofillType == View.AUTOFILL_TYPE_TEXT && child.width > 0 && child.height > 0) {
                return RedirectTarget(node = child, absLeft = absLeft, absTop = absTop)
            }
            val nested = findFirstAutofillableChild(
                node = child,
                offsetX = absLeft - child.scrollX,
                offsetY = absTop - child.scrollY,
            )
            if (nested != null) return nested
        }
        return null
    }

    /**
     * Pure JVM-testable parser implementing every Stage 3 anti-spoofing rule,
     * plus container-to-child redirection, focused-partition origin scoping
     * (never mixing origins in one response), and Chrome native 3P virtual bounds.
     */
    fun parseSnapshots(
        callingPackage: String?,
        callingCertSha256: String?,
        roots: List<ViewNodeSnapshot>,
        screenWidth: Int = Int.MAX_VALUE,
        screenHeight: Int = Int.MAX_VALUE,
        allowNullScheme: Boolean = false,
    ): ParsedAutofillRequest? {
        val pkg = callingPackage?.trim()?.lowercase()
        if (pkg.isNullOrEmpty()) return null
        val cert = callingCertSha256?.trim()?.lowercase()?.takeIf { it.length == 64 }
        val isBrowser = BrowserAllowlist.isVerifiedBrowser(pkg, cert)

        val candidates = mutableListOf<CandidateField>()
        val claimedNodeIds = mutableSetOf<String>()
        val claimedAutofillIds = mutableSetOf<AutofillId>()
        val allObservedAutofillIds = linkedSetOf<AutofillId>()

        fun boundsOk(
            absLeft: Int,
            absTop: Int,
            width: Int,
            height: Int,
            focused: Boolean,
            isVirtualWebInput: Boolean,
        ): Boolean {
            if (width <= 0 || height <= 0) return false
            val horizOk = absLeft < screenWidth && (absLeft + width) > 0
            if (!horizOk) return false
            if (focused) return true
            if (isVirtualWebInput) {
                // Chrome native 3P Autofill can emit document-relative top coordinates
                // for scrolled forms while leaving parent scrollY at 0. Still reject
                // negative off-screen / CSS-hidden coordinates and absurdly deep decoys.
                val maxDocumentTop = screenHeight.toLong() * 8L
                return (absTop + height) > 0 && absTop >= 0 && absTop.toLong() < maxDocumentTop
            }
            return absTop < screenHeight && (absTop + height) > 0
        }

        fun walk(
            node: ViewNodeSnapshot,
            parentVisible: Boolean,
            inheritedOrigin: String?,
            inheritedOriginInvalid: Boolean,
            offsetX: Int,
            offsetY: Int,
        ) {
            node.autofillId?.let { allObservedAutofillIds.add(it) }
            val visibleHere = parentVisible && node.visibility == View.VISIBLE
            var currentOrigin = inheritedOrigin
            var currentOriginInvalid = inheritedOriginInvalid
            val absLeft = offsetX + node.left
            val absTop = offsetY + node.top

            if (isBrowser && !node.webDomain.isNullOrBlank()) {
                val validated = validateBrowserOrigin(node.webDomain, node.webScheme, allowNullScheme)
                if (validated == null) {
                    currentOrigin = null
                    currentOriginInvalid = true
                } else {
                    currentOrigin = validated
                    currentOriginInvalid = false
                }
            }

            val childOffsetX = absLeft - node.scrollX
            val childOffsetY = absTop - node.scrollY

            if (visibleHere && node.id !in claimedNodeIds) {
                val kind = classifyField(node)
                if (kind != null) {
                    // When a wrapper container (autofillType == NONE, e.g. Jetpack Compose
                    // or Material TextInputLayout) holds the semantic hint, redirect fill to
                    // its first visible AUTOFILL_TYPE_TEXT child.
                    val redirected = if (node.autofillType == View.AUTOFILL_TYPE_NONE && node.children.isNotEmpty()) {
                        findFirstAutofillableChild(node, childOffsetX, childOffsetY)
                    } else {
                        null
                    }
                    val targetNode = redirected?.node ?: node
                    // A wrapper view with AUTOFILL_TYPE_NONE cannot accept text fills directly;
                    // if redirecting to an AUTOFILL_TYPE_TEXT child found nothing, skip it so
                    // non-fillable screens never surface a phantom autofill chip.
                    if (targetNode.autofillType == View.AUTOFILL_TYPE_TEXT) {
                        val targetLeft = redirected?.absLeft ?: absLeft
                        val targetTop = redirected?.absTop ?: absTop
                        val targetFocused = node.isFocused || targetNode.isFocused
                        val isVirtualWebInput = isBrowser && (node.htmlTag != null || targetNode.htmlTag != null)

                        if (
                            targetNode.id !in claimedNodeIds &&
                            boundsOk(
                                absLeft = targetLeft,
                                absTop = targetTop,
                                width = targetNode.width,
                                height = targetNode.height,
                                focused = targetFocused,
                                isVirtualWebInput = isVirtualWebInput,
                            )
                        ) {
                            claimedNodeIds.add(targetNode.id)
                            targetNode.autofillId?.let { claimedAutofillIds.add(it) }
                            val rawValue = targetNode.textValue ?: node.textValue
                            val cleanValue = rawValue?.takeUnless { isObfuscatedMask(it) }
                            candidates.add(
                                CandidateField(
                                    field = ParsedField(
                                        id = targetNode.id,
                                        autofillId = targetNode.autofillId,
                                        kind = kind,
                                        value = cleanValue,
                                        isNewPassword = kind == ParsedFieldKind.PASSWORD &&
                                            (isNewPasswordNode(node) || isNewPasswordNode(targetNode)),
                                    ),
                                    origin = currentOrigin,
                                    originInvalid = currentOriginInvalid,
                                    isFocused = targetFocused,
                                )
                            )
                        }
                    }
                }
            }

            for (child in node.children) {
                walk(
                    node = child,
                    parentVisible = visibleHere,
                    inheritedOrigin = currentOrigin,
                    inheritedOriginInvalid = currentOriginInvalid,
                    offsetX = childOffsetX,
                    offsetY = childOffsetY,
                )
            }
        }

        for (root in roots) {
            walk(
                node = root,
                parentVisible = true,
                inheritedOrigin = null,
                inheritedOriginInvalid = false,
                offsetX = 0,
                offsetY = 0,
            )
        }

        if (candidates.isEmpty()) return null

        if (isBrowser) {
            val focusedCandidate = candidates.firstOrNull { it.isFocused }
            val selectedOrigin: String
            val selectedCandidates: List<CandidateField>
            if (focusedCandidate != null) {
                // Focused-partition scoping: trust ONLY the focused field's verified origin
                // so unrelated off-form iframes (ads, CAPTCHA, about:blank) never nuke a
                // legitimate login form, while still guaranteeing zero cross-origin mixing.
                if (focusedCandidate.originInvalid || focusedCandidate.origin == null) return null
                selectedOrigin = focusedCandidate.origin
                selectedCandidates = candidates.filter { !it.originInvalid && it.origin == selectedOrigin }
            } else {
                // Without focus, reject if any fillable field carries an unsafe/missing origin
                // or if fillable fields span multiple distinct origins (cross-origin iframe trap).
                if (candidates.any { it.originInvalid || it.origin == null }) return null
                val distinctOrigins = candidates.mapNotNull { it.origin }.toSet()
                if (distinctOrigins.size != 1) return null
                selectedOrigin = distinctOrigins.first()
                selectedCandidates = candidates
            }

            val host = SiteMatcher.matchableHost(selectedOrigin) ?: return null
            val selectedFields = selectedCandidates.map { it.field }
            val keptAutofillIds = selectedFields.mapNotNull { it.autofillId }.toSet()
            val ignoredIds = allObservedAutofillIds.filter { it !in keptAutofillIds }
            return ParsedAutofillRequest(
                callingPackage = pkg,
                callingCertSha256 = cert,
                isVerifiedBrowser = true,
                webOrigin = selectedOrigin,
                webHost = host,
                fields = selectedFields,
                ignoredAutofillIds = ignoredIds,
            )
        }

        // Non-browser caller: webDomain is NEVER trusted or exposed.
        val selectedFields = candidates.map { it.field }
        val keptAutofillIds = selectedFields.mapNotNull { it.autofillId }.toSet()
        val ignoredIds = allObservedAutofillIds.filter { it !in keptAutofillIds }
        return ParsedAutofillRequest(
            callingPackage = pkg,
            callingCertSha256 = cert,
            isVerifiedBrowser = false,
            webOrigin = null,
            webHost = null,
            fields = selectedFields,
            ignoredAutofillIds = ignoredIds,
        )
    }

    internal fun validateBrowserOrigin(
        rawDomain: String,
        rawScheme: String?,
        allowNullScheme: Boolean = false,
    ): String? {
        val domain = rawDomain.trim().lowercase().trimEnd('.')
        if (domain.isEmpty() || domain.contains('/') || domain.contains(' ') || domain.contains('@')) {
            return null
        }
        val scheme = rawScheme?.trim()?.lowercase()
        val effectiveScheme = when {
            scheme == "https" -> "https"
            scheme == "http" && (domain == "localhost" || domain == "127.0.0.1") -> "http"
            scheme == null && allowNullScheme -> "https" // API 26-27 only (ViewNode.webScheme added in API 28)
            else -> return null
        }
        val candidate = "$effectiveScheme://$domain"
        val parsedHost = SiteMatcher.matchableHost(candidate) ?: return null
        if (parsedHost != domain) return null
        return candidate
    }

    private fun classifyField(node: ViewNodeSnapshot): ParsedFieldKind? {
        if (node.autofillType != View.AUTOFILL_TYPE_TEXT && node.autofillType != View.AUTOFILL_TYPE_NONE) {
            // Non-text controls (toggles, lists, dates) are never login text fields.
            return null
        }
        if (node.htmlTag != null && node.htmlTag != "input") {
            return null
        }
        val htmlType = node.htmlAttrs["type"]?.lowercase()
        if (htmlType != null && htmlType in setOf("hidden", "submit", "button", "checkbox", "radio", "file", "image", "reset", "search")) {
            return null
        }

        // 1. Explicit HTML autocomplete or type
        val ac = node.htmlAttrs["autocomplete"]?.lowercase() ?: ""
        if (ac.contains("one-time-code")) return ParsedFieldKind.OTP
        if (htmlType == "password" || ac.contains("password")) return ParsedFieldKind.PASSWORD
        if (ac.contains("username") || ac.contains("email")) return ParsedFieldKind.USERNAME

        // 2. Explicit Android autofillHints (View.AUTOFILL_HINT_EMAIL_ADDRESS is camelCase "emailAddress")
        val hints = node.autofillHints.map { it.lowercase() }
        if (hints.any { it == "2faappotp" || it == "smsotpcode" || it.contains("otp") || it.contains("one-time") }) {
            return ParsedFieldKind.OTP
        }
        if (hints.any { it == "password" || it == "newpassword" || it.contains("password") }) {
            return ParsedFieldKind.PASSWORD
        }
        if (hints.any {
                it == "username" ||
                    it == "emailaddress" ||
                    it == "newusername"
            }
        ) {
            return ParsedFieldKind.USERNAME
        }

        // 3. Android InputType password variation
        val cls = node.inputType and InputType.TYPE_MASK_CLASS
        val variation = node.inputType and InputType.TYPE_MASK_VARIATION
        if (cls == InputType.TYPE_CLASS_TEXT && (
                variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
                    variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD ||
                    variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                )
        ) {
            return ParsedFieldKind.PASSWORD
        }
        if (cls == InputType.TYPE_CLASS_NUMBER && variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD) {
            return ParsedFieldKind.PASSWORD
        }

        // 4. Heuristics on HTML name/id/placeholder, Android idEntry, and hint
        val combined = listOfNotNull(
            node.htmlAttrs["name"],
            node.htmlAttrs["id"],
            node.htmlAttrs["placeholder"],
            node.idEntry,
            node.hint,
        ).joinToString(" ").lowercase()

        if (combined.isBlank()) {
            if (htmlType == "email") return ParsedFieldKind.USERNAME
            if (cls == InputType.TYPE_CLASS_TEXT && (
                    variation == InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS ||
                        variation == InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS
                    )
            ) {
                return ParsedFieldKind.USERNAME
            }
            return null
        }

        if (OTP_TOKENS.any { combined.contains(it) }) return ParsedFieldKind.OTP
        if (PASSWORD_TOKENS.any { combined.contains(it) }) return ParsedFieldKind.PASSWORD
        if (htmlType == "email" || USERNAME_TOKENS.any { combined.contains(it) }) {
            if (combined.contains("search")) return null
            return ParsedFieldKind.USERNAME
        }
        return null
    }
}
