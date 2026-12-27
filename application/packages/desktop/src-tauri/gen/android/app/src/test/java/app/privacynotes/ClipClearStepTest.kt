package app.privacynotes

import org.junit.Assert.assertEquals
import org.junit.Test

class PrintResourceTest {
  @Test
  fun printCompletionChecksThePromptAtHandoffAndRunsOnce() {
    val submitted = mutableListOf<String>()
    val discarded = mutableListOf<String>()
    for (name in listOf("note", "prompt opened during load", "superseded")) {
      val pending = PrintCompletion()
      repeat(2) {
        pending.finish(
          promptOpen = name == "prompt opened during load",
          current = name != "superseded",
          submit = { submitted.add(name) },
          discard = { discarded.add(name) },
        )
      }
    }
    assertEquals(listOf("note"), submitted)
    assertEquals(listOf("prompt opened during load", "superseded"), discarded)
  }

  @Test
  fun onlyEmbeddedPrintResourcesAreReadable() {
    assertEquals(true, printResourceAllowed("data"))
    for (scheme in listOf(null, "https", "file", "content", "about")) {
      assertEquals(false, printResourceAllowed(scheme))
    }
  }
}

// The timed clear of a copied vault secret (MainActivity.clearClipboardIfUnchanged).
// A null generation means the clip description could not be read: Android 10 and
// later hide it from an app without input focus (clipGenOf).
class ClipClearStepTest {
  private val gen = 7L
  private val deadline = 30_000L

  @Test
  fun unreadableAtDeadlineKeepsWaitingThenClearsOnReadableMatch() {
    assertEquals(ClipClear.WAIT, clipClearStep(gen, deadline, deadline, null))
    assertEquals(ClipClear.CLEAR, clipClearStep(gen, deadline, deadline + 60_000L, gen))
  }

  @Test
  fun readableMatchAtDeadlineClears() {
    assertEquals(ClipClear.CLEAR, clipClearStep(gen, deadline, deadline, gen))
  }

  @Test
  fun readableOtherClipDrops() {
    assertEquals(ClipClear.DROP, clipClearStep(gen, deadline, deadline, 8L))
    assertEquals(ClipClear.DROP, clipClearStep(gen, deadline, deadline, -1L))
  }

  @Test
  fun nullDescriptionWithoutFocusOnAndroid10IsUnreadable() {
    assertEquals(null, clipGenOf(null, 29, false))
    assertEquals(null, clipGenOf(null, 34, false))
    // End to end: the timed clear keeps waiting instead of dropping for good.
    assertEquals(ClipClear.WAIT, clipClearStep(gen, deadline, deadline, clipGenOf(null, 29, false)))
  }

  @Test
  fun nullDescriptionWithFocusOrBeforeAndroid10IsEmptyClipboard() {
    assertEquals(-1L, clipGenOf(null, 29, true))
    assertEquals(-1L, clipGenOf(null, 28, false))
    assertEquals(ClipClear.DROP, clipClearStep(gen, deadline, deadline, clipGenOf(null, 29, true)))
  }

  @Test
  fun readableDescriptionKeepsItsStamp() {
    assertEquals(7L, clipGenOf(7L, 29, false))
    assertEquals(-1L, clipGenOf(-1L, 29, false))
    assertEquals(ClipClear.CLEAR, clipClearStep(gen, deadline, deadline, clipGenOf(gen, 29, false)))
  }

  @Test
  fun beforeDeadlineNothingHappens() {
    assertEquals(ClipClear.WAIT, clipClearStep(gen, deadline, deadline - 1L, gen))
    assertEquals(ClipClear.WAIT, clipClearStep(gen, deadline, deadline - 1L, null))
    assertEquals(ClipClear.WAIT, clipClearStep(gen, deadline, deadline - 1L, 8L))
  }
}
