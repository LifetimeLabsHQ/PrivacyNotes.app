import { isStandaloneType } from '../tasks/standaloneType';
import type { LocalNote } from '../db';
import { isUntouchedKanbanBody } from '../kanbanLayout';
import { isUntouchedSpreadsheetBody } from '../spreadsheet/spreadsheetLayout';
import { isKnownNoteType } from '../noteTypes';
import { hasTemplateDefaultTitle } from '../templates/templateMeta';
import { SCHEDULE_KEYS } from '../schedule';
import i18n, { activeLocale } from '../i18n';
import type { UserSettings } from '../userSettings';
import { dateTimeTitle } from './journalDates';
import { isEmptyScene, parseScene } from '../drawing/scene';
import { isEmptyCanvas, isUntouchedCanvasPreset } from '../canvas/doc';
import { isEmptyDoodle } from '../doodle/doodleBody';
import { hasLoggedTrackers } from '../trackerTypes';
import { hasLoginExtras, vaultExtrasOf } from '../loginExtras';
import { isVaultItemType, storedVaultExpiryDay } from '../vaultExpiry';
import { readLocation } from '../noteLocation';
import { emptyIdentityData } from '../identityBody';
import { EMPTY_WIFI_BODY } from '../wifiBody';
import { serializePersonaBody } from '../personaBody';
import { parseVaultObject } from '../vaultBody';

/**
 * The body a new task list starts with: one empty checkbox, in the form the
 * editor itself saves it. Written at creation with the birth timestamp, so an
 * untouched list still reads as a draft and isNoteEmpty can discard it; on
 * load the editor turns both `&nbsp;` back into empty paragraphs.
 */
export const TASK_LIST_EMPTY_BODY = '- [ ] &nbsp;\n\n&nbsp;';

// Empty body templates for vault item types. Shared between note creation
// and vault-type switching in NotesView.
export const VAULT_EMPTY_BODIES: Record<string, string> = {
  login: JSON.stringify({ url: '', username: '', password: '', notes: '' }),
  card: JSON.stringify({ cardholderName: '', cardNumber: '', expMonth: '', expYear: '', cvv: '', billingZip: '', notes: '' }),
  'ssh-key': JSON.stringify({ label: '', host: '', privateKey: '', publicKey: '', passphrase: '', notes: '' }),
  identity: JSON.stringify(emptyIdentityData()),
  wifi: EMPTY_WIFI_BODY,
  persona: serializePersonaBody({}),
  custom: '{}',
  // A contact stores only what exists, so its empty body is the empty document.
  contact: '{}',
};

/**
 * "Empty" = no title, no body, no tags, no schedule the person gave it.
 * Used to decide whether a draft should be discarded when the user
 * navigates away instead of lingering as clutter in the list and on the
 * server. A note with a single space of body, a single tag or a day given
 * on the calendar is NOT empty - that's real user intent and we respect it.
 *
 * Task and journal notes get system-generated titles on creation
 * ("Tasks for Friday, May 15, 2026" / "Friday, May 15, 2026"), so
 * for those types the title alone doesn't prove user intent. It
 * doesn't disprove it either: someone who renames a journal entry
 * and writes no body meant to keep it, and we used to hard-delete
 * that on the next tap (#122). What tells the two apart is whether
 * the note was ever written to - createNote sets createdAt equal to
 * updatedAt, and every edit (title included) bumps updatedAt - so
 * an untouched draft is the only thing we discard.
 *
 * Vault items (login/card/ssh-key) get template JSON bodies on
 * creation. The Save button blocks empty saves (v0.135.8), but
 * navigating away without saving bypasses that - the template body
 * looks non-empty to a plain trim check. We treat template-matching
 * bodies as empty so discardIfEmpty catches them.
 */
export function isNoteEmpty(
  note: LocalNote | undefined,
  titles?: Pick<UserSettings, 'journalTitleFormat' | 'journalTitleSuffix' | 'journalTitlePattern'>,
): boolean {
  if (!note) return false;
  // An item of a type this build does not know is opaque: nothing here can
  // tell an empty one from a full one, so it is never discarded.
  if (!isKnownNoteType(note.type) || isStandaloneType(note.type)) return false;
  const body = (note.body ?? '').trim();
  const hasTags = (note.tags ?? []).length > 0;
  const title = (note.title ?? '').trim();
  // The date title a new item was born with (Settings > Date titles) is the
  // app's, not the person's, so it does not keep the item either (#1262). It
  // is matched against its birth moment in today's settings: after a change
  // the title no longer matches and the item stays, the safe way round.
  const hasTitle = title !== '' && !(titles && title === dateTimeTitle(
    new Date(note.createdAt), titles.journalTitleFormat, titles.journalTitleSuffix, activeLocale(), titles.journalTitlePattern,
  ));
  // Vault items: template JSON body = empty.
  const vaultTemplate = VAULT_EMPTY_BODIES[note.type];
  // The editor saves an empty line as `&nbsp;`, so a draft typed in and then
  // cleared holds only those: no content (#602).
  const hasBody = vaultTemplate ? body !== '' && body !== vaultTemplate : body.replace(/&nbsp;/g, '').trim() !== '';
  const trackers = note.trackers as Record<string, unknown> | undefined;
  if (readLocation(trackers)) return false;
  if (isVaultItemType(note.type) && (storedVaultExpiryDay(trackers) || hasLoginExtras(vaultExtrasOf(note.type, trackers)))) return false;
  // A schedule is content once it was written after the item was born, or
  // when the item was born with more than its day and alerts (a time, an end
  // or a repeat, as the quick add and a dragged range give it): the calendar
  // shows it and its reminders ring. An item born on a day with only that
  // day and the default alerts (the New button, a day in the calendar) is
  // still a draft until something is written to it.
  const schedule = SCHEDULE_KEYS.filter((key) => trackers?.[key] !== undefined);
  const untouched = note.createdAt === note.updatedAt;
  if (schedule.length > 0 && (!untouched || schedule.some((key) => key !== 'journalDate' && key !== 'alerts'))) return false;
  if (note.type === 'event') return !hasTitle && !hasBody && !hasTags && untouched;
  // A drawing with nothing drawn: its body is a scene, empty or not.
  if (note.type === 'drawing') {
    const scene = parseScene(note.body ?? '');
    return !!scene && isEmptyScene(scene) && !hasTitle && !hasTags;
  }
  if (note.type === 'canvas') {
    const b = note.body ?? '';
    return (isEmptyCanvas(b) || (isUntouchedCanvasPreset(b, (key) => i18n.t(key)) && untouched)) && !hasTitle && !hasTags;
  }
  if (note.type === 'doodle') {
    return isEmptyDoodle(note.body ?? '') && !hasTitle && !hasTags;
  }
  // Task & journal titles are auto-generated - body is the real
  // signal, but only while the draft is still untouched (#122).
  // A new task list starts with one empty checkbox, which is no content.
  if (note.type === 'task' || note.type === 'journal') {
    // A logged tracker value is content: the check-in card writes a mood into
    // an entry in the same write that creates it, so the untouched stamp
    // alone would call that entry an empty draft and discard it.
    // A new Kanban task starts as a board with empty card lines: no content either.
    const content = (hasBody && !(note.type === 'task' && (body === TASK_LIST_EMPTY_BODY || isUntouchedKanbanBody(body))))
      || (note.type === 'journal' && hasLoggedTrackers(trackers));
    return !content && !hasTags && note.createdAt === note.updatedAt;
  }
  if (note.type === 'template') {
    return !hasTitle && !hasBody && !hasTags && !hasTemplateDefaultTitle(trackers);
  }
  if (note.type === 'custom') {
    if (hasTitle || hasTags) return false;
    if (!body) return true;
    const parsed = parseVaultObject(body);
    return parsed !== null && Object.keys(parsed).every((k) => k === 'preset');
  }
  const untouchedSpreadsheet = note.type === 'note' && untouched && isUntouchedSpreadsheetBody(body);
  const spreadsheetDefaultTitle = untouchedSpreadsheet && title === i18n.t('shell:fileTypes.spreadsheet');
  if (hasTitle && !spreadsheetDefaultTitle) return false;
  if (hasBody && !untouchedSpreadsheet) return false;
  if (hasTags) return false;
  return true;
}

/** The related index's input before the first note opens. */
export const NO_NOTES: LocalNote[] = [];

/** "Split note" runs on a plain note that can be edited and has no PIN gate. */
export function canSplitNote(n: LocalNote): boolean {
  return (n.type ?? 'note') === 'note' && n.locked !== 1 && n.pinProtected !== 1 && n.trashed !== 1;
}
