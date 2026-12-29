package app.privacynotes.phoneautofill

import org.json.JSONArray
import org.json.JSONObject
import java.net.IDN
import java.nio.charset.StandardCharsets

/**
 * The CXF 1.0 document of the fill copy's logins, matching the web export
 * (`export/cxf.ts`); both are checked against `tools/fixtures/cxf-login-kat.json`.
 * A website that does not parse goes out as a custom field, not a refusal.
 */
object CxfBuilder {
    /** The largest document handed to the importing app, in UTF-8 bytes. */
    const val MAX_CXF_JSON_BYTES = 8 * 1024 * 1024

    class TooLargeException : Exception("credential exchange document over 8 MiB")

    // The labels of the custom fields that hold what CXF has no slot for, as
    // the web export names them (`DEMOTED_LABELS` in export/cxf.ts).
    private const val LABEL_WEBSITE = "Website"
    private const val LABEL_TOTP = "Authenticator key"

    private val HAS_SCHEME = Regex("^[a-z][a-z0-9+.-]*://", RegexOption.IGNORE_CASE)
    // Printable ASCII a URL may hold as typed (the web export's URL_AS_TYPED).
    private val URL_AS_TYPED = Regex("^[!#-;=?-\\[\\]_a-z~]+$")
    private val IP_HOST = Regex("^(?:\\d{1,3}(?:\\.\\d{1,3}){3}|\\[.*])$")
    // The certificate digest in either case, as `SiteMatcher` compares it.
    private val ANDROID_APP = Regex("^androidapp://([A-Za-z0-9_]+(?:\\.[A-Za-z0-9_]+)+)(?:#sha256:([0-9a-fA-F]{64}))?$")
    private val URL_PARTS = Regex("^([a-z][a-z0-9+.-]*)://([^/?#]*)([^?#]*)(\\?[^#]*)?(#.*)?$", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
    private val DNS_HOST = Regex("^[a-z0-9_.-]+$")
    private val IPV6_HOST = Regex("^\\[[0-9a-f:.]+]$")
    // The four characters IDNA 2003 (`java.net.IDN`) maps and the URL standard's
    // UTS 46 keeps: the two name other domains, so such a host is not converted.
    private val IDNA_DEVIATIONS = Regex("[\\u00DF\\u03C2\\u200C\\u200D]")
    // What the URL standard percent-encodes, beyond controls, space and non-ASCII.
    private const val PATH_ESCAPES = "\"<>`{}"
    private const val QUERY_ESCAPES = "\"<>'"
    private const val FRAGMENT_ESCAPES = "\"<>`"
    private const val HEX = "0123456789ABCDEF"
    private val ANDROID_ANY = Regex("^android", RegexOption.IGNORE_CASE)
    private val CONTROL_CHARS = Regex("[\\u0000-\\u001f\\u007f]")

    /** The document as JSON text, refused over [MAX_CXF_JSON_BYTES]. */
    fun encode(entries: List<FillLoginEntry>, nowSeconds: Long, accountId: String, types: Set<String>? = null): String {
        val text = build(entries, nowSeconds, accountId, types).toString()
        if (text.toByteArray(StandardCharsets.UTF_8).size > MAX_CXF_JSON_BYTES) throw TooLargeException()
        return text
    }

    /** The document of `entries`: one account `accountId`, every item dated `nowSeconds`
     *  (the fill copy keeps no dates). With `types`, only credentials of those
     *  CXF types go out, and an item left with none is left out. */
    fun build(entries: List<FillLoginEntry>, nowSeconds: Long, accountId: String, types: Set<String>? = null): JSONObject {
        val items = JSONArray()
        for (entry in entries) item(entry, nowSeconds, types)?.let { items.put(it) }
        val account = JSONObject()
            .put("id", accountId)
            .put("username", "")
            .put("email", "")
            .put("collections", JSONArray())
            .put("items", items)
        return JSONObject()
            .put("version", JSONObject().put("major", 1).put("minor", 0))
            .put("exporterRpId", "privacynotes.app")
            .put("exporterDisplayName", "PrivacyNotes")
            .put("timestamp", nowSeconds)
            .put("accounts", JSONArray().put(account))
    }

    private fun item(entry: FillLoginEntry, now: Long, types: Set<String>?): JSONObject? {
        if (entry.touchesShared) return null
        fun wants(type: String) = types == null || type in types
        val demoted = mutableListOf<JSONObject>()
        val urls = entry.urls.map { value ->
            val raw = value.trim()
            val pin = ANDROID_APP.matchEntire(raw)?.groups?.get(2)?.value
            if (pin == null) raw else raw.dropLast(pin.length) + pin.lowercase()
        }
        val scope = scopeOf(urls, demoted)
        val credentials = JSONArray()
        if (wants("basic-auth")) basicAuth(entry)?.let { credentials.put(it) }
        // A key that does not read as TOTP goes out hidden only to an importer that asked for TOTP.
        if (wants("totp")) totp(entry.totp, entry.username, demoted)?.let { credentials.put(it) }
        if (wants("passkey") && !CredManVerifier.isAppBoundLogin(entry.copy(urls = urls))) for (p in entry.passkeys) credentials.put(passkey(p))
        // The request's type list is a filter: an importer that asked for no
        // custom fields gets none, a website or key that did not fit included.
        if (wants("custom-fields") && demoted.isNotEmpty()) {
            credentials.put(JSONObject().put("type", "custom-fields").put("fields", JSONArray(demoted)))
        }
        if (types != null && credentials.length() == 0) return null
        return JSONObject()
            .put("id", idOf(entry.item))
            .put("creationAt", now)
            .put("modifiedAt", now)
            .put("title", entry.name)
            .put("favorite", entry.pinned)
            .put("tags", JSONArray())
            .put("scope", scope)
            .put("credentials", credentials)
    }

    private fun field(value: String, fieldType: String, label: String? = null): JSONObject =
        JSONObject().put("fieldType", fieldType).put("value", value).apply { if (label != null) put("label", label) }

    private fun basicAuth(entry: FillLoginEntry): JSONObject? {
        if (entry.username.isEmpty() && entry.password.isEmpty()) return null
        return JSONObject().put("type", "basic-auth").apply {
            if (entry.username.isNotEmpty()) put("username", field(entry.username, "string"))
            if (entry.password.isNotEmpty()) put("password", field(entry.password, "concealed-string"))
        }
    }

    /** A UUID as its 16 bytes, any other id as its text, in unpadded base64url. */
    internal fun idOf(id: String): String {
        val isUuid = id == id.lowercase() && FillCrypto.isValidUuid(id)
        val bytes = if (isUuid) PasskeyAuthenticator.hexToBytes(id.replace("-", "")) else id.toByteArray(StandardCharsets.UTF_8)
        return PnBase64.encodeUrl(bytes)
    }

    /**
     * A stored website as a URL every reader's decoder accepts, or null, which
     * then goes out as a custom field. Only http or https, no user info, a port
     * from 0 to 65535, a domain or IP host. Printable ASCII goes out as typed;
     * anything else as the web export's `new URL(...).href` writes it.
     */
    internal fun webUrl(raw: String): String? {
        if (CONTROL_CHARS.containsMatchIn(raw) || '\\' in raw) return null
        val hasScheme = HAS_SCHEME.containsMatchIn(raw)
        val parts = URL_PARTS.matchEntire(if (hasScheme) raw else "https://$raw") ?: return null
        val (typedScheme, authority, path, query, fragment) = parts.destructured
        if ('@' in authority) return null
        val bracket = authority.startsWith("[")
        val colon = if (bracket) authority.indexOf("]:").let { if (it < 0) -1 else it + 1 } else authority.lastIndexOf(':')
        val host = asciiHost(if (colon < 0) authority else authority.substring(0, colon)) ?: return null
        val scheme = when {
            hasScheme -> typedScheme.lowercase()
            IP_HOST.matches(host) -> "http"
            else -> "https"
        }
        if (scheme != "http" && scheme != "https") return null
        val port = if (colon < 0) "" else portOf(authority.substring(colon + 1), if (scheme == "https") 443 else 80) ?: return null
        val typed = if (hasScheme) raw else "$scheme://$raw"
        if (URL_AS_TYPED.matches(typed)) return typed
        val encodedPath = percentEncode(path, PATH_ESCAPES)?.ifEmpty { "/" } ?: return null
        val encodedQuery = percentEncode(query, QUERY_ESCAPES) ?: return null
        val encodedFragment = percentEncode(fragment, FRAGMENT_ESCAPES) ?: return null
        return "$scheme://$host$port$encodedPath$encodedQuery$encodedFragment"
    }

    /** A host as ASCII: an IPv6 literal as it is, a domain through IDNA. */
    private fun asciiHost(host: String): String? {
        if (host.startsWith("[")) return host.lowercase().takeIf { IPV6_HOST.matches(it) }
        if (host.isEmpty() || IDNA_DEVIATIONS.containsMatchIn(host)) return null
        val ascii = runCatching { IDN.toASCII(host) }.getOrNull()?.lowercase() ?: return null
        return ascii.takeIf { DNS_HOST.matches(it) }
    }

    /** `:<port>`, or nothing for no port or the scheme's own; null when it is no port. */
    private fun portOf(typed: String, defaultPort: Int): String? {
        if (typed.isEmpty()) return ""
        if (typed.length > 5 || !typed.all { it in '0'..'9' }) return null
        val port = typed.toInt()
        if (port > 65535) return null
        return if (port == defaultPort) "" else ":$port"
    }

    /** Space, non-ASCII and `escapes` as UTF-8 `%XX`; null on a lone surrogate. */
    private fun percentEncode(text: String, escapes: String): String? {
        val out = StringBuilder(text.length)
        var i = 0
        while (i < text.length) {
            val cp = text.codePointAt(i)
            val chars = Character.charCount(cp)
            if (cp in 0xD800..0xDFFF) return null
            if (cp <= 0x20 || cp >= 0x7F || escapes.indexOf(cp.toChar()) >= 0) {
                for (b in String(Character.toChars(cp)).toByteArray(StandardCharsets.UTF_8)) {
                    val v = b.toInt() and 0xFF
                    out.append('%').append(HEX[v shr 4]).append(HEX[v and 0xF])
                }
            } else {
                out.append(cp.toChar())
            }
            i += chars
        }
        return out.toString()
    }

    private fun scopeOf(entries: List<String>, demoted: MutableList<JSONObject>): JSONObject {
        val urls = LinkedHashSet<String>()
        val apps = JSONArray()
        for (raw in entries) {
            if (raw.isEmpty()) continue
            val app = ANDROID_APP.matchEntire(raw)
            if (app != null) {
                val obj = JSONObject().put("bundleId", app.groupValues[1])
                val certHex = app.groupValues[2]
                if (certHex.isNotEmpty()) {
                    val fingerprint = PnBase64.encodeUrl(PasskeyAuthenticator.hexToBytes(certHex))
                    obj.put("certificate", JSONObject().put("fingerprint", fingerprint).put("hashAlg", "sha256"))
                }
                apps.put(obj)
                continue
            }
            val url = if (ANDROID_ANY.containsMatchIn(raw)) null else webUrl(raw)
            if (url != null) urls.add(url) else demoted.add(field(raw, "string", LABEL_WEBSITE))
        }
        return JSONObject().put("urls", JSONArray(urls.toList())).put("androidApps", apps)
    }

    private fun cleanLabel(s: String, maxLen: Int): String = s.replace(CONTROL_CHARS, "").trim().take(maxLen)

    /** The issuer and account an `otpauth://` URI names, as the web's `parseTotpScan` reads them. */
    private fun otpauthNames(raw: String): Pair<String, String> {
        val uri = TotpGenerator.otpauthUri(raw) ?: return "" to ""
        val path = (uri.path ?: "").trimStart('/')
        val colon = path.indexOf(':')
        val labelIssuer = if (colon >= 0) cleanLabel(path.substring(0, colon), 120) else ""
        val account = cleanLabel(if (colon >= 0) path.substring(colon + 1) else path, 200)
        val queryIssuer = cleanLabel(TotpGenerator.parseQuery(uri.rawQuery ?: "")["issuer"] ?: "", 120)
        return queryIssuer.ifEmpty { labelIssuer } to account
    }

    /** The login's authenticator key as a `totp` credential. One that does not
     *  read as a TOTP key goes into `demoted` as a hidden custom field. */
    private fun totp(totp: String, username: String, demoted: MutableList<JSONObject>): JSONObject? {
        val trimmed = totp.trim()
        if (trimmed.isEmpty()) return null
        return TotpGenerator.withParams(trimmed) { params ->
            val (issuer, account) = if (trimmed.lowercase().startsWith("otpauth://")) otpauthNames(trimmed) else "" to ""
            val name = account.ifEmpty { username }
            JSONObject()
                .put("type", "totp")
                .put("secret", TotpGenerator.encodeBase32(params.secret))
                .put("period", params.period)
                .put("digits", params.digits)
                .put("algorithm", params.algorithm.lowercase())
                .apply {
                    if (name.isNotEmpty()) put("username", name)
                    if (issuer.isNotEmpty()) put("issuer", issuer)
                }
        } ?: run {
            demoted.add(field(totp, "concealed-string", LABEL_TOTP))
            null
        }
    }

    /** The PRF secret goes out as both HMAC secrets: readers take the pair or nothing. */
    private fun passkey(p: FillSitePasskey): JSONObject {
        val hasPrf = runCatching { PnBase64.decodeUrl(p.prfSecret).size == 32 }.getOrDefault(false)
        return JSONObject()
            .put("type", "passkey")
            .put("credentialId", p.credentialId)
            .put("rpId", p.rpId)
            .put("username", p.userName)
            .put("userDisplayName", p.displayName)
            .put("userHandle", p.userHandle)
            .put("key", p.key)
            .apply {
                if (hasPrf) {
                    val hmac = JSONObject()
                        .put("algorithm", "hmac-sha256")
                        .put("credWithUV", p.prfSecret)
                        .put("credWithoutUV", p.prfSecret)
                    put("fido2Extensions", JSONObject().put("hmacCredentials", hmac))
                }
            }
    }
}
