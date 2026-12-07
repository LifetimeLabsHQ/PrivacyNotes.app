/**
 * The `accept` list to hand the file picker, widened on Android.
 *
 * Android picks files by MIME type, and Chrome builds that list by running
 * every extension in `accept` through Android's own extension->MIME table,
 * silently dropping the ones it does not know. `.enex` is not in that table,
 * `.zip` is, so an Evernote importer asking for `.enex,.zip` ends up asking
 * for zips only - and the .enex the user came to import sits greyed out and
 * unselectable next to it. Same for `.pnbackup` and `.nnbackupz`. Reported by
 * a tester on a Pixel 3a, where the export could not be picked at all.
 *
 * There is no way to read that table from here, and it grows with every
 * Android release, so guessing which of our extensions are in it would fail
 * silently and identically. Android therefore gets no filter: an accept list
 * is a convenience everywhere else and a wall here, and every importer
 * already rejects the wrong file with a message naming the right one.
 *
 * iOS is unaffected - WebKit maps an unknown extension to a dynamic UTI that
 * the file itself resolves to as well, so the two still match.
 */
// Spec: docs/contrib/gotchas.md (Android file picker drops accept extensions it cannot map to a MIME type)
export function pickerAccept(accept: string): string {
  return /android/i.test(navigator.userAgent) ? '*/*' : accept;
}
