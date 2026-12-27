/**
 * What the extension reads from a page: injected into the tab in front when
 * the popup opens on the Clip tab or the person clips, never declared for every
 * page. Its HTML clone drops hidden elements and form fields: no typed value.
 */
export interface CapturedPage {
  url: string;
  title: string;
  html: string;
  selectionHtml: string;
  stamp?: number;
  baseUrl?: string;
  article?: { title: string; byline: string };
}

/** Runs in the page. Self-contained: executeScript serializes it. */
export function capturePage(): CapturedPage | null {
  if (document.designMode?.toLowerCase() === 'on') return null;
  const root = document.documentElement;
  const clone = root.cloneNode(true) as HTMLElement;
  const FIELDS = 'input, textarea, select, script, noscript, template, [contenteditable]:not([contenteditable="false"])';
  const inField = (node: Node) => {
    const el = node instanceof Element ? node : node.parentElement;
    return !!el?.closest(FIELDS) || (el instanceof HTMLElement && el.isContentEditable);
  };

  // Live ranges on the detached clone follow removals, including partial
  // selections. No attributes or selection changes touch the original page.
  const counterpart = (node: Node): Node | null => {
    const path: number[] = [];
    while (node !== root) {
      if (!node.parentNode) return null;
      path.push(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
      node = node.parentNode;
    }
    let copy: Node = clone;
    for (const index of path.reverse()) copy = copy.childNodes[index]!;
    return copy;
  };
  const ranges: Range[] = [];
  let active = document.activeElement;
  // This function is serialized on its own, so use the browser's shadow API here.
  const dom = (globalThis as { chrome?: { dom?: { openOrClosedShadowRoot?: (el: Element) => ShadowRoot | null } } }).chrome?.dom;
  while (active) {
    const host = active as Element & { openOrClosedShadowRoot?: ShadowRoot | null };
    const inner = (host.shadowRoot ?? host.openOrClosedShadowRoot ?? dom?.openOrClosedShadowRoot?.(host))?.activeElement;
    if (!inner) break;
    active = inner;
  }
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && !(active && inField(active))) {
    for (let i = 0; i < sel.rangeCount; i++) {
      const range = sel.getRangeAt(i);
      if ([range.startContainer, range.endContainer, range.commonAncestorContainer].some(inField)) continue;
      const start = counterpart(range.startContainer);
      const end = counterpart(range.endContainer);
      if (!start || !end) continue;
      const mapped = document.createRange();
      mapped.setStart(start, range.startOffset);
      mapped.setEnd(end, range.endOffset);
      ranges.push(mapped);
    }
  }

  // executeScript cannot import the clip engine. Copy only the article fields
  // for the clip engine's JSON-LD fallback, never the script or unrelated JSON.
  const article = (value: unknown, depth = 0): Record<string, unknown> | undefined => {
    if (depth > 4 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = article(item, depth + 1);
        if (found) return found;
      }
      return;
    }
    const node = value as Record<string, unknown>;
    const types = [node['@type']].flat();
    return types.some((t) => typeof t === 'string' && /^(?:Article|NewsArticle|BlogPosting|Report|ScholarlyArticle|TechArticle|Recipe|WebPage|HowTo)$/.test(t))
      ? node : article(node['@graph'], depth + 1);
  };
  let attribution: Record<string, unknown> | undefined;
  let remaining = 256_000;
  for (const script of clone.querySelectorAll('script[type="application/ld+json"]')) {
    if (script.parentElement?.closest(FIELDS)) continue;
    const json = script.textContent ?? '';
    if (json.length > remaining) continue;
    remaining -= json.length;
    try {
      attribution = article(JSON.parse(json));
      if (attribution) break;
    } catch {
      // Another structured block may still describe the article.
    }
  }

  const drop: Element[] = [];
  const originals = root.querySelectorAll('*');
  const copies = clone.querySelectorAll('*');
  originals.forEach((el, i) => {
    // Head metadata supplies the article title, author and canonical URL.
    if (document.head?.contains(el) && el.matches('head, title, meta, base, link')) return;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
        style.contentVisibility === 'hidden') drop.push(copies[i]!);
  });
  for (const el of drop) el.remove();
  const box = document.createElement('div');
  for (const range of ranges) box.appendChild(range.cloneContents());
  for (const el of clone.querySelectorAll(FIELDS)) el.remove();
  let fields: CapturedPage['article'];
  if (attribution) {
    const authors = [attribution.author].flat().map((v) =>
      v && typeof v === 'object' ? (v as Record<string, unknown>).name : v,
    ).filter((v): v is string => typeof v === 'string' && !!v).slice(0, 3).join(', ');
    const line = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
    fields = { title: line(attribution.headline) || line(attribution.name), byline: line(authors) };
  }
  let selectionHtml = '';
  if (ranges.length) {
    for (const el of Array.from(box.querySelectorAll(FIELDS))) el.remove();
    selectionHtml = box.innerHTML;
  }
  return { url: location.href, stamp: performance.timeOrigin, baseUrl: document.baseURI, title: document.title, html: `<!doctype html>${clone.outerHTML}`, selectionHtml, ...(fields && { article: fields }) };
}
