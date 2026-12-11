package app.privacynotes.phoneautofill

import com.google.crypto.tink.subtle.Hkdf
import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

private val PHONE_PROOF_INFO = "privacynotes-phone-loginedit-proof-v1".toByteArray(StandardCharsets.UTF_8)

/**
 * Deterministic sorted-key JSON serializer matching phoneFill.ts and FillCryptoProof.swift.
 */
fun FillCrypto.canonicalJson(value: Any?): String {
    return when (value) {
        null, JSONObject.NULL -> "null"
        is Boolean -> if (value) "true" else "false"
        is Number -> {
            val d = value.toDouble()
            if (value is Long || value is Int || value is Short || value is Byte) {
                value.toString()
            } else if (d == Math.floor(d) && Math.abs(d) < 9_007_199_254_740_992.0) {
                value.toLong().toString()
            } else {
                value.toString()
            }
        }
        is String -> jsonEscape(value)
        is JSONArray -> {
            val sb = StringBuilder("[")
            for (i in 0 until value.length()) {
                if (i > 0) sb.append(',')
                sb.append(canonicalJson(value.get(i)))
            }
            sb.append(']')
            sb.toString()
        }
        is List<*> -> {
            val sb = StringBuilder("[")
            value.forEachIndexed { idx, elem ->
                if (idx > 0) sb.append(',')
                sb.append(canonicalJson(elem))
            }
            sb.append(']')
            sb.toString()
        }
        is JSONObject -> {
            val keys = mutableListOf<String>()
            val it = value.keys()
            while (it.hasNext()) keys.add(it.next())
            keys.sort()
            val sb = StringBuilder("{")
            keys.forEachIndexed { idx, k ->
                if (idx > 0) sb.append(',')
                sb.append(jsonEscape(k)).append(':').append(canonicalJson(value.get(k)))
            }
            sb.append('}')
            sb.toString()
        }
        is Map<*, *> -> {
            val keys = value.keys.filterIsInstance<String>().sorted()
            val sb = StringBuilder("{")
            var first = true
            for (k in keys) {
                val v = value[k] ?: continue
                if (!first) sb.append(',')
                first = false
                sb.append(jsonEscape(k)).append(':').append(canonicalJson(v))
            }
            sb.append('}')
            sb.toString()
        }
        else -> throw IllegalArgumentException("unsupported canonicalJson type: ${value.javaClass}")
    }
}

private fun FillCrypto.jsonEscape(s: String): String {
    val sb = StringBuilder(s.length + 2).append('"')
    for (ch in s) {
        when (ch) {
            '"' -> sb.append("\\\"")
            '\\' -> sb.append("\\\\")
            '\b' -> sb.append("\\b")
            '\u000C' -> sb.append("\\f")
            '\n' -> sb.append("\\n")
            '\r' -> sb.append("\\r")
            '\t' -> sb.append("\\t")
            else -> {
                if (ch.code < 0x20) {
                    sb.append(String.format("\\u%04x", ch.code))
                } else {
                    sb.append(ch)
                }
            }
        }
    }
    return sb.append('"').toString()
}

fun FillCrypto.phoneLoginEditProof(
    fillKey: ByteArray,
    account: String,
    rowId: String,
    itemId: String,
    editObject: JSONObject,
): String {
    require(fillKey.size == 32 && isValidAccount(account)) { "bad phoneProof args" }
    val stripped = JSONObject(editObject.toString())
    stripped.remove("phoneProof")
    val canonical = canonicalJson(stripped)
    val payloadHash = MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray(StandardCharsets.UTF_8))

    val proofKey = Hkdf.computeHkdf("HMACSHA256", fillKey, ByteArray(0), PHONE_PROOF_INFO, 32)
    return try {
        val head = "$account|$rowId|$itemId|".toByteArray(StandardCharsets.UTF_8)
        val msg = ByteArray(head.size + payloadHash.size)
        System.arraycopy(head, 0, msg, 0, head.size)
        System.arraycopy(payloadHash, 0, msg, head.size, payloadHash.size)
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(proofKey, "HmacSHA256"))
        PnBase64.encodeUrl(mac.doFinal(msg))
    } finally {
        zeroize(proofKey)
    }
}
