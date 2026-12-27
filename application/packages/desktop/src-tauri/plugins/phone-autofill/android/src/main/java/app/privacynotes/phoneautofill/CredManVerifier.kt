package app.privacynotes.phoneautofill

import org.json.JSONObject
import java.net.URI
import java.security.MessageDigest
import java.util.Locale

data class VerifiedCallerOrigin(
    val origin: String,
    val host: String?,
    val isNativeApk: Boolean,
    val apkKeyHash: String?,
    val certSha256Hex: String?,
) {
    fun appBindings(pkg: String): List<String> {
        if (!isNativeApk || apkKeyHash.isNullOrBlank() || certSha256Hex.isNullOrBlank()) return emptyList()
        return listOf(apkKeyHash, "androidapp://$pkg#sha256:$certSha256Hex")
    }
}

/**
 * Pure JVM-testable origin, RP ID, and PRF gating helpers for Android
 * Credential Manager (`PasskeyActivity`). Security invariants:
 * - Browser origins are trusted ONLY when returned by `CallingAppInfo.getOrigin(...)`
 *   using Google's `fido2_privileged_google.json` allowlist, and must be `https://`
 *   (or `http://localhost`) with `rpId` the host or a parent domain (never an IP or public suffix).
 * - Native APK callers use `android:apk-key-hash:<b64url(sha256(cert))>` computed from
 *   `request.callingAppInfo.signingInfo` (single signer only).
 * - WebAuthn `extensions.prf` is ALWAYS refused for `android:apk-key-hash:` callers.
 */
sealed class OriginResolution {
    data class Browser(val origin: String, val host: String) : OriginResolution()
    object NativeApk : OriginResolution()
    object Reject : OriginResolution()
}

object CredManVerifier {
    fun challenge(request: JSONObject?): ByteArray? {
        val value = request?.opt("challenge") as? String ?: return null
        return runCatching { PnBase64.decodeUrl(value) }.getOrNull()?.takeIf { it.isNotEmpty() }
    }

    fun matchesOrigin(origin: String, rpId: String): Boolean {
        if (origin.startsWith("android:apk-key-hash:")) {
            val hash = origin.removePrefix("android:apk-key-hash:")
            return runCatching {
                val bytes = PnBase64.decodeUrl(hash)
                bytes.size == 32 && PnBase64.encodeUrl(bytes) == hash
            }.getOrDefault(false)
        }
        return rpIdMatchesBrowserHost(rpId, isValidBrowserOrigin(origin) ?: return false)
    }

    /**
     * Enforces strict separation between privileged browser callers and native APK
     * callers: when `callingAppInfo.isOriginPopulated()` is true, a caller MUST pass
     * privileged allowlist verification (`privilegedOrigin != null`) and NEVER fall
     * back to native APK mode.
     */
    fun resolveOriginMode(isOriginPopulated: Boolean, privilegedOrigin: String?): OriginResolution {
        if (isOriginPopulated) {
            val raw = privilegedOrigin?.trim()
            if (raw.isNullOrEmpty()) return OriginResolution.Reject
            val host = isValidBrowserOrigin(raw) ?: return OriginResolution.Reject
            return OriginResolution.Browser(origin = raw, host = host)
        }
        return OriginResolution.NativeApk
    }

    /**
     * Native APK callers MUST NEVER supply a precomputed `clientDataHash`; otherwise
     * an unprivileged APK could forge a hash over any web origin (`https://github.com`).
     */
    fun canAcceptClientDataHash(caller: VerifiedCallerOrigin, clientDataHash: ByteArray?): Boolean {
        if (clientDataHash == null) return true
        return !caller.isNativeApk && clientDataHash.size == 32
    }

    fun apkKeyHashFromCert(certDer: ByteArray): Pair<String, String> {
        val digest = MessageDigest.getInstance("SHA-256").digest(certDer)
        val hex = digest.joinToString("") { "%02x".format(it) }
        val apkHash = "android:apk-key-hash:${PnBase64.encodeUrl(digest)}"
        return apkHash to hex
    }

    fun isValidBrowserOrigin(origin: String): String? {
        val trimmed = origin.trim()
        val uri = try {
            URI(trimmed)
        } catch (_: Exception) {
            return null
        }
        val scheme = uri.scheme?.lowercase(Locale.US) ?: return null
        val host = uri.host?.lowercase(Locale.US)?.trimEnd('.') ?: return null
        if (host.isEmpty()) return null
        val isHttps = scheme == "https"
        val isLocalhost = scheme == "http" && host == "localhost"
        if (!isHttps && !isLocalhost) return null
        return host
    }

    /**
     * Checks that `rpId` is a valid domain equal to `browserHost` or a parent domain
     * of `browserHost` (and not a bare public suffix).
     */
    fun rpIdMatchesBrowserHost(rpId: String, browserHost: String): Boolean {
        val rp = rpId.lowercase(Locale.US).trimEnd('.')
        val host = browserHost.lowercase(Locale.US).trimEnd('.')
        if (!PasskeyAuthenticator.isValidRpId(rp) || host.isEmpty()) return false
        if (rp == host) return true
        val tenant = SiteMatcher.registrableDomain(host) ?: return false
        return host.endsWith(".$rp") && SiteMatcher.registrableDomain(rp) == tenant
    }

    /**
     * Checks whether a stored login entry explicitly binds this native APK caller
     * (`android:apk-key-hash:<b64url>` OR `androidapp://<pkg>#sha256:<hex>`).
     */
    fun loginMatchesNativeApk(
        entry: FillLoginEntry,
        callingPackage: String,
        apkKeyHash: String,
        certSha256Hex: String,
    ): Boolean {
        val pinnedPkg = "androidapp://${callingPackage.lowercase(Locale.US)}#sha256:${certSha256Hex.lowercase(Locale.US)}"
        return entry.urls.any { raw ->
            val u = raw.trim()
            u == apkKeyHash || u.equals(pinnedPkg, ignoreCase = true)
        }
    }

    private val ANDROID_CERT_APP_RE = Regex("^androidapp://[A-Za-z0-9_]+(?:\\.[A-Za-z0-9_]+)+#sha256:[0-9a-f]{64}$")
    private val ANDROID_APK_KEY_HASH_RE = Regex("^android:apk-key-hash:[A-Za-z0-9_-]{43}$")
    private val ANDROID_PREFIX_RE = Regex("^android(?:app)?:", RegexOption.IGNORE_CASE)

    /**
     * True for a login only an Android app vouches for: a cert-bound app URI and
     * no web address. Its passkeys came from that app, whose RP ID claim nothing
     * checked (D10: no Digital Asset Links fetch), so a browser is never offered
     * them. Mirrors `isAppBoundLogin` in packages/shared/src/extension.ts.
     */
    fun isAppBoundLogin(entry: FillLoginEntry): Boolean {
        var app = false
        for (raw in entry.urls) {
            val u = raw.trim()
            if (u.isEmpty()) continue
            if (u.length <= 4096 && (ANDROID_CERT_APP_RE.matches(u) || ANDROID_APK_KEY_HASH_RE.matches(u))) {
                app = true
            } else if (!ANDROID_PREFIX_RE.containsMatchIn(u)) {
                return false
            }
        }
        return app
    }

    /**
     * Parses WebAuthn `extensions.prf` from Credential Manager request JSON.
     * ALWAYS returns `(requested = false, eval = null)` when `isNativeApk == true` (Trap 9).
     */
    fun extractPrfRequest(
        requestJson: JSONObject,
        credentialIdB64Url: String?,
        isNativeApk: Boolean,
    ): Pair<Boolean, PasskeyPrfValues?> {
        if (isNativeApk) return false to null
        val exts = requestJson.optJSONObject("extensions") ?: return false to null
        if (!exts.has("prf")) return false to null
        val prfObj = exts.optJSONObject("prf") ?: return true to null

        var chosen: JSONObject? = null
        if (!credentialIdB64Url.isNullOrBlank()) {
            val byCred = prfObj.optJSONObject("evalByCredential")
            if (byCred != null && byCred.has(credentialIdB64Url)) {
                chosen = byCred.optJSONObject(credentialIdB64Url)
            }
        }
        if (chosen == null) {
            chosen = prfObj.optJSONObject("eval")
        }
        if (chosen == null) return true to null
        val firstStr = chosen.optString("first", "")
        if (firstStr.isEmpty()) return true to null
        val firstBytes = runCatching { PnBase64.decodeUrl(firstStr) }.getOrNull() ?: return true to null
        val secondStr = chosen.optString("second", "")
        val secondBytes = if (secondStr.isNotEmpty()) runCatching { PnBase64.decodeUrl(secondStr) }.getOrNull() else null
        return true to PasskeyPrfValues(first = firstBytes, second = secondBytes)
    }

    fun parseAllowCredentialIds(requestJson: JSONObject): Set<String> {
        val arr = requestJson.optJSONArray("allowCredentials") ?: return emptySet()
        val out = mutableSetOf<String>()
        for (i in 0 until arr.length()) {
            val id = arr.optJSONObject(i)?.optString("id", "")?.trim().orEmpty()
            if (id.isNotEmpty()) out.add(id)
        }
        return out
    }
}
