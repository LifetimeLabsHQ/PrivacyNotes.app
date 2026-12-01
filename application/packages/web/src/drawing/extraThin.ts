/**
 * Adds an "Extra thin" (0.5) stroke width option to Excalidraw's Stroke width
 * row, right before Thin (1). Excalidraw 0.18.1 renders only Thin (1), Bold (2)
 * and Extra bold (4) in its panel, while its renderer and `.excalidraw` scene
 * format accept any positive `strokeWidth` directly (`strokeWidth * 4.25` for
 * freedraw, `strokeWidth` for shapes).
 *
 * Mounted on the canvas host via a MutationObserver (like `linkPopup.ts`), so
 * both the wide panel and the phone bottom sheet get the button whenever
 * Excalidraw mounts the Stroke width fieldset, without patching the package.
 * `tests/excalidrawContract.test.ts` pins the `strokeWidth-thin` anchor and
 * `stroke-width` group this relies on.
 * Spec: docs/internal/specs/drawing.md (section 0)
 */

const ATTR = 'data-pn-extra-thin';
const THIN_INPUT = '.excalidraw input[data-testid="strokeWidth-thin"]';

export type ExtraThinHandle = {
  setActive: (active: boolean) => void;
  dispose: () => void;
};

function makeOption(label: string, active: boolean, onSelect: () => void): HTMLButtonElement {
  // Uses a button (role="radio") rather than <input type="radio" name="stroke-width">:
  // React 19 throws if a non-React radio input shares a `name` with React-managed
  // radios in Excalidraw's group. `.buttonList button` inherits the exact same
  // Excalidraw and drawing.css styling as `.buttonList label`.
  const el = document.createElement('button');
  el.type = 'button';
  el.setAttribute(ATTR, '');
  el.setAttribute('role', 'radio');
  el.setAttribute('aria-checked', String(active));
  el.setAttribute('aria-label', label);
  el.setAttribute('title', label);
  el.setAttribute('data-testid', 'strokeWidth-extraThin');
  el.classList.toggle('active', active);
  el.addEventListener('click', onSelect);

  // Matches Excalidraw's Thin / Bold / Extra bold line icons (viewBox 0 0 20 20,
  // stroke widths 1.25 / 2.5 / 3.75) at half of Thin.
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('role', 'img');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', 'M4.167 10h11.666');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '0.65');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);

  el.append(svg);
  return el;
}

export function keepExtraThinOption(
  host: HTMLElement | null,
  label: string,
  initialActive: boolean,
  onSelect: () => void,
): ExtraThinHandle {
  if (!host) return { setActive: () => {}, dispose: () => {} };
  let active = initialActive;

  const sync = () => {
    const thinLabel = host.querySelector<HTMLInputElement>(THIN_INPUT)?.closest('label');
    const list = thinLabel?.parentElement;
    if (!thinLabel || !list) return;
    let el = list.querySelector<HTMLButtonElement>(`button[${ATTR}]`);
    if (!el) {
      el = makeOption(label, active, onSelect);
      list.insertBefore(el, thinLabel);
    } else if (el.nextElementSibling !== thinLabel) {
      list.insertBefore(el, thinLabel);
    }
    el.classList.toggle('active', active);
    el.setAttribute('aria-checked', String(active));
  };

  const observer = new MutationObserver(sync);
  observer.observe(host, { childList: true, subtree: true });
  sync();

  return {
    setActive(next: boolean) {
      active = next;
      sync();
    },
    dispose() {
      observer.disconnect();
      host.querySelectorAll(`button[${ATTR}]`).forEach((n) => n.remove());
    },
  };
}
