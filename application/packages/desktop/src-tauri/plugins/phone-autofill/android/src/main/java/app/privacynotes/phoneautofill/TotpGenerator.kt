package app.privacynotes.phoneautofill

import java.net.URI
import java.net.URLDecoder
import java.nio.ByteBuffer
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

data class TotpParams(
    val secret: ByteArray,
    val digits: Int,
    val period: Int,
    val algorithm: String, // "SHA1" | "SHA256" | "SHA512"
) {
    override fun toString() = "TotpParams(secret=[redacted], digits=$digits, period=$period, algorithm=$algorithm)"
}

/**
 * RFC 6238 TOTP parser and generator matching packages/shared/src/totp.ts.
 */
object TotpGenerator {
    private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
    /** A `%` that does not start an escape: the web's URL parser keeps it as text. */
    private val STRAY_PERCENT = Regex("%(?![0-9A-Fa-f]{2})")

    fun decodeBase32(raw: String): ByteArray? {
        val cleaned = raw.uppercase().replace(Regex("[\\s-]"), "").trimEnd('=')
        if (cleaned.length < 8) return null
        val out = ByteArray((cleaned.length * 5) / 8)
        var outPos = 0
        var buffer = 0
        var bits = 0
        for (ch in cleaned) {
            val idx = ALPHABET.indexOf(ch)
            if (idx < 0) {
                FillCrypto.zeroize(out)
                return null
            }
            buffer = (buffer shl 5) or idx
            bits += 5
            if (bits >= 8) {
                bits -= 8
                out[outPos++] = ((buffer ushr bits) and 0xFF).toByte()
            }
        }
        return if (outPos == out.size) out else out.copyOf(outPos)
    }

    /** Upper-case RFC 4648 Base32 without padding, the form CXF 1.0 carries. */
    fun encodeBase32(bytes: ByteArray): String {
        val sb = StringBuilder((bytes.size * 8 + 4) / 5)
        var buffer = 0
        var bits = 0
        for (b in bytes) {
            buffer = (buffer shl 8) or (b.toInt() and 0xFF)
            bits += 8
            while (bits >= 5) {
                bits -= 5
                sb.append(ALPHABET[(buffer ushr bits) and 0x1F])
            }
        }
        if (bits > 0) sb.append(ALPHABET[(buffer shl (5 - bits)) and 0x1F])
        return sb.toString()
    }

    fun parse(raw: String): TotpParams? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null

        if (trimmed.lowercase().startsWith("otpauth://")) {
            val uri = otpauthUri(trimmed) ?: return null
            if (uri.scheme?.lowercase() != "otpauth" || uri.host?.lowercase() != "totp") return null
            val params = parseQuery(uri.rawQuery ?: "")
            val digits = params["digits"]?.toIntOrNull() ?: if (params.containsKey("digits")) return null else 6
            if (digits !in 6..8) return null
            val period = params["period"]?.toIntOrNull() ?: if (params.containsKey("period")) return null else 30
            if (period !in 5..300) return null
            val alg = (params["algorithm"] ?: "SHA1").uppercase()
            if (alg != "SHA1" && alg != "SHA256" && alg != "SHA512") return null
            val secret = decodeBase32(params["secret"] ?: return null) ?: return null
            return TotpParams(secret = secret, digits = digits, period = period, algorithm = alg)
        }

        if (Regex("^[a-zA-Z]+://").containsMatchIn(trimmed)) return null
        val secret = decodeBase32(trimmed) ?: return null
        return TotpParams(secret = secret, digits = 6, period = 30, algorithm = "SHA1")
    }

    /** An `otpauth://` URI as `java.net.URI` reads it, a stray `%` kept as
     *  text the way the web's URL parser keeps it; null when it does not parse. */
    internal fun otpauthUri(raw: String): URI? = runCatching { URI(raw.replace(STRAY_PERCENT, "%25")) }.getOrNull()

    /** The query's parameters, keys in lower case. A stray `%` stays as text,
     *  as the web's `URLSearchParams` reads it, so decoding never throws and one
     *  odd character never costs the key. */
    internal fun parseQuery(rawQuery: String): Map<String, String> {
        val map = mutableMapOf<String, String>()
        if (rawQuery.isEmpty()) return map
        fun decode(part: String) = runCatching { URLDecoder.decode(part.replace(STRAY_PERCENT, "%25"), "UTF-8") }.getOrDefault(part)
        for (pair in rawQuery.split('&')) {
            val idx = pair.indexOf('=')
            if (idx <= 0) continue
            map[decode(pair.substring(0, idx)).lowercase()] = decode(pair.substring(idx + 1))
        }
        return map
    }

    inline fun <T> withParams(raw: String, block: (TotpParams) -> T): T? {
        val params = parse(raw) ?: return null
        return try {
            block(params)
        } finally {
            FillCrypto.zeroize(params.secret)
        }
    }

    fun hasCode(raw: String): Boolean = withParams(raw) { true } == true

    fun generateCode(params: TotpParams, nowMs: Long): String {
        val counter = Math.floorDiv(Math.floorDiv(nowMs, 1000L), params.period.toLong())
        val counterBytes = ByteBuffer.allocate(8).putLong(counter).array()
        val jcaAlg = when (params.algorithm) {
            "SHA256" -> "HmacSHA256"
            "SHA512" -> "HmacSHA512"
            else -> "HmacSHA1"
        }
        val mac = Mac.getInstance(jcaAlg)
        mac.init(SecretKeySpec(params.secret, jcaAlg))
        val digest = mac.doFinal(counterBytes)
        return try {
            val offset = digest[digest.size - 1].toInt() and 0x0F
            val binary = ((digest[offset].toInt() and 0x7F) shl 24) or
                ((digest[offset + 1].toInt() and 0xFF) shl 16) or
                ((digest[offset + 2].toInt() and 0xFF) shl 8) or
                (digest[offset + 3].toInt() and 0xFF)
            var mod = 1
            repeat(params.digits) { mod *= 10 }
            (binary % mod).toString().padStart(params.digits, '0')
        } finally {
            FillCrypto.zeroize(digest)
        }
    }

    fun secondsRemaining(period: Int, nowMs: Long): Int {
        val secs = Math.floorDiv(nowMs, 1000L)
        val rem = Math.floorMod(secs, period.toLong()).toInt()
        return period - rem
    }
}
