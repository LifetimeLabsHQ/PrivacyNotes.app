import type { Locale } from './i18n';
import { stripHelpMd, type HelpLocaleBundle } from './helpIndexData';
import { parseSearchQuery, textMatcher, textTermsMatcher, type TextTermsMatch } from './textMatch';

// Each locale's Help index is built on the fly from `src/locales/<lng>/faq.json`
// by the `pn-ninja-help-index` Vite plugin (`vite.config.ts`), never checked in
// as a duplicate file and never loaded on the boot path: only when the user
// enters Ninja's Help mode (`help ...` or `?`).
const helpIndexModules = import.meta.glob<{ default: HelpLocaleBundle }>(
  './locales/*/faq.json',
  { query: '?help-index' },
);

const cache = new Map<string, Promise<HelpLocaleBundle>>();

/**
 * Lazy-load the Help index for one locale (with English fallback built into
 * each locale chunk). Cached per locale for the session.
 */
export function loadHelpIndex(locale: Locale): Promise<HelpLocaleBundle> {
  const existing = cache.get(locale);
  if (existing) return existing;
  const loader =
    helpIndexModules[`./locales/${locale}/faq.json`] ??
    helpIndexModules['./locales/en/faq.json'];
  if (!loader) {
    return Promise.resolve({ groups: {}, entries: [] });
  }
  const pending = loader()
    .then((mod) => mod.default)
    .catch((err) => {
      cache.delete(locale);
      throw err;
    });
  cache.set(locale, pending);
  return pending;
}

export interface HelpSnippet {
  text: string;
  start: number;
  end: number;
}

export interface HelpArticle {
  id: string;
  groupLabel: string;
  q: string;
  /** Raw FAQ markdown paragraphs for the offline Ninja preview. */
  paragraphs: readonly string[];
}

export interface HelpSearchHit extends HelpArticle {
  titleMark: TextTermsMatch | null;
  snippet: HelpSnippet | null;
  /** First plain-text paragraph of the answer, shown when only the title matched or browsing. */
  lead: string;
}

interface PreparedEntry {
  article: HelpArticle;
  plain: string;
  lead: string;
}

const preparedCache = new WeakMap<HelpLocaleBundle, PreparedEntry[]>();

function prepareBundle(bundle: HelpLocaleBundle): PreparedEntry[] {
  const cached = preparedCache.get(bundle);
  if (cached) return cached;
  const prepared = bundle.entries.map(([id, group, q, paragraphs]): PreparedEntry => {
    const lines = paragraphs
      .map((p) => stripHelpMd(p).replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    return {
      article: {
        id,
        groupLabel: bundle.groups[group] ?? group,
        q,
        paragraphs,
      },
      plain: lines.join('\n'),
      lead: lines[0] ?? '',
    };
  });
  preparedCache.set(bundle, prepared);
  return prepared;
}

/** Look up one Help article by id inside a loaded locale bundle (for internal `/help/<id>` preview links). */
export function findHelpArticle(bundle: HelpLocaleBundle, id: string): HelpArticle | null {
  const found = prepareBundle(bundle).find((e) => e.article.id === id);
  return found ? found.article : null;
}

const SNIPPET_SIDE = 44;

/**
 * Cut a one-line window around the first query term found in plain answer text,
 * keeping highlight offsets aligned with the returned window.
 */
export function helpAnswerSnippet(answer: string, query: string): HelpSnippet | null {
  const terms = parseSearchQuery(query).filter((t) => t.raw.length > 0);
  if (!terms.length) return null;
  const paragraphs = answer.split('\n');
  const fullMatch = textTermsMatcher(query);
  for (const para of paragraphs) {
    const m = fullMatch(para);
    if (m) return sliceWindow(para, m.start, m.end);
  }
  for (const term of terms) {
    const match = term.quoted ? textMatcher(term.raw) : textTermsMatcher(term.raw);
    for (const para of paragraphs) {
      const m = match(para);
      if (m) return sliceWindow(para, m.start, m.end);
    }
  }
  return null;
}

function sliceWindow(line: string, start: number, end: number): HelpSnippet {
  const from = Math.max(0, start - SNIPPET_SIDE);
  const to = Math.min(line.length, end + SNIPPET_SIDE);
  const head = from > 0 ? '...' : '';
  const tail = to < line.length ? '...' : '';
  return {
    text: `${head}${line.slice(from, to)}${tail}`,
    start: start - from + head.length,
    end: end - from + head.length,
  };
}

/**
 * Match a query against one locale's Help index using the shared `textTermsMatcher`.
 * Title matches sort ahead of answer-only matches, keeping canonical FAQ order
 * as the stable tie-breaker. An empty query returns the first `limit` articles.
 */
export function searchHelpBundle(
  bundle: HelpLocaleBundle,
  query: string,
  limit = 15,
): HelpSearchHit[] {
  const prepared = prepareBundle(bundle);
  const trimmed = query.trim();
  if (!trimmed) {
    return prepared.slice(0, limit).map(({ article, lead }) => ({
      ...article,
      titleMark: null,
      snippet: null,
      lead,
    }));
  }

  const match = textTermsMatcher(trimmed);
  type Ranked = {
    hit: HelpSearchHit;
    titleExact: boolean;
    titleRank: number;
    answerExact: boolean;
    answerRank: number;
    order: number;
  };
  const ranked: Ranked[] = [];

  for (let i = 0; i < prepared.length; i++) {
    const { article, plain, lead } = prepared[i]!;
    const titleMark = match(article.q);
    const answerMark = match(plain);
    const combinedMark = !titleMark && !answerMark ? match(`${article.q}\n${plain}`) : null;
    if (!titleMark && !answerMark && !combinedMark) continue;

    const snippet = answerMark || combinedMark ? helpAnswerSnippet(plain, trimmed) : null;
    ranked.push({
      hit: {
        ...article,
        titleMark,
        snippet,
        lead,
      },
      titleExact: !!titleMark?.exactPhrase,
      titleRank: titleMark?.rank ?? 0,
      answerExact: !!answerMark?.exactPhrase,
      answerRank: answerMark?.rank ?? (combinedMark?.rank ?? 0),
      order: i,
    });
  }

  return ranked
    .sort(
      (a, b) =>
        Number(b.titleExact) - Number(a.titleExact) ||
        b.titleRank - a.titleRank ||
        Number(b.answerExact) - Number(a.answerExact) ||
        b.answerRank - a.answerRank ||
        a.order - b.order,
    )
    .slice(0, limit)
    .map((r) => r.hit);
}
