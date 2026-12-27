package app.privacynotes

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import org.junit.Assert.assertEquals
import org.junit.Test

class ShareCopyTest {
  @Test
  fun preservesUnicodeAtTheSharedTextAndTitleLimits() {
    val last = "\uD842\uDFB7"
    for (limit in listOf(1_000, 500_000)) {
      val original = "x".repeat(limit - 1) + last
      assertEquals(original, sharedText(" $original! ", limit))
      assertEquals(last.repeat(limit), sharedText(last.repeat(limit), limit))
    }
    assertEquals(null, sharedText(null, 1000))
  }

  @Test
  fun keepsUnknownLengthReadsWithinOneByteOfTheCap() {
    val limit = 100_000_000L
    for (size in listOf(50_000_000L, limit, limit + 1, 400_000_000L, 1_000_000_000L, 5_000_000_000L)) {
      var read = 0L
      var written = 0L
      val source = object : InputStream() {
        override fun read(): Int = error("byte at a time")
        override fun read(buffer: ByteArray, start: Int, len: Int): Int {
          check(len in 1..65536)
          if (read == size) return -1
          val n = minOf(size - read, len.toLong()).toInt()
          read += n
          return n
        }
      }
      val sink = object : OutputStream() {
        override fun write(value: Int) = error("byte at a time")
        override fun write(buffer: ByteArray, start: Int, len: Int) { written += len }
      }
      val result = copySharePayload(source, sink, limit)
      assertEquals(if (size > limit) "oversize" else "file", result)
      assertEquals(minOf(size, limit + 1), read)
      check(written <= limit)
      if (size <= limit) assertEquals(size, written)
    }
  }

  @Test
  fun noticesOnlyAboveTheStagingLimit() {
    fun copy(bytes: Int): String? {
      val output = ByteArrayOutputStream()
      val result = copySharePayload(ByteArray(bytes).inputStream(), output, 10)
      check(output.size() <= 10)
      if (result == "file") assertEquals(bytes, output.size())
      return result
    }
    assertEquals(null, copy(0))
    assertEquals("file", copy(9))
    assertEquals("file", copy(10))
    assertEquals("oversize", copy(11))
  }

  @Test
  fun preservesTextWhenOnlyOneSlotRemains() {
    assertEquals("trip.mov", noticeWithText(1, listOf("trip.mov")))
    assertEquals(null, noticeWithText(2, listOf("trip.mov")))
    assertEquals(null, noticeWithText(1, emptyList<String>()))
    assertEquals("first.mov", noticeWithText(2, listOf("first.mov", "second.mov")))
  }

  @Test
  fun skipsKnownLargeInputsAndRefusesTruncation() {
    val input = byteArrayOf(1, 2, 3).inputStream()
    val out = ByteArrayOutputStream()
    assertEquals("oversize", copySharePayload(input, out, 100_000_000, 5_000_000_000))
    assertEquals(3, input.available())
    assertEquals(0, out.size())
    assertEquals(null, copySharePayload(input, out, 100, 4))
    val notice = ShareNotice("trip.mov", unreadable = true)
    assertEquals(notice, noticeWithText(1, listOf(notice)))
  }
}
