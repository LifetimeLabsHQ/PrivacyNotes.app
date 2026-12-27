package app.privacynotes.biometrickey

import org.junit.Assert.assertEquals
import org.junit.Test

class StorageRowsTest {
    @Test fun theKeyboardKeepsTheWarningAndBothSummariesInView() {
        val normal = listOf(102, 60, 54, 96)
        // 411 x 915 dp, keyboard and system bars already subtracted.
        assertEquals(normal, storageSections(520, 48, 48, normal))
        for (height in listOf(200, 320, 420, 520)) {
            for (scale in listOf(1, 2, 3)) {
                val demand = listOf(112, 72, 256, 330).map { it * scale }
                val shown = storageSections(height, 48, 48, demand)
                org.junit.Assert.assertTrue(shown.sum() + 96 <= height)
                for (i in 1..3) org.junit.Assert.assertTrue(shown[i] >= minOf(48, (height - 96) / 3))
            }
        }
        assertEquals(listOf(72, 0, 80, 0), storageSections(248, 48, 48, listOf(96, 0, 80, 0)))
    }

    @Test fun destinationAndPreviousStorageStayAboveTheField() {
        for (previous in listOf("Replaces", "This device used")) {
            val (fixed, scroll) = storageRows(arrayOf("Kind", "Server", "Bucket", "Account", previous))
            assertEquals(listOf(1, 4), fixed)
            assertEquals(listOf(0, 2, 3), scroll)
        }
        assertEquals(listOf(0), storageRows(arrayOf("Server", "Folder", "User")).first)
    }
}
