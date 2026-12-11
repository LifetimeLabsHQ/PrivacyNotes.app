package app.privacynotes.phoneautofill

/**
 * Pure-Kotlin Base64 and Base64Url codec so crypto code runs identically on
 * Android API 24+ and JVM unit tests without android.util.Base64 stubs.
 */
object PnBase64 {
    private const val STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    private const val URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

    private val stdInv = IntArray(128) { -1 }.apply {
        for (i in STD.indices) this[STD[i].code] = i
    }
    private val urlInv = IntArray(128) { -1 }.apply {
        for (i in URL.indices) this[URL[i].code] = i
    }

    fun encode(data: ByteArray): String = encodeTable(data, STD, pad = true)

    fun encodeUrl(data: ByteArray): String = encodeTable(data, URL, pad = false)

    fun decode(input: String): ByteArray = decodeTable(input, stdInv)

    fun decodeUrl(input: String): ByteArray = decodeTable(input, urlInv)

    private fun encodeTable(data: ByteArray, table: String, pad: Boolean): String {
        val sb = StringBuilder(((data.size + 2) / 3) * 4)
        var i = 0
        while (i < data.size) {
            val b0 = data[i].toInt() and 0xFF
            val has1 = i + 1 < data.size
            val has2 = i + 2 < data.size
            val b1 = if (has1) data[i + 1].toInt() and 0xFF else 0
            val b2 = if (has2) data[i + 2].toInt() and 0xFF else 0
            val triple = (b0 shl 16) or (b1 shl 8) or b2
            sb.append(table[(triple ushr 18) and 0x3F])
            sb.append(table[(triple ushr 12) and 0x3F])
            if (has1) sb.append(table[(triple ushr 6) and 0x3F]) else if (pad) sb.append('=')
            if (has2) sb.append(table[triple and 0x3F]) else if (pad) sb.append('=')
            i += 3
        }
        return sb.toString()
    }

    private fun decodeTable(input: String, inv: IntArray): ByteArray {
        val clean = input.trim().trimEnd('=')
        if (clean.length % 4 == 1) throw IllegalArgumentException("invalid base64 length")
        val out = ByteArray((clean.length * 3) / 4)
        var outPos = 0
        var buf = 0
        var bits = 0
        for (ch in clean) {
            if (ch == '\n' || ch == '\r' || ch == ' ') continue
            val c = ch.code
            val v = if (c in 0..127) inv[c] else -1
            if (v < 0) throw IllegalArgumentException("invalid base64 char")
            buf = (buf shl 6) or v
            bits += 6
            if (bits >= 8) {
                bits -= 8
                out[outPos++] = ((buf ushr bits) and 0xFF).toByte()
            }
        }
        return if (outPos == out.size) out else out.copyOf(outPos)
    }
}
