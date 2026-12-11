/**
 * A title on one line: lines joined with one space, blanks dropped, ends trimmed.
 * Front matter readers split at line feeds, so a break in a written title would
 * cut it and read a later line as a key (`type: journal`). The writer and
 * `applyImport` apply this to every title they store.
 */
export function oneLineTitle(title: string): string {
  if (!/[\r\n]/.test(title)) return title;
  return title
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');
}
