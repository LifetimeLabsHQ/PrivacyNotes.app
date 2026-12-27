/**
 * Patch one DOM tree into the shape of another, node by node, so the Ninja
 * box (NinjaWindow.tsx) keeps its list scroll, mark animation and typing
 * field. A `keep` node keeps its value and children; only attributes follow.
 */

function syncAttributes(from: Element, to: Element, skipValue: boolean): void {
  for (const { name } of Array.from(from.attributes)) {
    if (!to.hasAttribute(name) && !(skipValue && name === 'value')) from.removeAttribute(name);
  }
  for (const { name, value } of Array.from(to.attributes)) {
    if (skipValue && name === 'value') continue;
    if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  }
}

export function morph(from: Element, to: Element, keep?: (el: Element) => boolean): void {
  const kept = !!keep?.(from);
  syncAttributes(from, to, kept);
  if (kept) return;
  const want = [...to.childNodes];
  want.forEach((next, i) => {
    const have = from.childNodes[i];
    if (!have) {
      from.appendChild(next.cloneNode(true));
    } else if (have.nodeType !== next.nodeType || (have instanceof Element && next instanceof Element && have.tagName !== next.tagName)) {
      have.replaceWith(next.cloneNode(true));
    } else if (have instanceof Element && next instanceof Element) {
      morph(have, next, keep);
    } else if (have.nodeValue !== next.nodeValue) {
      have.nodeValue = next.nodeValue;
    }
  });
  while (from.childNodes.length > want.length) from.lastChild!.remove();
}

/** The child indexes from `root` down to `node`, or null outside it. */
export function pathOf(root: Element, node: Element): number[] | null {
  const path: number[] = [];
  let at: Element | null = node;
  while (at && at !== root) {
    const parent: Element | null = at.parentElement;
    if (!parent) return null;
    path.unshift([...parent.children].indexOf(at));
    at = parent;
  }
  return at === root ? path : null;
}

/** The node `pathOf` named, or null when the tree changed under it. */
export function nodeAt(root: Element, path: readonly number[]): Element | null {
  let at: Element | undefined = root;
  for (const i of path) {
    at = at?.children[i];
    if (!at) return null;
  }
  return at ?? null;
}

const FRAME_TAGS = new Set('div span bdi p header section footer article main ul ol li button form input label kbd small strong em b i mark br hr h1 h2 h3 h4 code pre blockquote a time table thead tbody tr th td sup sub s u svg g path circle rect ellipse line polyline polygon title'.split(' '));
const FRAME_ATTRS = new Set('class id role title dir lang tabindex disabled readonly hidden placeholder autocomplete autocorrect autocapitalize spellcheck enterkeyhint type value width height viewBox d x y x1 y1 x2 y2 cx cy r rx ry points opacity fill-rule clip-rule stroke-width stroke-linecap stroke-linejoin transform'.split(' '));

/** Parse in inert template content. Only the switcher's display vocabulary reaches the live window. */
export function ninjaDialog(html: string): Element | null {
  const template = document.createElement('template');
  template.innerHTML = html;
  const root = template.content.firstElementChild;
  if (!root?.matches('div[role="dialog"]')) return null;
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (!FRAME_TAGS.has(el.localName)) {
      // Click paths count element siblings, even those we cannot display.
      const slot = document.createElement('span');
      slot.hidden = true;
      el.replaceWith(slot);
      continue;
    }
    for (const name of el.getAttributeNames()) {
      const value = el.getAttribute(name)!;
      if (name === 'style' && el instanceof HTMLElement) {
        const declarations = Array.from(el.style).map((prop) => [prop, el.style.getPropertyValue(prop)] as const);
        el.removeAttribute('style');
        for (const [prop, val] of declarations) {
          if (prop === 'background-image' && /^linear-gradient\(var\(--pn-label-[a-z-]+-tint\), var\(--pn-label-[a-z-]+-tint\)\)$/.test(val)) {
            el.style.setProperty(prop, val);
          } else if (/^(?:color|background-color|bottom|scroll-padding-bottom)$/.test(prop)
            && /^(?:#[a-f0-9]{3,8}|[\d.]+px|var\(--pn-[a-z0-9-]+\)|rgba?\([\d.,% ]+\)|calc\([\d.]+px \+ 2rem\))$/i.test(val)) el.style.setProperty(prop, val);
        }
      } else if (name === 'fill' || name === 'stroke') {
        if (!/^(?:none|currentColor|#[a-f0-9]{3,8})$/i.test(value)) el.removeAttribute(name);
      } else if (!FRAME_ATTRS.has(name) && !/^(?:aria|data)-[a-z0-9-]+$/.test(name)) el.removeAttribute(name);
    }
    if (el.localName === 'input') el.setAttribute('type', 'text');
    if (el.localName === 'button') el.setAttribute('type', 'button');
  }
  return root;
}
