import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, Funnel, Gift } from './icons';
import { dayKindColor } from './MonthGrid';
import type { DayKind } from './notesViewUtils';
import { CALENDAR_KINDS, calendarKindLabel, setHiddenKinds } from './calendarLegend';
import { typeGlyph } from './NoteRow';
import { HoverLabel } from './HoverLabel';
import { Switch } from './Switch';
import { Button, Popover } from './ui';

/**
 * Compact kind filter menu for the phone week strip, where the desktop
 * CalendarPane legend is hidden. Reads and writes the same device
 * list (`calendarLegend.ts`) so desktop and phone stay in lockstep.
 */
export function CalendarKindsMenu({ hiddenKinds }: { hiddenKinds: ReadonlySet<DayKind> }) {
  const { t } = useTranslation('shell');
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement | null>(null);
  const label = t('calendar.legendLabel');
  const active = hiddenKinds.size > 0;
  const shownCount = CALENDAR_KINDS.length - hiddenKinds.size;
  return (
    <>
      <HoverLabel label={label} position="below">
        <button
          ref={anchor}
          type="button"
          aria-label={label}
          aria-expanded={open}
          data-agenda-kinds=""
          onClick={() => setOpen((v) => !v)}
          className={`inline-flex items-center gap-1 min-h-6 text-small transition ${active ? 'text-accent' : 'text-pn-muted hover:text-pn'}`}
        >
          <Funnel aria-hidden="true" weight={active ? 'fill' : undefined} />
          {active && <span className="text-meta font-semibold tabular-nums">{shownCount}</span>}
        </button>
      </HoverLabel>
      <Popover open={open} anchorRef={anchor} onClose={() => setOpen(false)} title={label} align="end">
        <div className="space-y-0.5">
          {CALENDAR_KINDS.map((kind) => {
            const off = hiddenKinds.has(kind);
            const { Icon } = typeGlyph(kind);
            const Glyph = kind === 'contact' ? Gift : Icon;
            return (
              <Switch
                key={kind}
                label={
                  <span className="flex min-w-0 items-center gap-2">
                    <Glyph aria-hidden="true" className={`shrink-0 ${dayKindColor(kind)}`} />
                    <span className="truncate">{t(calendarKindLabel(kind))}</span>
                  </span>
                }
                checked={!off}
                onChange={(on) => setHiddenKinds(on ? [...hiddenKinds].filter((k) => k !== kind) : [...hiddenKinds, kind])}
                className="gap-2 py-1"
                labelClassName="text-small text-pn min-w-0"
              />
            );
          })}
        </div>
        {active && (
          <div className="mt-2 pt-2 border-t border-divider">
            <Button variant="secondary" icon={<Eye aria-hidden="true" />} onClick={() => setHiddenKinds([])} className="w-full">
              {t('calendar.feedsAllOn')}
            </Button>
          </div>
        )}
      </Popover>
    </>
  );
}
