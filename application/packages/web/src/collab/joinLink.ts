/**
 * Parser, builder, and boot-time capture for single-use Shared Space invite
 * links (`#join-space=...`) and standalone Pro seat claim links (`#seat=...`).
 * Completely separate from `qrSignIn.ts` so sharing links never carry phrases.
 */

import { APP_ORIGIN } from '../hosts';
import { isUuid } from '../uuid';

const TOKEN_RE = /^[0-9a-f]{16,128}$/i;
const COMMIT_RE = /^[0-9a-f]{64}$/i;
const JOIN_PATH = '/join';
const PENDING_COLLAB_KEY = 'privacynotes.collab.pendingLink';
const PENDING_COLLAB_TTL_MS = 30 * 60 * 1000;

export interface ParsedJoinLink {
  spaceId: string;
  inviteToken: string;
  inviterCommit: string;
}

interface ParsedSeatLink {
  seatToken: string;
}

export type ParsedCollabLink =
  | ({ kind: 'space' } & ParsedJoinLink)
  | ({ kind: 'seat' } & ParsedSeatLink);

export function buildSharedSpaceInviteUrl(
  spaceId: string,
  inviteToken: string,
  inviterCommit: string,
): string {
  return `${APP_ORIGIN}${JOIN_PATH}#join-space=${encodeURIComponent(spaceId)}&t=${encodeURIComponent(inviteToken)}&c=${encodeURIComponent(inviterCommit)}`;
}

export function buildSeatClaimUrl(seatToken: string): string {
  return `${APP_ORIGIN}${JOIN_PATH}#seat=${encodeURIComponent(seatToken)}`;
}

/** Desktop-only handoff link (`privacynotes://join#...`) for computer browsers. */
export function desktopCollabUrl(link: ParsedCollabLink): string {
  return link.kind === 'space'
    ? `privacynotes://join#join-space=${encodeURIComponent(link.spaceId)}&t=${encodeURIComponent(link.inviteToken)}&c=${encodeURIComponent(link.inviterCommit)}`
    : `privacynotes://join#seat=${encodeURIComponent(link.seatToken)}`;
}

/** Strict deep-link guard for OS-delivered Shared Space / Pro seat links. */
export function parseCollabDeepLink(raw: string): ParsedCollabLink | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === 'privacynotes:') {
    if (url.hostname !== 'join' || url.port || url.search) return null;
    if (url.pathname && url.pathname !== '/') return null;
    return parseCollabLinkInput(url.hash);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const own = typeof window !== 'undefined' ? window.location.origin : '';
  if (url.origin !== APP_ORIGIN && url.origin !== own) return null;
  if (url.pathname.replace(/\/+$/, '') !== JOIN_PATH) return null;
  return parseCollabLinkInput(url.hash);
}

/** Parse either a full sharing URL, a fragment `#join-space=...`, or raw `spaceId:token:commit`. */
export function parseSharedSpaceInviteInput(input: string): ParsedJoinLink | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let fragment = trimmed;
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx >= 0) fragment = trimmed.slice(hashIdx + 1);
  if (fragment.startsWith('join-space=')) {
    const params = new URLSearchParams(fragment);
    const spaceId = (params.get('join-space') ?? '').trim();
    const inviteToken = (params.get('t') ?? '').trim();
    const inviterCommit = (params.get('c') ?? '').trim().toLowerCase();
    if (isUuid(spaceId) && TOKEN_RE.test(inviteToken) && COMMIT_RE.test(inviterCommit)) {
      return { spaceId, inviteToken, inviterCommit };
    }
  }

  const parts = trimmed.split(':');
  if (parts.length === 3) {
    const spaceId = parts[0]!.trim();
    const inviteToken = parts[1]!.trim();
    const inviterCommit = parts[2]!.trim().toLowerCase();
    if (isUuid(spaceId) && TOKEN_RE.test(inviteToken) && COMMIT_RE.test(inviterCommit)) {
      return { spaceId, inviteToken, inviterCommit };
    }
  }

  return null;
}

/** Parse either a full seat claim URL or a `#seat=...` fragment. */
function parseSeatClaimInput(input: string): ParsedSeatLink | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let fragment = trimmed;
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx >= 0) fragment = trimmed.slice(hashIdx + 1);
  if (!fragment.startsWith('seat=')) return null;
  const params = new URLSearchParams(fragment);
  const seatToken = (params.get('seat') ?? '').trim();
  return TOKEN_RE.test(seatToken) ? { seatToken } : null;
}

/** Parse either a Shared Space invite link or a standalone Pro seat claim link. */
export function parseCollabLinkInput(input: string): ParsedCollabLink | null {
  const space = parseSharedSpaceInviteInput(input);
  if (space) return { kind: 'space', ...space };
  const seat = parseSeatClaimInput(input);
  if (seat) return { kind: 'seat', ...seat };
  return null;
}

export function formatCollabLinkUrl(link: ParsedCollabLink): string {
  return link.kind === 'space'
    ? buildSharedSpaceInviteUrl(link.spaceId, link.inviteToken, link.inviterCommit)
    : buildSeatClaimUrl(link.seatToken);
}

function scrubLocationHash(): void {
  try {
    const cleanPath = window.location.pathname.replace(/\/+$/, '') === JOIN_PATH ? '/' : window.location.pathname;
    window.history.replaceState(null, '', cleanPath + window.location.search);
  } catch {
    /* ignore restricted history contexts */
  }
}

/**
 * Capture `#join-space=...` or `#seat=...` from `window.location.hash` at app
 * boot into sessionStorage so links survive onboarding and OAuth sign-in
 * redirects, and immediately scrub `/join` and the single-use token from the URL bar.
 */
export function captureCollabLinkFromLocation(): void {
  if (typeof window === 'undefined') return;
  const parsed = parseCollabLinkInput(window.location.hash);
  if (parsed) {
    try {
      sessionStorage.setItem(PENDING_COLLAB_KEY, JSON.stringify({ link: parsed, at: Date.now() }));
    } catch {
      /* ignore restricted storage */
    }
    scrubLocationHash();
  } else if (window.location.pathname.replace(/\/+$/, '') === JOIN_PATH) {
    scrubLocationHash();
  }
}

/** Non-destructive read of a waiting invite captured at boot (used by the signed-out handoff card). */
export function peekPendingCollabLink(): ParsedCollabLink | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(PENDING_COLLAB_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { link?: unknown; at?: unknown };
    if (typeof parsed.at !== 'number' || Date.now() - parsed.at > PENDING_COLLAB_TTL_MS) return null;
    if (!parsed.link || typeof parsed.link !== 'object') return null;
    const rec = parsed.link as Record<string, unknown>;
    if (
      rec.kind === 'space' &&
      typeof rec.spaceId === 'string' &&
      typeof rec.inviteToken === 'string' &&
      typeof rec.inviterCommit === 'string'
    ) {
      const inviterCommit = rec.inviterCommit.toLowerCase();
      return isUuid(rec.spaceId) && TOKEN_RE.test(rec.inviteToken) && COMMIT_RE.test(inviterCommit)
        ? { kind: 'space', spaceId: rec.spaceId, inviteToken: rec.inviteToken, inviterCommit }
        : null;
    }
    if (rec.kind === 'seat' && typeof rec.seatToken === 'string' && TOKEN_RE.test(rec.seatToken)) {
      return { kind: 'seat', seatToken: rec.seatToken };
    }
  } catch {
    /* ignore corrupt storage */
  }
  return null;
}

/**
 * Consume a waiting `#join-space=...` or `#seat=...` link from either live
 * `window.location.hash` or boot-captured sessionStorage.
 */
export function takePendingCollabLink(): ParsedCollabLink | null {
  if (typeof window === 'undefined') return null;
  const direct = parseCollabLinkInput(window.location.hash);
  if (direct) {
    scrubLocationHash();
    return direct;
  }
  const stored = peekPendingCollabLink();
  try {
    sessionStorage.removeItem(PENDING_COLLAB_KEY);
  } catch {
    /* ignore restricted storage */
  }
  return stored;
}
