package app.privacynotes.phoneautofill

import androidx.appcompat.app.AlertDialog
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

class PromptHostActivity : AutofillActivity()

@RunWith(AndroidJUnit4::class)
class PromptWindowTest {
    @Test
    fun activityAndConfirmationFilterTouchesOnTheirOwnWindows() {
        val host = AutofillActivity::class.java
        for (activity in listOf(UnlockActivity::class.java, SaveActivity::class.java, PasskeyActivity::class.java, CredentialExportActivity::class.java)) {
            assertTrue(host.isAssignableFrom(activity))
        }
        ActivityScenario.launch(PromptHostActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                assertTrue(activity.window.decorView.filterTouchesWhenObscured)
                val confirmation = AlertDialog.Builder(activity).setMessage("Sample").protectedConfirmation()
                try {
                    confirmation.show()
                    assertTrue(confirmation.window!!.decorView.filterTouchesWhenObscured)
                } finally {
                    confirmation.dismiss()
                }
            }
        }
    }
}
