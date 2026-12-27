import type { MouseEvent as ReactMouseEvent } from 'react';

type HelpOpener = (articleId: string) => void;

export function isHelpArticleId(id: string): boolean {
  return /^[a-z0-9-]+$/.test(id);
}

let opener: HelpOpener | null = null;

/** Registered by `NotesView` while the app shell (and Ninja) is mounted. */
export function registerNinjaHelpOpener(fn: HelpOpener | null): void {
  opener = fn;
}

/**
 * Open a Help entry (`/help/<id>`) directly inside Ninja's offline reader.
 * Returns `true` when handled in-app, or `false` on screens without Ninja
 * (signed-out, onboarding, marketing) so the caller falls back to the URL.
 */
export function openNinjaHelpArticle(articleId: string): boolean {
  if (!opener || !isHelpArticleId(articleId)) return false;
  opener(articleId);
  return true;
}

/**
 * Click handler for `<a data-pn-ninja-help={id} href={...}>` guide links.
 * Lets modified clicks (Cmd/Ctrl/Shift/Alt/middle-click) open the web URL in
 * a new tab, skips clicks already handled by `handleNativeAnchorClick`, and
 * falls back to normal navigation when Ninja is not mounted.
 */
export function handleNinjaHelpClick(e: ReactMouseEvent<HTMLAnchorElement>, articleId: string): void {
  if (e.defaultPrevented) return;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  if (openNinjaHelpArticle(articleId)) e.preventDefault();
}
