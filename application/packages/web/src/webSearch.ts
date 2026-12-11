/**
 * "Search the web": the editor's selection menu and Ninja's row open the
 * words in one engine, in the browser. One engine and no setting; a
 * browser tells a page nothing of its own default engine.
 */

const WEB_SEARCH = 'https://duckduckgo.com/?q=';
/** A search engine reads a query, not a page: longer text is cut. */
const WEB_SEARCH_MAX = 300;

/** Text as one search query: one line, trimmed, at most WEB_SEARCH_MAX characters. */
export function webSearchQuery(text: string): string {
  return [...text.replace(/\s+/g, ' ').trim()].slice(0, WEB_SEARCH_MAX).join('').trim();
}

/** The address that searches the web for `query`. */
export function webSearchUrl(query: string): string {
  return WEB_SEARCH + encodeURIComponent(query);
}
