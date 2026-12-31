/**
 * Isolated-world registry of overlay hosts drawn by the extension's own page
 * scripts (inline autofill, Ninja palette, element picker, crop overlay).
 * Page scripts never see this WeakSet.
 */
function hosts(): WeakSet<Element> {
  const g = globalThis as { __pnOwnedHosts?: WeakSet<Element> };
  return (g.__pnOwnedHosts ??= new WeakSet<Element>());
}

export function markOwnedHost(host: Element): void {
  hosts().add(host);
}

export function forgetOwnedHost(host: Element): void {
  hosts().delete(host);
}

/** True when `el` is a registered extension host or sits inside one's shadow root. */
export function isSharedOwned(el: Element): boolean {
  const set = hosts();
  if (set.has(el)) return true;
  const root = el.getRootNode();
  return root instanceof ShadowRoot && set.has(root.host);
}
