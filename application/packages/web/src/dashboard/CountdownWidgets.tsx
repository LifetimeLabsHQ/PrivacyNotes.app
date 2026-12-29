/**
 * Home countdown widgets (Pro, GitHub #815):
 * - `CountdownWidget`: single hero card for one saved date counter.
 * - `CountdownsWidget`: grouped list card showing all saved date counters.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, DeleteButton, EmptyState, IconButton, ProgressBar } from '../ui';
import { ArrowCounterClockwise, PencilSimple, Plus } from '../icons';
import { canSaveDateCounter, dateCounterById, liveDateCounters, type DateCounters, type SavedDateCounter } from '../dateCounters/model';
import { resolveDateCounter, sortedDateCounters } from '../dateCounters/resolve';
import { dateCounterBadge, formatDateCounterMeta, formatDateCounterValue } from '../dateCounters/format';
import { DateCounterIcon, DateCounterModal } from '../dateCounters/DateCounterModal';
import { useToday } from '../ListGroupHeader';
import { MarkTile } from '../trackers/CustomTrackerGlyph';
import { useDashboardEnv } from './env';

/** Single hero tile for one saved date counter (`countdown` widget, repeatable). */
export function CountdownWidget({ counterId }: { counterId: string }) {
  const { t } = useTranslation(['shell', 'stats', 'trackers']);
  const env = useDashboardEnv();
  const today = useToday();
  const counter = useMemo(() => dateCounterById(env.dateCounters, counterId), [env.dateCounters, counterId]);
  if (!counter) return null;

  const resolved = resolveDateCounter(counter, today);
  const badge = dateCounterBadge(counter, resolved, t);
  const primary = formatDateCounterValue(resolved.span, counter.unit, t);
  const meta = formatDateCounterMeta(counter, resolved, t);

  return (
    <div className="flex h-full min-h-0 flex-col justify-center-safe gap-1.5">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <p className="min-w-0 truncate text-title font-semibold tabular-nums text-pn leading-tight">{primary}</p>
        <div className="flex shrink-0 items-center gap-1">
          <Badge tone={badge.tone}>{badge.label}</Badge>
          {counter.mode === 'since' && counter.allowReset && !env.locked && (
            <DeleteButton
              kind="remove"
              icon={ArrowCounterClockwise}
              label={t('shell:dateCounter.resetToday', { name: counter.name })}
              confirmLabel={t('shell:dateCounter.resetConfirm')}
              onConfirm={() => env.resetDateCounter(counter.id, today)}
            />
          )}
        </div>
      </div>

      {resolved.progress !== null && (
        <ProgressBar
          value={resolved.progress / 100}
          label={t('shell:dateCounter.progressLabel', { pct: resolved.progress })}
        />
      )}

      <div className="flex items-center justify-between gap-2 text-meta text-pn-muted tabular-nums min-w-0">
        <span className="truncate">{meta.dateText}</span>
        <span className="shrink-0">
          {resolved.progress !== null
            ? `${resolved.progress}%`
            : (meta.daysText ?? '')}
        </span>
      </div>
    </div>
  );
}

/** Grouped list card showing every saved date counter (`countdowns` widget). */
export function CountdownsWidget({ onAdd, onEdit }: {
  onAdd: () => void;
  onEdit: (counter: SavedDateCounter) => void;
}) {
  const { t } = useTranslation(['shell', 'stats', 'trackers']);
  const env = useDashboardEnv();
  const today = useToday();
  const counters = useMemo(() => sortedDateCounters(env.dateCounters, today), [env.dateCounters, today]);

  if (!counters.length) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
        <EmptyState compact flush>{t('shell:dashboard.empty.countdowns')}</EmptyState>
        {!env.locked && <Button action="create" onClick={onAdd} />}
      </div>
    );
  }

  return (
    <ul className="min-w-0 divide-y divide-divider">
      {counters.map((counter) => {
        const resolved = resolveDateCounter(counter, today);
        const badge = dateCounterBadge(counter, resolved, t);
        const primary = formatDateCounterValue(resolved.span, counter.unit, t);
        const meta = formatDateCounterMeta(counter, resolved, t);
        return (
          <li key={counter.id} className="flex items-center gap-2.5 py-2 first:pt-0 last:pb-0 min-w-0">
            <MarkTile color={counter.color}>
              <DateCounterIcon icon={counter.icon} color={counter.color} size={17} />
            </MarkTile>
            <div className="min-w-0 flex-1 flex flex-col gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate text-compact font-semibold text-pn" dir="auto">{counter.name}</span>
                <Badge tone={badge.tone}>{badge.label}</Badge>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0">
                <span className="text-compact font-semibold tabular-nums text-pn">{primary}</span>
                <span className="text-meta text-pn-muted tabular-nums">
                  {resolved.progress !== null
                    ? `${meta.dateText} · ${resolved.progress}%`
                    : meta.daysText
                      ? `${meta.dateText} · ${meta.daysText}`
                      : meta.dateText}
                </span>
              </div>
              {resolved.progress !== null && (
                <ProgressBar
                  value={resolved.progress / 100}
                  label={t('shell:dateCounter.progressLabel', { pct: resolved.progress })}
                />
              )}
            </div>
            {!env.locked && (
              <div className="flex shrink-0 items-center gap-0.5">
                {counter.mode === 'since' && counter.allowReset && (
                  <DeleteButton
                    kind="remove"
                    icon={ArrowCounterClockwise}
                    label={t('shell:dateCounter.resetToday', { name: counter.name })}
                    confirmLabel={t('shell:dateCounter.resetConfirm')}
                    onConfirm={() => env.resetDateCounter(counter.id, today)}
                  />
                )}
                <IconButton
                  label={t('trackers:config.editHabit', { name: counter.name })}
                  position="above-end"
                  onClick={() => onEdit(counter)}
                >
                  <PencilSimple aria-hidden="true" />
                </IconButton>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function countdownTarget(counters: DateCounters, id: string): { state: 'ok' | 'gone'; title?: string } {
  const c = dateCounterById(counters, id);
  return c ? { state: 'ok', title: c.name } : { state: 'gone' };
}

export function CountdownHeaderAction({ kind, targetId, onAdd, onEdit }: {
  kind: 'countdown' | 'countdowns';
  targetId?: string;
  onAdd: () => void;
  onEdit: (counter: SavedDateCounter) => void;
}) {
  const { t } = useTranslation(['shell', 'trackers']);
  const env = useDashboardEnv();
  if (kind === 'countdowns') {
    return (
      <IconButton label={t('shell:dateCounter.newTitle')} position="below-end" onClick={onAdd}>
        <Plus aria-hidden="true" />
      </IconButton>
    );
  }
  const c = targetId ? dateCounterById(env.dateCounters, targetId) : null;
  if (!c) return null;
  return (
    <IconButton label={t('trackers:config.editHabit', { name: c.name })} position="below-end" onClick={() => onEdit(c)}>
      <PencilSimple aria-hidden="true" />
    </IconButton>
  );
}

export function CountdownModalHost({ modal, onAdded, onClose }: {
  modal: { counter?: SavedDateCounter; addWidgetAfter?: boolean };
  onAdded: (id: string) => void;
  onClose: () => void;
}) {
  const env = useDashboardEnv();
  return (
    <DateCounterModal
      initial={modal.counter}
      usedColors={liveDateCounters(env.dateCounters).map((c) => c.color).filter((c): c is string => !!c)}
      canAdd={canSaveDateCounter(env.dateCounters, modal.counter?.id)}
      onSave={(draft, id) => {
        const savedId = env.saveDateCounter(draft, id);
        onClose();
        if (modal.addWidgetAfter && savedId) onAdded(savedId);
      }}
      onDelete={(id) => {
        env.deleteDateCounter(id);
        onClose();
      }}
      onClose={onClose}
    />
  );
}
