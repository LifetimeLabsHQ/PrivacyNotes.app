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
)

/**
 * RFC 6238 TOTP parser and generator matching packages/shared/src/totp.ts.
 */
object TotpGenerator {
    private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

    fun decodeBase32(raw: String): ByteArray? {
        val cleaned = raw.uppercase().replace(Regex("[\\s-]"), "").trimEnd('=')
        if (cleaned.length < 8) return null
        val out = ByteArray((cleaned.length * 5) / 8)
        var outPos = 0
        var buffer = 0
        var bits = 0
        for (ch in cleaned) {
            val idx = ALPHABET.indexOf(ch)
            if (idx < 0) return null
            buffer = (buffer shl 5) or idx
            bits += 5
            if (bits >= 8) {
                bits -= 8
                out[outPos++] = ((buffer ushr bits) and 0xFF).toByte()
            }
        }
        return if (outPos == out.size) out else out.copyOf(outPos)
    }

    fun parse(raw: String): TotpParams? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null

        if (trimmed.lowercase().startsWith("otpauth://")) {
            val uri = runCatching { URI(trimmed) }.getOrNull() ?: return null
            if (uri.scheme?.lowercase() != "otpauth" || uri.host?.lowercase() != "totp") return null
            val params = parseQuery(uri.rawQuery ?: "")
            val secret = decodeBase32(params["secret"] ?: return null) ?: return null
            val digits = params["digits"]?.toIntOrNull() ?: if (params.containsKey("digits")) return null else 6
            if (digits !in 6..8) return null
            val period = params["period"]?.toIntOrNull() ?: if (params.containsKey("period")) return null else 30
            if (period !in 5..300) return null
            val alg = (params["algorithm"] ?: "SHA1").uppercase()
            if (alg != "SHA1" && alg != "SHA256" && alg != "SHA512") return null
            return TotpParams(secret = secret, digits = digits, period = period, algorithm = alg)
        }

        if (Regex("^[a-zA-Z]+://").containsMatchIn(trimmed)) return null
        val secret = decodeBase32(trimmed) ?: return null
        return TotpParams(secret = secret, digits = 6, period = 30, algorithm = "SHA1")
    }

    private fun parseQuery(rawQuery: String): Map<String, String> {
        val map = mutableMapOf<String, String>()
        if (rawQuery.isEmpty()) return map
        for (pair in rawQuery.split('&')) {
            val idx = pair.indexOf('=')
            if (idx <= 0) continue
            val k = URLDecoder.decode(pair.substring(0, idx), "UTF-8").lowercase()
            val v = URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
            map[k] = v
        }
        return map
    }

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
        val offset = digest[digest.size - 1].toInt() and 0x0F
        val binary = ((digest[offset].toInt() and 0x7F) shl 24) or
            ((digest[offset + 1].toInt() and 0xFF) shl 16) or
            ((digest[offset + 2].toInt() and 0xFF) shl 8) or
            (digest[offset + 3].toInt() and 0xFF)
        var mod = 1
        repeat(params.digits) { mod *= 10 }
        return (binary % mod).toString().padStart(params.digits, '0')
    }

    fun secondsRemaining(period: Int, nowMs: Long): Int {
        val secs = Math.floorDiv(nowMs, 1000L)
        val rem = Math.floorMod(secs, period.toLong()).toInt()
        return period - rem
    }
}
