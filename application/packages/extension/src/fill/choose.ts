/**
 * Which frame of a tab gets the login. One frame, the best one, and only a
 * frame whose own address matches the login. The address is the one the
 * browser gave for the frame, never one the page said.
 */
import { secure, isInsecureHttp } from '@web/loginExtras';
import type { LoginCopyEntry } from '@notes/shared/extension';
import { loginMatchTier, pageLoadMatch, sameDomainTier, SAME_SITE_TIER, type MatchTier } from '../match';
import type { FrameReport } from './types';

export { secure, isInsecureHttp };

export interface ProbedFrame {
  frameId: number;
  documentId?: string;
  /** From the browser: the sender of the probe message, or the tab for frame 0. */
  url: string;
  report: FrameReport;
}

export interface FrameTarget {
  preferredFrameId?: number;
  frameUrl?: string;
}

export function matchesTarget(frame: Pick<ProbedFrame, 'frameId' | 'url'>, options?: FrameTarget): boolean {
  if (options?.preferredFrameId === undefined) return true;
  return frame.frameId === options.preferredFrameId && (!options.frameUrl ||
    (originOf(frame.url) !== null && originOf(frame.url) === originOf(options.frameUrl)));
}

export interface ChooseFrameOptions extends FrameTarget {
  codeOnly?: boolean;
  minTier?: MatchTier;
  /** True only after explicit user confirmation in the popup for a login whose
   *  saved domains do not match the page. Restricts filling strictly to secure
   *  frames sharing `tabOrigin`. */
  allowDomainMismatch?: boolean;
  /** Opt-in automatic fill on page load: restricts filling strictly to secure
   *  same-origin frames with a login form or clear username step (no cross-origin
   *  iframes, no plaintext HTTP, no standalone 2FA codes, no weak email guesses). */
  onPageLoad?: boolean;
  tabOrigin?: string | null;
}

/** Two web addresses share the same scheme, host and port. Opaque or malformed
 *  addresses match nothing. */
export function originOf(url: string): string | null {
  try {
    const origin = new URL(url).origin;
    return origin && origin !== 'null' ? origin : null;
  } catch {
    return null;
  }
}

/** Browser-trusted frame URL from `MessageSender`. Firefox can leave
 *  `sender.url` at `"about:blank"` on dynamically navigated iframes while
 *  setting `sender.origin` to the real `http(s)` origin; isolated scripts
 *  refuse real `about:blank`/`about:srcdoc` documents via `location.protocol`. */
export function senderFrameUrl(sender: { url?: string; origin?: string; frameId?: number; tab?: { url?: string } }): string {
  const url = sender.url ?? '';
  if (url && url !== 'about:blank') return url;
  if (url === 'about:blank' && typeof sender.origin === 'string') {
    const orig = originOf(sender.origin);
    if (orig && /^https?:\/\//i.test(orig)) return `${orig}/`;
  }
  return sender.frameId === 0 ? (sender.tab?.url ?? '') : url;
}

export function permitsLoginTransport(login: LoginCopyEntry, url: string): boolean {
  return secure(url) || (isInsecureHttp(url) && login.urls.some((u) =>
    /^http:\/\//i.test(u.trim()) && sameDomainTier(u, url) >= SAME_SITE_TIER));
}

/** 1 is best. A step this frame may not do has no rank. */
function rankOf(frame: ProbedFrame, canCode: boolean): number | null {
  const { step, sure, focused } = frame.report;
  const top = frame.frameId === 0;
  if (step === 'login') return 1;
  // A code alone goes to the top frame only.
  if (step === 'code') return canCode && top ? (sure ? 2 : 4) : null;
  if (step === 'username') return sure ? 3 : top || focused ? 5 : null;
  return null;
}

/**
 * The frame to fill, or none. `insecure` says that a frame would have been
 * filled but its page is `http:` while every address of the login that
 * matches it is secure.
 */
export function chooseFrame(
  frames: readonly ProbedFrame[],
  login: LoginCopyEntry,
  canCode: boolean,
  options?: ChooseFrameOptions,
): { frame?: ProbedFrame; insecure: boolean } {
  const allowMismatch = options?.allowDomainMismatch === true;
  const onPageLoad = options?.onPageLoad === true;
  const tabOrigin = options?.tabOrigin ?? null;
  let insecure = false;
  const ranked: { frame: ProbedFrame; rank: number }[] = [];
  for (const frame of frames) {
    if (!matchesTarget(frame, options)) continue;
    if (options?.codeOnly && (!canCode || !frame.report.code || (frame.frameId !== 0 && options.preferredFrameId === undefined))) continue;
    const tier = loginMatchTier(login, frame.url);
    if (allowMismatch) {
      // Manual cross-domain fill stays strictly on the tab's own origin: never
      // fill a third-party iframe when the user confirmed the top-level site.
      if (!tabOrigin || originOf(frame.url) !== tabOrigin) continue;
    } else if (!tier || (options?.preferredFrameId !== undefined && tier < (options.minTier ?? 1))) {
      continue;
    }
    if (onPageLoad) {
      if (!pageLoadMatch(login, frame.url) || !tabOrigin || originOf(frame.url) !== tabOrigin) continue;
      const { step, sure } = frame.report;
      if (step !== 'login' && !(step === 'username' && sure)) continue;
    }
    const rank = options?.codeOnly && !onPageLoad ? 1 : rankOf(frame, onPageLoad ? false : canCode);
    if (rank === null) continue;
    // Saved for plain http only by an http address on the same registrable
    // domain (never an equivalent domain, never on a manual mismatch fill, and
    // never automatically on page load): a printer's http address must not open
    // the shop's https login to a plain page.
    if ((frame.frameId !== 0 && tabOrigin && secure(frame.url) && !secure(tabOrigin)) ||
        (!secure(frame.url) && (allowMismatch || onPageLoad || !permitsLoginTransport(login, frame.url)))) {
      insecure = true;
      continue;
    }
    ranked.push({ frame, rank });
  }
  ranked.sort(
    (a, b) =>
      a.rank - b.rank ||
      Number(b.frame.report.focused) - Number(a.frame.report.focused) ||
      Number(b.frame.frameId === 0) - Number(a.frame.frameId === 0) ||
      a.frame.frameId - b.frame.frameId,
  );
  const frame = ranked[0]?.frame;
  return { frame, insecure: !frame && insecure };
}
