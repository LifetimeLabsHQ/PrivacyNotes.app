package app.privacynotes

import java.io.InputStream
import java.io.OutputStream

// The native reader counts Unicode scalar values. Do not leave half of a
// surrogate pair when staging a shared title or text before approval.
internal fun sharedText(value: CharSequence?, limit: Int): String? {
  val text = value?.toString()?.trim() ?: return null
  if (text.length <= limit) return text
  var i = 0
  var count = 0
  while (i < text.length && count++ < limit) i += Character.charCount(text.codePointAt(i))
  return text.substring(0, i)
}

internal data class ShareNotice(val name: String, val unreadable: Boolean)

// A provider may return a pipe of unknown length or end a declared file early.
internal fun copySharePayload(input: InputStream, output: OutputStream, limit: Long, expected: Long = -1): String? {
  if (expected > limit) return "oversize"
  val buffer = ByteArray(64 * 1024)
  var total = 0L
  while (true) {
    val n = input.read(buffer, 0, minOf(buffer.size.toLong(), limit - total + 1).toInt())
    if (n < 0) break
    if (n == 0) return null
    total += n
    if (total > limit) return "oversize"
    output.write(buffer, 0, n)
  }
  return if (total == 0L || (expected >= 0 && total != expected)) null else "file"
}

// One stream per available slot leaves at most one notice to share a slot with text.
internal fun <T> noticeWithText(room: Int, skipped: List<T>): T? =
  if (room > 0 && skipped.size == room) skipped.first() else null
