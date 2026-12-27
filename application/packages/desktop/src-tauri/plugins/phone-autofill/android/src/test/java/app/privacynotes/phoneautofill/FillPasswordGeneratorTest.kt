package app.privacynotes.phoneautofill

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FillPasswordGeneratorTest {
    @Test
    fun defaultOptionsProduceTwentyUnambiguousCharactersAcrossAllClasses() {
        val ambiguous = VaultGeneratorContract.AMBIGUOUS_CHARS.toSet()
        val symbols = VaultGeneratorContract.SYMBOLS.toSet()
        var sawCapitalL = false
        for (i in 0 until 40) {
            val pw = FillPasswordGenerator.generate()
            assertEquals(VaultGeneratorContract.DEFAULT_PASSWORD_LENGTH, pw.length)
            assertTrue("Missing uppercase in $pw", pw.any { it in 'A'..'Z' })
            assertTrue("Missing lowercase in $pw", pw.any { it in 'a'..'z' })
            assertTrue("Missing digit in $pw", pw.any { it in '0'..'9' })
            assertTrue("Missing symbol in $pw", pw.any { it in symbols })
            for (c in pw) {
                if (!c.isLetterOrDigit()) {
                    assertTrue("Unexpected non-contract symbol '$c' in $pw", c in symbols)
                }
            }
            for (c in ambiguous) {
                assertFalse("Unexpected ambiguous char '$c' in $pw", pw.contains(c))
            }
            if (pw.contains('L')) sawCapitalL = true
        }
        assertTrue("Uppercase L is not ambiguous in VaultGeneratorContract", sawCapitalL)
    }

    @Test
    fun lengthClampsToContractBoundsAndAllOffFallsBackToLowercase() {
        val shortPw = FillPasswordGenerator.generate(
            FillPasswordGenerator.Options(
                length = 2,
                includeUppercase = false,
                includeLowercase = false,
                includeDigits = false,
                includeSymbols = false,
            )
        )
        assertEquals(VaultGeneratorContract.PASSWORD_LENGTH_MIN, shortPw.length)
        assertTrue(shortPw.all { it in 'a'..'z' && it != 'o' && it != 'l' })

        val longPw = FillPasswordGenerator.generate(
            FillPasswordGenerator.Options(length = 200, avoidAmbiguous = false)
        )
        assertEquals(VaultGeneratorContract.PASSWORD_LENGTH_MAX, longPw.length)
    }

    @Test
    fun pinModeUsesFullZeroToNineDigits() {
        val seen = mutableSetOf<Char>()
        for (i in 0 until 20) {
            val pin = FillPasswordGenerator.generate(
                FillPasswordGenerator.Options(
                    length = 32,
                    includeUppercase = false,
                    includeLowercase = false,
                    includeDigits = true,
                    includeSymbols = false,
                    avoidAmbiguous = true,
                )
            )
            assertEquals(32, pin.length)
            assertTrue(pin.all { it in '0'..'9' })
            seen.addAll(pin.toList())
        }
        assertTrue("PIN mode must keep 0 and 1", '0' in seen && '1' in seen)
    }
}
