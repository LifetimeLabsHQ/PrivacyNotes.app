// Worker imports have no DOM. In a frame, capture the isolated world's methods
// before any measurement so named page elements cannot replace them.
const docProto = globalThis.Document?.prototype;
const getView = docProto && Object.getOwnPropertyDescriptor(docProto, 'defaultView')?.get;
const getStack = docProto?.elementsFromPoint;
const getHit = docProto?.elementFromPoint;
const getShadowHit = globalThis.ShadowRoot?.prototype.elementFromPoint;

export function documentView(doc: Document): Window | null {
  return getView?.call(doc) ?? null;
}

export function hitStack(doc: Document, x: number, y: number): Element[] | null {
  try {
    return getStack?.call(doc, x, y) ?? null;
  } catch {
    return null;
  }
}

export function elementAt(target: Element | ShadowRoot, x: number, y: number): Element | null {
  try {
    if (target instanceof ShadowRoot) return getShadowHit?.call(target, x, y) ?? null;
    return getHit?.call(target.ownerDocument, x, y) ?? null;
  } catch {
    return null;
  }
}
