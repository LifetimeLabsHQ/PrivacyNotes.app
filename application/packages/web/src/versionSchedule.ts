/**
 * A history version is the note as it stood BEFORE an edit, so it keeps the text
 * the edit removes. Taken on a session's first edit (edits < SESSION_IDLE_MS apart),
 * CHECKPOINT_MS after the last, and on an edit removing most of the text (once per LOSS_GAP_MS).
 */

export const SESSION_IDLE_MS = 5 * 60_000;
export const CHECKPOINT_MS = 10 * 60_000;
export const LOSS_GAP_MS = 30_000;

export type VersionSession = { lastEditAt: number; lastVersionAt: number };

export function planVersion(
  session: VersionSession | undefined,
  now: number,
  bigLoss: boolean,
): { take: boolean; session: VersionSession } {
  const since = session ? now - session.lastVersionAt : Infinity;
  const take =
    !session ||
    now - session.lastEditAt >= SESSION_IDLE_MS ||
    since >= CHECKPOINT_MS ||
    (bigLoss && since >= LOSS_GAP_MS);
  return { take, session: { lastEditAt: now, lastVersionAt: take ? now : (session as VersionSession).lastVersionAt } };
}

/** An edit that leaves less than half of a text of some length. */
export function isBigLoss(before: string, after: string): boolean {
  return before.length >= 200 && after.length < before.length / 2;
}
