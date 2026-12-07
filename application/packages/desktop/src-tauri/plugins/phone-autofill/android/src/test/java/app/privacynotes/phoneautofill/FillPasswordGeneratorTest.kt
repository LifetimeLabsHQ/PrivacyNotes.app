package app.privacynotes.phoneautofill

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FillPasswordGeneratorTest {
    @Test
    fun defaultOptionsProduceTwentyUnambiguousCharactersAcrossAllClasses() {
        val ambiguous = setOf('0', 'O', 'o', 'L', 'l', '1', 'I')
        val symbols = setOf('!', '@', '#', '$', '%', '^', '&', '*', '(', ')', '-', '_', '=', '+', '[', ']', '{', '}', '?')
        for (i in 0 until 25) {
            val pw = FillPasswordGenerator.generate()
            assertEquals(20, pw.length)
            assertTrue("Missing uppercase in $pw", pw.any { it in 'A'..'Z' })
            assertTrue("Missing lowercase in $pw", pw.any { it in 'a'..'z' })
            assertTrue("Missing digit in $pw", pw.any { it in '0'..'9' })
            assertTrue("Missing symbol in $pw", pw.any { it in symbols })
            for (c in ambiguous) {
                assertFalse("Unexpected ambiguous char '$c' in $pw", pw.contains(c))
            }
        }
    }

    @Test
    fun lengthClampsBetweenEightAndSixtyFourAndAllOffFallsBackToLowercase() {
        val shortPw = FillPasswordGenerator.generate(
            FillPasswordGenerator.Options(
                length = 2,
                includeUppercase = false,
                includeLowercase = false,
                includeDigits = false,
                includeSymbols = false,
            )
        )
        assertEquals(8, shortPw.length)
        assertTrue(shortPw.all { it in 'a'..'z' && it != 'o' && it != 'l' })

        val longPw = FillPasswordGenerator.generate(
            FillPasswordGenerator.Options(length = 128, avoidAmbiguous = false)
        )
        assertEquals(64, longPw.length)
    }
}
