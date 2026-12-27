package app.privacynotes.phoneautofill

import android.text.InputType
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import androidx.appcompat.view.ContextThemeWrapper
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class AutofillFieldTest {
    @Test
    fun actualFieldsKeepTheirActionAndVariationWithKeyboardPrivacy() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.runOnMainSync {
            val context = ContextThemeWrapper(instrumentation.targetContext, R.style.Theme_PrivacyNotes_Translucent)
            fun check(input: EditText, action: Int? = null) {
                assertTrue(input.imeOptions and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING != 0)
                assertTrue(input.imeOptions and EditorInfo.IME_FLAG_NO_EXTRACT_UI != 0)
                if (action != null) assertEquals(action, input.imeOptions and EditorInfo.IME_MASK_ACTION)
            }
            with(AutofillUiChrome) {
                val search = buildSearchBox(context, "Search")
                check(search)
                assertTrue(search.inputType and InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS != 0)
                for (variation in listOf(InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS, InputType.TYPE_TEXT_VARIATION_URI)) {
                    val text = buildTextInput(context, "", InputType.TYPE_CLASS_TEXT or variation)
                    check(text)
                    assertEquals(variation, text.inputType and InputType.TYPE_MASK_VARIATION)
                    assertTrue(text.inputType and InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS != 0)
                }
                check(buildPinBoxes(context, "PIN", { false }) {}.input, EditorInfo.IME_ACTION_DONE)
                check(buildRevealablePasswordInput(context, "").input)
                for (export in listOf(false, true)) {
                    val input = buildPasscode(context, "Passcode", export)
                    check(input, EditorInfo.IME_ACTION_GO)
                    assertEquals(InputType.TYPE_TEXT_VARIATION_PASSWORD, input.inputType and InputType.TYPE_MASK_VARIATION)
                }
            }
        }
    }
}
