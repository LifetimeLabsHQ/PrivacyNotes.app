import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { liveQuery } from 'dexie';
import type { TaskPort } from './useStandalone';
import { isStandaloneType } from '../tasks/standaloneType';
import { hasPin } from '../pin';
import { inSection } from '../sectionLock';
import type { View } from '../views';
import type { ReplacedCopy } from '../db';
import { Button } from '../ui';
import { formatRelative } from '../intlFormat';
import { listCopiesOfGoneNotes, REPLACED_COPY_DAYS, restoreCopyAsNote } from '../replacedCopies';

/**
 * The Trash's list of replaced copies whose note is gone (replacedCopies.ts):
 * text a sync replaced on this device, kept 30 days. Restore brings one back
 * as a new note and opens it. Shown only while there is one.
 */
export function TrashReplacedCopies({
  onRestored, taskPort,
  shutViews,
  requestPinGate,
  canRestoreTemplate,
}: {
  taskPort?: TaskPort;
  onRestored: (id: string) => void;
  shutViews?: ReadonlySet<View>;
  requestPinGate?: (run: () => Promise<void>, purpose: 'unlock') => void;
  /** Free-tier gate for restoring a gone template copy (returns false and opens upgrade). */
  canRestoreTemplate?: () => boolean;
}) {
  const { t } = useTranslation('notes');
  const [copies, setCopies] = useState<ReplacedCopy[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    const sub = liveQuery(() => listCopiesOfGoneNotes()).subscribe({ next: setCopies, error: () => setCopies([]) });
    return () => sub.unsubscribe();
  }, []);
  const visible = shutViews?.size
    ? copies.filter((copy) => copy.type && !inSection(copy, shutViews))
    : copies;
  const allowed = visible.filter(c => !isStandaloneType(c.type) || !!taskPort?.open);
  if (allowed.length === 0) return null;

  const restore = async (copy: ReplacedCopy) => {
    if (copy.type === 'template' && canRestoreTemplate && !canRestoreTemplate()) return;
    setBusy(copy.id);
    try {
      onRestored((await restoreCopyAsNote(copy)).id);
    } finally {
      setBusy(null);
    }
  };
  const needsGate = (copy: ReplacedCopy) => copy.pinProtected || (!copy.type && hasPin());
  const blocked = (copy: ReplacedCopy) => needsGate(copy) && (!hasPin() || !requestPinGate);
  const requestRestore = (copy: ReplacedCopy) => {
    if (blocked(copy)) return;
    if (needsGate(copy)) requestPinGate?.(() => restore(copy), 'unlock');
    else void restore(copy);
  };
  return (
    <section className="shrink-0 border-b border-divider px-4 py-2" aria-label={t('trash.replacedTitle')}>
      <p className="text-small font-medium text-pn">{t('trash.replacedTitle')}</p>
      <p className="text-meta text-pn-muted">{t('billing:history.replacedSubtitle', { days: REPLACED_COPY_DAYS })}</p>
      <ul className="mt-1.5 max-h-48 space-y-1 overflow-y-auto">
        {allowed.map((c) => (
          <li key={c.id} className="flex items-center gap-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-compact" dir="auto">{needsGate(c) ? t('security:protectedGate.protectedItem') : c.title.trim() || t('common:state.untitled')}</span>
              <span className="block text-meta text-pn-muted">{formatRelative(c.at)}</span>
            </span>
            <Button action="restore" disabled={busy !== null || blocked(c)} onClick={() => requestRestore(c)}>
              {t('shell:contextMenu.restore')}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
