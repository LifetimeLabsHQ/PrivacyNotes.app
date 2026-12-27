import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { liveQuery } from 'dexie';
import { CloudArrowUp } from './icons';
import { Callout, DeleteButton, FeedbackButton } from './ui';
import { formatRelative } from './intlFormat';
import { inSection, protectedSections } from './sectionLock';
import { useShutViews } from './useShutViews';
import { loadLocalSettings } from './userSettings';
import { deriveDisplayTitle } from './notesViewUtils';
import { deleteUnopenedNote, listUnopenedNotes, resendUnopenedNote, type UnopenedNote } from './unopenedNotes';

/** The rows drawn; the rest are counted in one line. */
const SHOWN = 50;
const EMPTY = { total: 0, rows: [] as UnopenedNote[] };

// A PIN-protected copy shows only its stored title to keep the body private.
// After a resend, deletion goes through the note's gate.
export function UnopenedNotesList({ onSyncNow }: { onSyncNow?: () => void | Promise<void> }) {
  const { t } = useTranslation('settings');
  const settings = loadLocalSettings();
  const protectedViews = protectedSections(settings.protectedViews);
  const shut = useShutViews(protectedViews, settings.pinTimeoutMinutes);
  const [result, setResult] = useState({ shut, list: EMPTY });
  useEffect(() => {
    const sub = liveQuery(() => listUnopenedNotes(SHOWN, shut)).subscribe({
      next: (list) => setResult({ shut, list }),
      error: () => setResult({ shut, list: EMPTY }),
    });
    return () => sub.unsubscribe();
  }, [shut]);
  // Never paint the previous list or its count as a section closes.
  const list = result.shut === shut ? result.list : EMPTY;
  const { rows } = list;
  if (rows.length === 0) return null;

  const answer = (done: Promise<boolean>) => {
    void done.then((ok) => {
      if (ok) void onSyncNow?.();
    });
  };
  const more = list.total - list.rows.length;
  return (
    <Callout tone="warning" title={t('syncPanel.unopenedTitle')}>
      <p className="text-pn-soft">{t('syncPanel.unopenedHelp')}</p>
      <ul className="mt-2 space-y-1.5">
        {rows.map((row) => {
          const gated = !!row.local && (row.local.pinProtected === 1 || inSection(row.local, protectedViews));
          return (
            <li key={row.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0 flex-[1_1_10rem]">
                <span className="block truncate text-body" dir="auto">
                  {row.local ? deriveDisplayTitle(row.local, gated) : t('syncPanel.unopenedNoCopy')}
                </span>
                <span className="block text-meta text-pn-muted">{t('syncPanel.unopenedSeen', { ago: formatRelative(row.seenAt) })}</span>
              </span>
              {row.local && (
                <FeedbackButton icon={<CloudArrowUp aria-hidden="true" />} onClick={() => answer(resendUnopenedNote(row.id))}>
                  {t('syncPanel.unopenedResend')}
                </FeedbackButton>
              )}
              {row.local?.pinProtected !== 1 && row.local?.locked !== 1 && <DeleteButton label={t('common:actions.delete')} onConfirm={() => answer(deleteUnopenedNote(row.id))} />}
            </li>
          );
        })}
        {more > 0 && <li className="text-pn-muted">{t('notesChrome:signOutConfirm.moreNotes', { count: more })}</li>}
      </ul>
    </Callout>
  );
}
