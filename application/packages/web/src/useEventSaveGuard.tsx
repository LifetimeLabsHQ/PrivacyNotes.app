import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmModal } from './ConfirmModal';
import type { LocalNote } from './db';
import type { LookColor } from './itemStyles';
import type { Alert, Repeat, Schedule } from './schedule';

export type EventDestination = 'close' | 'editor' | { noteLink: string };

type EventFields = {
  title: string;
  body: string;
  folderId: string | null;
  color: LookColor | null;
  day: string;
  end: string | null;
  time?: string;
  timeEnd?: string;
  repeat: Repeat | null;
  alerts: Alert[];
};

export function useEventSaveGuard(
  item: LocalNote | undefined, sched: Schedule | null, day: string, end: string | null,
  color: LookColor | null, save: (destination: EventDestination, confirmed: string) => Promise<void>,
) {
  const { t } = useTranslation('shell');
  const shown: EventFields = {
    title: item?.title.trim() ?? '', body: item?.body ?? '', folderId: item?.folderId ?? null, color, day, end,
    time: sched?.time, timeEnd: sched?.timeEnd, repeat: sched?.repeat ?? null, alerts: sched?.alerts ?? [],
  };
  const [first] = useState(shown);
  const [pending, setPending] = useState<{ revision: string; destination: EventDestination } | null>(null);
  const revision = JSON.stringify(shown);
  const asking = pending?.revision === revision;

  function check(destination: EventDestination, confirmed: string | undefined, draft: EventFields & { allDay: boolean }) {
    if (!item) return true;
    if (confirmed !== undefined) return confirmed === revision;
    if (asking) return false;
    const edited = { ...draft, title: draft.title.trim(), ...(draft.allDay ? { time: undefined, timeEnd: undefined } : {}) };
    const overlap = (Object.keys(first) as (keyof EventFields)[]).some((key) => {
      const mine = JSON.stringify(edited[key]), base = JSON.stringify(first[key]), live = JSON.stringify(shown[key]);
      return mine !== base && live !== base && live !== mine;
    });
    if (overlap) setPending({ revision, destination });
    return !overlap;
  }

  const prompt = asking && pending && (
    <ConfirmModal
      title={t('calendar.changedTitle')}
      confirmLabel={t('clipper.saveAnyway')}
      variant="warning"
      onClose={() => setPending(null)}
      onConfirm={() => void save(pending.destination, pending.revision)}
    >
      <p>{t('calendar.changedBody')}</p>
    </ConfirmModal>
  );
  return { check, prompt };
}
