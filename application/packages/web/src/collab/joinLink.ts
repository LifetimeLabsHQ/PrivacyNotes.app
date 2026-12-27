/**
 * Parser, builder, and boot-time capture for single-use Shared Space invite
 * links (`#join-space=...`) and standalone Pro seat claim links (`#seat=...`).
 * Completely separate from `qrSignIn.ts` so sharing links never carry phrases.
 */

import { isUuid } from '../uuid';

const TOKEN_RE = /^[0-9a-f]{16,128}$/i;
const PENDING_COLLAB_KEY = 'privacynotes.collab.pendingLink';
const PENDING_COLLAB_TTL_MS = 30 * 60 * 1000;

export interface ParsedJoinLink {
  spaceId: string;
  inviteToken: string;
}

interface ParsedSeatLink {
  seatToken: string;
}

export type ParsedCollabLink =
  | ({ kind: 'space' } & ParsedJoinLink)
  | ({ kind: 'seat' } & ParsedSeatLink);

export function buildSharedSpaceInviteUrl(spaceId: string, inviteToken: string): string {
  return `https://use.privacynotes.app/#join-space=${encodeURIComponent(spaceId)}&t=${encodeURIComponent(inviteToken)}`;
}

export function buildSeatClaimUrl(seatToken: string): string {
  return `https://use.privacynotes.app/#seat=${encodeURIComponent(seatToken)}`;
}

/** Parse either a full sharing URL, a fragment `#join-space=...`, or raw `spaceId:token`. */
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
    if (isUuid(spaceId) && TOKEN_RE.test(inviteToken)) {
      return { spaceId, inviteToken };
    }
  }

  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const spaceId = trimmed.slice(0, colonIdx).trim();
    const inviteToken = trimmed.slice(colonIdx + 1).trim();
    if (isUuid(spaceId) && TOKEN_RE.test(inviteToken)) {
      return { spaceId, inviteToken };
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
    ? buildSharedSpaceInviteUrl(link.spaceId, link.inviteToken)
    : buildSeatClaimUrl(link.seatToken);
}

function scrubLocationHash(): void {
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch {
    /* ignore restricted history contexts */
  }
}

/**
 * Capture `#join-space=...` or `#seat=...` from `window.location.hash` at app
 * boot into sessionStorage so links survive onboarding and OAuth sign-in
 * redirects, and immediately scrub the single-use token from the URL bar.
 */
export function captureCollabLinkFromLocation(): void {
  if (typeof window === 'undefined') return;
  const parsed = parseCollabLinkInput(window.location.hash);
  if (!parsed) return;
  try {
    sessionStorage.setItem(PENDING_COLLAB_KEY, JSON.stringify({ link: parsed, at: Date.now() }));
  } catch {
    /* ignore restricted storage */
  }
  scrubLocationHash();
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
  try {
    const raw = sessionStorage.getItem(PENDING_COLLAB_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_COLLAB_KEY);
    const parsed = JSON.parse(raw) as { link?: unknown; at?: unknown };
    if (typeof parsed.at !== 'number' || Date.now() - parsed.at > PENDING_COLLAB_TTL_MS) return null;
    if (!parsed.link || typeof parsed.link !== 'object') return null;
    const rec = parsed.link as Record<string, unknown>;
    if (rec.kind === 'space' && typeof rec.spaceId === 'string' && typeof rec.inviteToken === 'string') {
      return isUuid(rec.spaceId) && TOKEN_RE.test(rec.inviteToken)
        ? { kind: 'space', spaceId: rec.spaceId, inviteToken: rec.inviteToken }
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
