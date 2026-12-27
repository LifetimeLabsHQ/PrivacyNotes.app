package app.privacynotes.phoneautofill

import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
@SdkSuppress(minSdkVersion = 34)
class PasswordPickerActionTest {
    @Test
    fun openingTheSearchIntentDiscardsTheOfferedBatchOnly() {
        fun offer(batch: String) = AutofillRequestVault.storeCredManSelection(
            CredManSelectionEntry(batch, CredManSelectionPayload.Password("user", "sample", ""),
                "https://example.org", "app.example", false)
        )
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val first = offer("first")
        val second = offer("second")
        try {
            val intent = PasswordPickerAction.create(context, "first")
            assertEquals(PasskeyActivity::class.java.name, intent.component?.className)
            assertFalse(PasswordPickerAction.open(Intent()))
            assertTrue(PasswordPickerAction.open(Intent(intent)))
            assertNull(AutofillRequestVault.takeCredManSelection(first))
            assertNotNull(AutofillRequestVault.takeCredManSelection(second))
        } finally {
            AutofillRequestVault.purgeCredManBatch("first")
            AutofillRequestVault.purgeCredManBatch("second")
        }
    }
}
