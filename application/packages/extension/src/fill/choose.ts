/**
 * Which frame of a tab gets the login. One frame, the best one, and only a
 * frame whose own address matches the login. The address is the one the
 * browser gave for the frame, never one the page said.
 * Spec: docs/internal/plans/click-to-fill.md (sections 3.3 and 3.6)
 */
import type { LoginCopyEntry } from '@notes/shared/extension';
import { matchLogins, sameDomainTier } from '../match';
import type { FrameReport } from './types';

export interface ProbedFrame {
  frameId: number;
  documentId?: string;
  /** From the browser: the sender of the probe message, or the tab for frame 0. */
  url: string;
  report: FrameReport;
}

export interface ChooseFrameOptions {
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

/** `https:`, or this computer itself. */
export function secure(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  } catch {
    return false;
  }
}

/** True when `url` is plaintext HTTP outside localhost/loopback. */
export function isInsecureHttp(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && !secure(url);
  } catch {
    return false;
  }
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
    if (allowMismatch) {
      // Manual cross-domain fill stays strictly on the tab's own origin: never
      // fill a third-party iframe when the user confirmed the top-level site.
      if (!tabOrigin || originOf(frame.url) !== tabOrigin) continue;
    } else if (!matchLogins([login], frame.url).length) {
      continue;
    }
    if (onPageLoad) {
      if (!tabOrigin || originOf(frame.url) !== tabOrigin) continue;
      const { step, sure } = frame.report;
      if (step !== 'login' && !(step === 'username' && sure)) continue;
    }
    const rank = rankOf(frame, onPageLoad ? false : canCode);
    if (rank === null) continue;
    // Saved for plain http only by an http address on the same registrable
    // domain (never an equivalent domain, never on a manual mismatch fill, and
    // never automatically on page load): a printer's http address must not open
    // the shop's https login to a plain page (beta #217 item 3).
    const savedPlain = !allowMismatch && !onPageLoad && login.urls.some((u) => /^http:\/\//i.test(u.trim()) && sameDomainTier(u, frame.url) >= 2);
    if (!secure(frame.url) && !savedPlain) {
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
