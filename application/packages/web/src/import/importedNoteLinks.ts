import { SUPPORTED_EXT } from '../markdownFolder/adapter';
import { mapNoteLinks, noteLinkKey, noteLinkTarget, parseNoteLinkTarget } from '../noteLinks';
import { mapOutsideCode } from './codeSegments';
import type { ImportedNote } from './types';

/** File stems can differ from imported titles. Index both ends before changing a link:
 *  a repeated stem needs a path, and a repeated title cannot identify one destination. */
export function rewriteImportedNoteLinks(notes: ImportedNote[], paths: (string | null)[], prefix: string, obsidian = false): void {
  if (!notes.some((n) => n.body.includes('[['))) return;
  const originals = new Map<string, string | null>();
  const titles = new Set<string>();
  const duplicates = new Set<string>();
  for (const [i, path] of paths.entries()) {
    const title = noteLinkTarget(notes[i]!.title);
    const key = noteLinkKey(title);
    if (titles.has(key)) duplicates.add(key);
    titles.add(key);
    // Notes only filenames are generated slugs, never the original targets.
    if (!path) continue;
    const stem = path.replace(SUPPORTED_EXT, '');
    for (const name of new Set([stem, prefix + stem, stem.slice(stem.lastIndexOf('/') + 1)])) {
      const from = noteLinkKey(name);
      originals.set(from, originals.has(from) ? null : title);
    }
  }

  const hasTitle = (name: string) => titles.has(noteLinkKey(name));
  const known = (name: string) => hasTitle(name) || originals.has(noteLinkKey(name));
  for (const [i, item] of notes.entries()) {
    if (!paths[i] || !item.body.includes('[[')) continue;
    item.body = mapOutsideCode(item.body, (text) => mapNoteLinks(text, (target, alias) => {
      const path = target.trim();
      const { note, heading } = parseNoteLinkTarget(path, known);
      const key = noteLinkKey(note);
      if (titles.has(key) && !heading?.startsWith('^')) return null;
      const mapped = originals.get(key);
      if (mapped === null || mapped === '') return null;
      const renamed = mapped && !titles.has(key) ? mapped : '';
      if (!obsidian && !renamed) return null;

      // Obsidian also accepts qualified names and block references. Only headings
      // are navigable here. Keep the original qualified name as the default label.
      const name = renamed || noteLinkTarget(note.slice(note.lastIndexOf('/') + 1));
      const anchor = heading && !(obsidian && heading.startsWith('^')) ? heading : '';
      if (!name && !anchor) return alias || path.replace(/^#\^?/, '');
      const dest = anchor ? name + target.trimStart().slice(note.length) : name;
      if (dest === path || (name && !hasTitle(name))) return null;
      // Navigation prefers the longest existing title, even one containing '#'.
      const resolved = parseNoteLinkTarget(dest, hasTitle);
      if (resolved.note !== name || (resolved.heading ?? '') !== anchor || duplicates.has(noteLinkKey(name))) return null;
      const label = alias || (obsidian && (note.includes('/') || heading?.startsWith('^')) ? path : '');
      return label ? `[[${dest}|${label}]]` : `[[${dest}]]`;
    }, 'prose')?.body ?? text, 'references');
  }
}
