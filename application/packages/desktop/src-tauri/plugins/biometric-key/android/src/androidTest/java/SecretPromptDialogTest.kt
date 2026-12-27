package app.privacynotes.biometrickey

import android.widget.FrameLayout
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class SecretPromptDialogTest {
    @Test
    fun secretDialogFiltersTouchesOnTheInstalledScreen() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.runOnMainSync {
            val screen = FrameLayout(instrumentation.targetContext)
            val dialog = secretPromptDialog(screen)
            assertTrue(screen.filterTouchesWhenObscured)
            assertTrue(screen.rootView === dialog.window!!.decorView)
        }
    }
}
