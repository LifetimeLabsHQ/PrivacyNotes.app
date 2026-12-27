import { useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { CaretDown } from '../icons';
import { formatDay } from '../intlFormat';
import { MonthGrid } from '../MonthGrid';
import { entryDayOf } from '../notesViewUtils';
import { Button, GridCard, Popover } from '../ui';
import { useDashboardEnv } from './env';
import { Empty, MAX_ROWS, Rows } from './widgets';

/** Browsing one card must not change another card, the Home layout or a journal date. */
export function OnThisDayWidget({ today, ...card }: ComponentProps<typeof GridCard> & { today: string }) {
  const { t } = useTranslation('shell');
  const { pool } = useDashboardEnv();
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) panel.current?.querySelector<HTMLButtonElement>('[data-day][tabindex="0"]')?.focus({ preventScroll: true });
  }, [open]);
  const selected = picked ?? today;
  const md = selected.slice(5);
  const year = today.slice(0, 4);
  const notes = useMemo(() => {
    return pool
      .filter((n) => n.type === 'journal')
      .map((n) => ({ n, day: entryDayOf(n) }))
      .filter(({ day }) => day.slice(5) === md && day.slice(0, 4) < year)
      .sort((a, b) => b.day.localeCompare(a.day))
      .slice(0, MAX_ROWS)
      .map(({ n }) => n);
  }, [pool, md, year]);
  const close = () => {
    setOpen(false);
    anchor.current?.focus();
  };
  const pick = (day: string) => {
    setPicked(day.slice(5) === today.slice(5) ? null : day);
    close();
  };
  const label = t('taskReminder.pickDateTime');
  const picker = (
    <>
      <Button ref={anchor} icon={<CaretDown aria-hidden="true" />} iconEnd aria-haspopup="dialog" aria-expanded={open}
        aria-label={`${label}, ${formatDay(selected, 'dayMonth')}`} onClick={() => setOpen(!open)}>
        {formatDay(selected, 'dayMonth')}
      </Button>
      <Popover open={open} anchorRef={anchor} panelRef={panel} onClose={close} align="end" title={label}>
        <MonthGrid marked={NO_DAYS} selected={selected} onPick={pick} onToday={() => pick(today)} />
      </Popover>
    </>
  );
  return (
    <GridCard {...card} compactHeader headerEnd={picker} link={picked ? { label: t('backfillPopover.today'), onClick: () => pick(today) } : undefined}>
      {notes.length ? <Rows notes={notes} showEntryYear /> : <Empty>{t('dashboard.empty.onThisDay')}</Empty>}
    </GridCard>
  );
}

const NO_DAYS = new Set<string>();
