import i18n from '../../i18n';
import type { ImportedNote } from '../types';
import { activeLocale } from '../../languages';

/** Derive type-aware counts from notes at render time. */
export function computeTypeCounts(notes: ImportedNote[]): { label: string; count: number }[] {
  let fileCount = 0, templateCount = 0;
  let noteCount = 0, taskCount = 0, listCount = 0, eventCount = 0, linkCount = 0, journalCount = 0, loginCount = 0, cardCount = 0, identityCount = 0, personaCount = 0, sshKeyCount = 0, wifiCount = 0, customCount = 0, contactCount = 0, drawingCount = 0, canvasCount = 0, doodleCount = 0;
  for (const n of notes) {
    switch (n.type) {
      case 'file': fileCount++; break;
      case 'template': templateCount++; break;
      case 'task': case 'taskItem': taskCount++; break;
      case 'taskGroup': listCount++; break;
      case 'event': eventCount++; break;
      case 'link': linkCount++; break;
      case 'journal': journalCount++; break;
      case 'login': loginCount++; break;
      case 'card': cardCount++; break;
      case 'identity': identityCount++; break;
      case 'ssh-key': sshKeyCount++; break;
      case 'wifi': wifiCount++; break;
      case 'persona': personaCount++; break;
      case 'custom': customCount++; break;
      case 'contact': contactCount++; break;
      case 'drawing': drawingCount++; break;
      case 'canvas': canvasCount++; break;
      case 'doodle': doodleCount++; break;
      default: noteCount++; break;
    }
  }
  const lower = (s: string) => (activeLocale() === 'de' ? s : s.toLowerCase()), parts: { label: string; count: number }[] = [], push = (count: number, label: () => string) => { if (count > 0) parts.push({ label: label(), count }); };
  push(noteCount, () => i18n.t('importExport:counts.note', { count: noteCount }));
  push(fileCount, () => i18n.t('importExport:counts.standaloneFile', { count: fileCount }));
  push(templateCount, () => lower(templateCount === 1 ? i18n.t('notes:templates.label') : i18n.t('notes:templates.title')));
  push(taskCount, () => lower(i18n.t('notes:footerStats.tasks', { count: taskCount })));
  push(listCount, () => lower(i18n.t('notes:footerStats.lists', { count: listCount })));
  push(eventCount, () => lower(eventCount === 1 ? i18n.t('notes:newMenu.event') : i18n.t('shell:calendar.kinds.event')));
  push(linkCount, () => lower(i18n.t('notes:footerStats.bookmarks', { count: linkCount })));
  push(contactCount, () => i18n.t('importExport:counts.contact', { count: contactCount }));
  push(drawingCount, () => i18n.t('importExport:counts.drawing', { count: drawingCount }));
  push(canvasCount, () => i18n.t('importExport:counts.canvas', { count: canvasCount }));
  push(doodleCount, () => i18n.t('importExport:counts.doodle', { count: doodleCount }));
  push(journalCount, () => i18n.t('importExport:counts.journal', { count: journalCount }));
  push(loginCount, () => i18n.t('importExport:counts.login', { count: loginCount }));
  push(cardCount, () => i18n.t('importExport:counts.card', { count: cardCount }));
  push(identityCount, () => i18n.t('importExport:counts.identity', { count: identityCount }));
  push(sshKeyCount, () => i18n.t('importExport:counts.sshKey', { count: sshKeyCount }));
  push(wifiCount, () => i18n.t('importExport:counts.wifi', { count: wifiCount }));
  push(personaCount, () => i18n.t('importExport:counts.persona', { count: personaCount }));
  push(customCount, () => i18n.t('importExport:counts.custom', { count: customCount }));
  return parts;
}

/** Format type counts for the confirm button label. Several types read as
 *  one total: the stat tiles above the button already show each type, and a
 *  list of seven types made a button of two lines. */
export function formatTypeCountsShort(notes: ImportedNote[]): string {
  const parts = computeTypeCounts(notes);
  if (parts.length === 0) return i18n.t('importExport:counts.zeroItems');
  if (parts.length === 1) return `${parts[0]!.count} ${parts[0]!.label}`;
  return i18n.t('common:quickSwitcher.tagItems', { count: parts.reduce((sum, p) => sum + p.count, 0) });
}
