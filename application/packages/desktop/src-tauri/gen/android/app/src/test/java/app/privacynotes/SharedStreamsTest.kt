package app.privacynotes

import org.junit.Assert.assertEquals
import org.junit.Test

// The stream list of an ACTION_SEND_MULTIPLE share (MainActivity.sharedStreams).
// Any installed app can send that intent, and its EXTRA_STREAM list can hold a
// null, or below Android 13 (untyped read) an entry that is not a Uri. The copy
// thread reads each entry's authority first, so either one left in the list
// stops that thread and with it the app.
class SharedStreamsTest {
  @Test
  fun nullEntryIsDroppedBeforeTheCopyReadsIt() {
    val streams = sharedStreamList(arrayListOf(null, null))
    // What takeShare's copy loop does first with each entry: a null throws here.
    for (uri in streams) uri.authority
    assertEquals(0, streams.size)
  }

  @Test
  fun entryOfAnotherTypeIsDropped() {
    val streams = sharedStreamList(arrayListOf<Any?>("not a uri", null))
    for (uri in streams) uri.authority
    assertEquals(0, streams.size)
  }

  @Test
  fun missingListIsEmpty() {
    assertEquals(0, sharedStreamList(null).size)
  }
}
