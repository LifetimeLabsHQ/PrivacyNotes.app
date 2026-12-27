import { maskSpoilers, stripToPlainText } from './notesViewUtils/previewText';
import { isDelimiterRow, isTableMarker } from './tableDelimiterRow';

/**
 * One line of a body as the list preview shows it: through the one preview
 * stripper (`stripToPlainText`), so a snippet never shows what a list row
 * hides, a spoiler included. A table row reads as its cells; its rule row and
 * marker lines (width, cell colors) read as nothing.
 */
export function plainLine(line: string): string {
  const t = line.trim();
  if (!t || isDelimiterRow(t) || isTableMarker(t)) return '';
  if (!/^\|.*\|$/.test(t)) return stripToPlainText(t).replace(/\s+/g, ' ');
  // A table row splits on its own bars first: a bar typed in a cell is saved
  // as "\|", so a spoiler in a cell is "\|\|word\|\|" and each cell, its bars
  // put back, goes through the stripper on its own.
  return maskSpoilers(t)
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((c) => stripToPlainText(c.replace(/\\\|/g, '|').trim()).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' · ');
}
