/**
 * The info string of a code fence (the text after the opening ```): a language,
 * an optional `title="..."` (the form Docusaurus, MkDocs Material and Starlight
 * read), an optional `fold` word. Used by the editor and export, so it stays free
 * of TipTap.
 */
export type FenceInfo = { language: string | null; title: string | null; folded: boolean };

const TITLE = /(^|\s)title=(?:"([^"]*)"|'([^']*)'|(\S+))/;

export function parseFenceInfo(info: string): FenceInfo {
  let rest = info.trim();
  let title: string | null = null;
  const m = rest.match(TITLE);
  if (m) {
    title = cleanFenceTitle(m[2] ?? m[3] ?? m[4] ?? '');
    rest = (rest.slice(0, m.index) + ' ' + rest.slice((m.index ?? 0) + m[0].length)).trim();
  }
  const words = rest ? rest.split(/\s+/) : [];
  const folded = words.includes('fold');
  const first = words[0];
  const language = first && first !== 'fold' ? first : null;
  return { language, title, folded };
}

/** A title holds no quote, backtick or line break, which would end the
 *  attribute or the fence line. */
export function cleanFenceTitle(title: string): string {
  return title.replace(/["`\r\n]/g, '').trim();
}

/** The info string for a block. An empty title is written (`title=""`), so
 *  a band waiting for its name survives a save. `fold` comes last. */
export function formatFenceInfo(language: string | null, title: string | null, folded: boolean): string {
  const lang = String(language || '').replace(/[`\s]/g, '');
  const parts = lang ? [lang] : [];
  if (title !== null) parts.push(`title="${cleanFenceTitle(title)}"`);
  if (folded) parts.push('fold');
  return parts.join(' ');
}

/**
 * `width=N` and `height=N` in an info string, as whole numbers, or null where
 * one is missing. A map block keeps its size there (```map width=60
 * height=320): an app that does not know the words still shows the place.
 */
export function parseFenceSize(info: string): { width: number | null; height: number | null } {
  const read = (key: string) => {
    const m = info.match(new RegExp(`(?:^|\\s)${key}=(\\d{1,4})(?=\\s|$)`));
    return m ? Number(m[1]) : null;
  };
  return { width: read('width'), height: read('height') };
}
