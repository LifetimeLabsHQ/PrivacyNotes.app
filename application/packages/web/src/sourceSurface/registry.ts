import type { SourceSurface } from './types';

/**
 * Every mounted source surface. A split view or several tabs mount more than
 * one, so a caller asks by pane, by element or by focus, never "the first".
 */
const surfaces = new Set<SourceSurface>();
const arrivals = new Set<(s: SourceSurface) => void>();

/** Add a surface and announce it; the returned function removes it. */
export function registerSourceSurface(s: SourceSurface): () => void {
  surfaces.add(s);
  arrivals.forEach((cb) => cb(s));
  return () => {
    surfaces.delete(s);
  };
}

/** Calls `cb` each time a surface is added, so a caller can wait for one
 *  that comes late (the vim surface, after its chunk loads) rather than
 *  count frames. The returned function stops it. */
export function onSourceSurfaceAdded(cb: (s: SourceSurface) => void): () => void {
  arrivals.add(cb);
  return () => {
    arrivals.delete(cb);
  };
}

/** The surface inside `scope` (a pane). */
export function sourceSurfaceIn(scope: ParentNode | null | undefined): SourceSurface | null {
  if (!scope) return null;
  for (const s of surfaces) if (scope.contains(s.root)) return s;
  return null;
}

/** Ends the wait of the button pressed last. */
let endWait = (): void => {};

/**
 * For a button that swaps the editor in `scope`: the new one gets the focus once it is ready.
 * Left on the page, the keys typed next would be the app's shortcuts. Whoever has
 * taken the focus somewhere else by then keeps it.
 */
export function focusNextSurface(scope: ParentNode | null | undefined): void {
  endWait();
  const button = document.activeElement;
  endWait = onSourceSurfaceAdded((s) => {
    if (!scope?.contains(s.root)) return;
    endWait();
    void s.ready.then(() => {
      if (surfaces.has(s) && [button, document.body].includes(document.activeElement)) s.focus();
    });
  });
}

/** The surface that contains `el`. */
export function sourceSurfaceOf(el: Element | null | undefined): SourceSurface | null {
  if (!el) return null;
  for (const s of surfaces) if (s.root.contains(el)) return s;
  return null;
}

/** The surface that holds the focus, if any. */
export function focusedSourceSurface(): SourceSurface | null {
  return sourceSurfaceOf(document.activeElement);
}
