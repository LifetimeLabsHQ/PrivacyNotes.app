package app.privacynotes.phoneautofill

import java.security.SecureRandom

/**
 * CSPRNG password generator for Android AutofillService & Credential Manager.
 * Uses java.security.SecureRandom with unbiased rejection sampling and
 * excludes look-alike characters by default (matching iOS FillPasswordGenerator).
 * Spec: docs/internal/specs/save-login-parity.md (section 3)
 */
object FillPasswordGenerator {
    data class Options(
        val length: Int = 20,
        val includeUppercase: Boolean = true,
        val includeLowercase: Boolean = true,
        val includeDigits: Boolean = true,
        val includeSymbols: Boolean = true,
        val avoidAmbiguous: Boolean = true,
    )

    private const val UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    private const val LOWER = "abcdefghijklmnopqrstuvwxyz"
    private const val DIGITS = "0123456789"
    private const val SYMBOLS = "!@#$%^&*()-_=+[]{}?"
    private const val AMBIGUOUS = "0OoLl1I"

    private val rng = SecureRandom()

    fun generate(options: Options = Options()): String {
        val length = options.length.coerceIn(8, 64)
        val filterAmbiguous: (String) -> String = { chars ->
            if (options.avoidAmbiguous) chars.filter { it !in AMBIGUOUS } else chars
        }

        val activeClasses = mutableListOf<String>()
        if (options.includeUppercase) activeClasses.add(filterAmbiguous(UPPER))
        if (options.includeLowercase) activeClasses.add(filterAmbiguous(LOWER))
        if (options.includeDigits) activeClasses.add(filterAmbiguous(DIGITS))
        if (options.includeSymbols) activeClasses.add(filterAmbiguous(SYMBOLS))
        if (activeClasses.isEmpty()) activeClasses.add(filterAmbiguous(LOWER))

        val pool = activeClasses.joinToString("")
        val out = CharArray(length)
        var idx = 0
        for (cls in activeClasses) {
            if (idx >= length) break
            out[idx++] = cls[uniformIndex(cls.length)]
        }
        while (idx < length) {
            out[idx++] = pool[uniformIndex(pool.length)]
        }

        // Fisher-Yates shuffle with unbiased SecureRandom indices.
        for (i in length - 1 downTo 1) {
            val j = uniformIndex(i + 1)
            val tmp = out[i]
            out[i] = out[j]
            out[j] = tmp
        }
        return String(out)
    }

    private fun uniformIndex(bound: Int): Int {
        if (bound <= 1) return 0
        val limit = Int.MAX_VALUE - (Int.MAX_VALUE % bound)
        while (true) {
            val v = rng.nextInt() and Int.MAX_VALUE
            if (v < limit) return v % bound
        }
    }
}
