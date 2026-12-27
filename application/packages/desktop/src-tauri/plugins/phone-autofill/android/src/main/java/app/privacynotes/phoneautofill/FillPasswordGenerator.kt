package app.privacynotes.phoneautofill

import java.security.SecureRandom

/**
 * CSPRNG password generator for Android AutofillService & Credential Manager.
 * Uses java.security.SecureRandom with unbiased rejection sampling and
 * excludes look-alike characters by default (matching iOS FillPasswordGenerator).
 */
object FillPasswordGenerator {
    data class Options(
        val length: Int = VaultGeneratorContract.DEFAULT_PASSWORD_LENGTH,
        val includeUppercase: Boolean = true,
        val includeLowercase: Boolean = true,
        val includeDigits: Boolean = true,
        val includeSymbols: Boolean = true,
        val avoidAmbiguous: Boolean = true,
    )

    private val rng = SecureRandom()

    fun generate(options: Options = Options()): String {
        val length = options.length.coerceIn(
            VaultGeneratorContract.PASSWORD_LENGTH_MIN,
            VaultGeneratorContract.PASSWORD_LENGTH_MAX,
        )
        val isPinMode = !options.includeUppercase && !options.includeLowercase && options.includeDigits && !options.includeSymbols
        val avoid = if (isPinMode) false else options.avoidAmbiguous
        val filterAmbiguous: (String) -> String = { chars ->
            if (avoid) chars.filter { it !in VaultGeneratorContract.AMBIGUOUS_CHARS } else chars
        }

        val activeClasses = mutableListOf<String>()
        if (options.includeUppercase) activeClasses.add(filterAmbiguous(VaultGeneratorContract.FULL_UPPERCASE))
        if (options.includeLowercase) activeClasses.add(filterAmbiguous(VaultGeneratorContract.FULL_LOWERCASE))
        if (options.includeDigits) activeClasses.add(filterAmbiguous(VaultGeneratorContract.FULL_DIGITS))
        if (options.includeSymbols) activeClasses.add(VaultGeneratorContract.SYMBOLS)
        if (activeClasses.isEmpty()) activeClasses.add(filterAmbiguous(VaultGeneratorContract.FULL_LOWERCASE))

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
