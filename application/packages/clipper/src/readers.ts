/** Optional context from a known page. Only the page URL can supply a link
 *  destination. Text from the document is never interpreted as Markdown. */
import { cleanClipText, domPrototype } from './clean';
import { escapeText } from './markdown';

interface Reading {
  context: string;
  quote?: string;
}

function fields(doc: Document, selector: string, limit: number, count = 1): string[] {
  const matches = domPrototype(doc).querySelectorAll.call(doc, selector);
  if (matches.length > count) throw new RangeError();
  return Array.from(matches, (node) => {
    const raw = domPrototype(node).getAttribute.call(node, 'content') ?? node.textContent ?? '';
    if (raw.length > limit) throw new RangeError();
    return cleanClipText(raw).replace(/\s+/g, ' ').trim();
  }).filter(Boolean);
}

function chapters(doc: Document, id: string): string | null {
  const description = domPrototype(doc).querySelector.call(doc, '#description-inline-expander, #description, #description-text');
  if (!description || (description.textContent?.length ?? 0) > 24_000) return null;
  const copy = description.cloneNode(true) as Element;
  for (const br of Array.from(copy.querySelectorAll('br'))) br.replaceWith('\n');
  const lines: string[] = [];
  let previous = -1;
  for (const line of (copy.textContent ?? '').split('\n')) {
    const match = /^(\d{1,3}:\d\d(?::\d\d)?)\s+(?:[-–]\s+)?(.+)$/.exec(line.trim());
    if (!match) continue;
    const [, time, title] = match;
    const parts = time!.split(':').map(Number);
    const seconds = parts.reduce((result, part) => result * 60 + part);
    if (parts.slice(1).some((n) => n >= 60) || (!lines.length && seconds) || seconds <= previous) return null;
    if (lines.length >= 150 || title!.length > 300) return null;
    previous = seconds;
    lines.push(`- [${time}](https://www.youtube.com/watch?v=${id}&t=${seconds}s) ${escapeText(title!)}`);
  }
  return lines.length > 1 ? lines.join('\n') : null;
}

export function readSite(doc: Document, address: string): Reading | null {
  try {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    if (['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(url.hostname) && url.pathname === '/watch') {
      const ids = url.searchParams.getAll('v');
      if (ids.length !== 1 || !/^[\w-]{11}$/.test(ids[0]!)) return null;
      const context = chapters(doc, ids[0]!);
      return context ? { context } : null;
    }
    if (url.hostname === 'github.com') {
      const path = /^\/([\w-]{1,39}\/[\w.-]{1,100})(?:\/issues\/([1-9]\d{0,12}))?\/?$/.exec(url.pathname);
      if (!path) return null;
      const details = [escapeText(path[1]!)];
      const issue = path[2];
      if (issue) {
        const state = fields(doc, '.gh-header-meta .State, [data-testid="header-state"]', 40)[0];
        const author = fields(doc, '.gh-header-meta .author, [data-testid="issue-header-author"]', 100)[0];
        if (!state || !author) return null;
        details.push(escapeText('#' + issue), escapeText(state), '@' + escapeText(author));
      }
      const labels = fields(doc, issue ? '.IssueLabel, [data-testid="issue-label"]' : '.topic-tag, a[href^="https://github.com/topics/"]', 100, 50);
      if (labels.length) details.push(labels.map(escapeText).join(', '));
      else if (!issue) return null;
      return { context: details.join(' · ') };
    }
    if (url.hostname === 'arxiv.org') {
      const id = /^\/abs\/(\d{4}\.\d{4,5}(?:v[1-9]\d{0,3})?)\/?$/.exec(url.pathname)?.[1];
      if (!id) return null;
      const quote = fields(doc, 'blockquote.abstract', 16_000)[0]?.replace(/^abstract\s*:\s*/i, '');
      if (!quote) return null;
      const authors = fields(doc, 'meta[name="citation_author"]', 200, 50);
      const day = fields(doc, 'meta[name="citation_date"],meta[name="citation_publication_date"]', 40, 2)[0];
      const context = [authors.map(escapeText).join(', '), day && escapeText(day), `arXiv:${id}`, `[PDF](https://arxiv.org/pdf/${id})`];
      return { context: context.filter(Boolean).join(' · '), quote: escapeText(quote) };
    }
  } catch {
    // Unexpected markup or an oversized field leaves the ordinary clip intact.
  }
  return null;
}
