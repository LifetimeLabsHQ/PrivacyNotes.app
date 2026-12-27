/**
 * Permissions Policy `<iframe allow="...">` check for Firefox cross-origin
 * subframes, where `Document.prototype.permissionsPolicy` is unavailable.
 */
import type { PasskeyKind } from './passkeyWire';

export type WebAuthnPolicyFeature = 'publickey-credentials-get' | 'publickey-credentials-create';

/** Evaluate one `<iframe allow="...">` attribute for `feature` and `iframeOrigin`. */
export function parseAllowDirective(
  allowAttr: string,
  feature: WebAuthnPolicyFeature,
  iframeOrigin: string,
  parentOrigin: string,
  srcOrigin: string = iframeOrigin,
): boolean {
  if (!iframeOrigin || iframeOrigin === 'null') return false;
  const sameOrigin = iframeOrigin === parentOrigin;
  const trimmed = allowAttr.trim();
  if (!trimmed) return sameOrigin;

  for (const rawItem of trimmed.split(';')) {
    const tokens = rawItem.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    if (tokens[0]!.toLowerCase() !== feature) continue;
    const allowlist = tokens.slice(1);
    // W3C Permissions Policy: a named feature with no explicit allowlist
    // defaults to the iframe's own `src` origin (`'src'`).
    if (allowlist.length === 0) return iframeOrigin === srcOrigin;
    const lowered = allowlist.map((t) => t.toLowerCase());
    if (lowered.includes("'none'")) return false;
    if (lowered.includes('*')) return true;
    for (let i = 0; i < allowlist.length; i++) {
      const tok = lowered[i]!;
      if (tok === "'src'" && iframeOrigin === srcOrigin) return true;
      if (tok === "'self'" && sameOrigin) return true;
      if (tok.startsWith('http://') || tok.startsWith('https://')) {
        try {
          if (new URL(allowlist[i]!).origin === iframeOrigin) return true;
        } catch {
          // Ignore malformed allowlist tokens per spec.
        }
      }
    }
    return false;
  }

  // Feature not listed in `allow`: WebAuthn default allowlist is `'self'`.
  return sameOrigin;
}

function collectIframes(root: Document | ShadowRoot, out: HTMLIFrameElement[], depth = 0): void {
  if (depth > 8) return;
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el.tagName === 'IFRAME') out.push(el as HTMLIFrameElement);
    // Firefox WebExtension isolated worlds expose `openOrClosedShadowRoot`.
    const sr = (el as HTMLElement & { openOrClosedShadowRoot?: ShadowRoot | null }).openOrClosedShadowRoot ?? (el as HTMLElement).shadowRoot;
    if (sr) collectIframes(sr, out, depth + 1);
  }
}

/**
 * Inspect parent-document `<iframe>` elements matching `frameOrigin` and return
 * whether `allow` delegates `publickey-credentials-{get,create}`. Returns `null`
 * when no matching iframe is visible in `doc` (e.g. nested cross-origin frame).
 */
export function checkDocumentIframeAllow(
  doc: Document, frameOrigin: string, kind: PasskeyKind,
  child?: { id: number; frameId: (win: Window) => number | undefined },
): boolean | null {
  const parentOrigin = doc.location?.origin;
  if (!parentOrigin || parentOrigin === 'null' || !frameOrigin || frameOrigin === 'null') return null;
  const feature: WebAuthnPolicyFeature = kind === 'create' ? 'publickey-credentials-create' : 'publickey-credentials-get';
  const iframes: HTMLIFrameElement[] = [];
  collectIframes(doc, iframes);
  let matched = 0;
  for (const iframe of iframes) {
    if (child && (!iframe.contentWindow || child.frameId(iframe.contentWindow) !== child.id)) continue;
    let srcOrigin = '';
    const src = iframe.getAttribute('src');
    if (src && !iframe.hasAttribute('srcdoc')) {
      try {
        srcOrigin = new URL(src, doc.baseURI || doc.location.href).origin;
      } catch {
        // Only an explicit grant can cover an unidentified source origin.
      }
    }
    if (!child && srcOrigin !== frameOrigin) continue;
    matched++;
    const allow = iframe.getAttribute('allow') ?? '';
    if (!parseAllowDirective(allow, feature, frameOrigin, parentOrigin, srcOrigin)) return false;
  }
  return matched > 0 ? true : null;
}

interface ParentPolicy {
  allowed?: boolean | null;
  origin?: string;
  parentFrameId?: number;
}

export async function checkFrameChain(
  child: number, parent: number | undefined, origin: string, topOrigin: string,
  ask: (parent: number, child: number, origin: string) => Promise<ParentPolicy | undefined>,
  intermediate?: string[],
): Promise<boolean> {
  const seen = new Set([child]);
  while (parent !== undefined && Number.isInteger(parent) && parent >= 0 && !seen.has(parent)) {
    // W3C Permissions Policy §9.7: each parent's `<iframe allow>` governs its
    // immediate child's origin, stepping upward via `reply.origin`.
    const reply = await ask(parent, child, origin);
    if (reply?.allowed !== true || !reply.origin) return false;
    if (parent === 0) return reply.origin === topOrigin;
    intermediate?.push(reply.origin);
    seen.add(parent);
    child = parent;
    origin = reply.origin;
    parent = reply.parentFrameId;
  }
  return false;
}
