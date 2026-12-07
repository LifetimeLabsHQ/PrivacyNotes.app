/**
 * Stripped plain-text Help center index builder, shared between the Vite
 * `?help-index` plugin (`packages/web/vite.config.ts`) and tests.
 *
 * Kept Node-safe and DOM-free: no `import.meta`, no browser globals.
 * Every app build and dev server run reads `src/locales/<lng>/faq.json`
 * directly through this builder so the in-app Help index can never drift
 * from the Help center pages.
 */

interface FaqCatalogEntry {
  q: string;
  a: readonly string[];
}

export interface FaqCatalogLike {
  groups?: Record<string, string>;
  entries?: Record<string, FaqCatalogEntry>;
}

/**
 * Compact per-locale Help index emitted by the Vite `?help-index` plugin.
 * Each tuple is `[id, groupKey, questionPlain, answerMarkdownParagraphs]`, in
 * canonical `FAQ_STRUCTURE` order with `hiddenFaqIds()` omitted and missing
 * locale entries filled from English. Keeping the raw FAQ markdown paragraphs
 * lets Ninja both full-text search (via `stripHelpMd`) and render a clean
 * offline preview without shipping a second copy of the answers.
 */
export interface HelpLocaleBundle {
  groups: Record<string, string>;
  entries: readonly (readonly [id: string, group: string, q: string, a: readonly string[]])[];
}

/** Matches an internal Help leaf link (`/help/<id>` or `/<slug>/help/<id>`, never a file like `.md`). */
const HELP_LEAF_HREF = /^(?:\/[a-z]{2})?\/help\/([a-z0-9-]+)\/?$/i;

/** Extract a Help entry id from an internal `/help/<id>` href, or null for any other URL. */
export function helpIdFromHref(href: string): string | null {
  return HELP_LEAF_HREF.exec(href.trim())?.[1] ?? null;
}

/**
 * Strip the seven FAQ markdown markups (`docs/contrib/help-center.md` section 4)
 * into clean plain text for full-text matching and one-line snippets.
 */
export function stripHelpMd(s: string): string {
  return s
    .replace(/\[!\[([^\]]*)\]\([^)]+\)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^- /gm, '');
}

/**
 * Build one locale's Help index straight from `FAQ_STRUCTURE`, `hiddenFaqIds()`,
 * the locale's `faq.json`, and the English `faq.json` fallback.
 */
export function buildHelpLocaleBundle(
  structure: ReadonlyArray<{ id: string; group: string }>,
  hidden: ReadonlySet<string>,
  catalog: FaqCatalogLike,
  fallbackEn: FaqCatalogLike,
): HelpLocaleBundle {
  const groups: Record<string, string> = {};
  const entries: [string, string, string, string[]][] = [];
  const catEntries = catalog.entries ?? {};
  const enEntries = fallbackEn.entries ?? {};

  for (const row of structure) {
    if (hidden.has(row.id)) continue;
    const enEntry = enEntries[row.id];
    if (!enEntry) continue;
    const entry = catEntries[row.id] ?? enEntry;
    if (!(row.group in groups)) {
      groups[row.group] = catalog.groups?.[row.group] ?? fallbackEn.groups?.[row.group] ?? row.group;
    }
    const q = stripHelpMd(entry.q).replace(/\s+/g, ' ').trim();
    const a = entry.a.map((p) => p.trim()).filter(Boolean);
    entries.push([row.id, row.group, q, a]);
  }

  return { groups, entries };
}
