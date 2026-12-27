import type { LocalNote } from './db';
import { derivePersonaTitle, parsePersonaBody } from './personaBody';
import { mergeVaultDraft, parseVaultObject, storedVaultKeys } from './vaultBody';
import { isRecord } from './isRecord';
import { mergeVaultTrackerDraft } from './noteMerge';

export type VaultDecision = { ask: (revision: string) => void; confirmed?: string };

// Only a committed replacement has an exact time. Keep that time on the
// login and mark its pre-edit version, never copy an old password into the login.
export function loginPasswordEdit(current: LocalNote, body: string): { body: string; snapshot?: LocalNote } {
  if (current.type !== 'login' || current.body === body) return { body };
  const before = storedVaultKeys(current.body);
  const after = parseVaultObject(body);
  if (!after) return { body };
  const previous = typeof before.password === 'string' ? before.password : '';
  const next = typeof after.password === 'string' ? after.password : '';
  if (next === previous) {
    // Restoring a version with the same password must not rewind its date.
    if (after.passwordChangedAt === before.passwordChangedAt) return { body };
    after.passwordChangedAt = before.passwordChangedAt;
    return { body: JSON.stringify(after) };
  }
  const passwordReplacedAt = new Date().toISOString();
  after.passwordChangedAt = passwordReplacedAt;
  const login = current.trackers?.login;
  return {
    body: JSON.stringify(after),
    snapshot: previous ? {
      ...current,
      trackers: { ...current.trackers, login: { ...(isRecord(login) ? login : {}), passwordReplacedAt } },
    } : undefined,
  };
}

export function vaultFormPatch(
  opening: LocalNote, current: LocalNote, body: string, trackers: Record<string, unknown> | undefined,
  decision: VaultDecision | undefined, titleLimit: number,
) {
  let overlap = false;
  const conflict = () => { overlap = true; };
  const merged = mergeVaultDraft(opening.body, body, current.body, conflict);
  const next = trackers && mergeVaultTrackerDraft(opening.trackers, trackers, current.trackers, conflict);
  if (overlap && decision) {
    const revision = JSON.stringify([current.body, current.trackers, current.title]);
    if (decision.confirmed !== revision) {
      decision.ask(revision);
      return null;
    }
  }
  if (next === null) return null;
  const patch = { body: merged, ...(next && { trackers: next }) };
  if (current.type !== 'persona') return patch;
  // A title typed since the form opened belongs to the person, even when the name changed.
  const title = current.title.trim();
  if (title && title !== derivePersonaTitle(parsePersonaBody(current.body))) return patch;
  const name = derivePersonaTitle(parsePersonaBody(merged)).slice(0, titleLimit);
  return name && name !== title ? { ...patch, title: name } : patch;
}
