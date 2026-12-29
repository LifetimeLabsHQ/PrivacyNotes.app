/**
 * Create, edit, or delete a saved date counter ("time until" / "time since").
 * Opened from Home countdown widgets, the Home target chooser, or the
 * Calendar Day Counter strip (GitHub #815).
 */
import { Suspense, useContext, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge, Button, Checkbox, DeleteButton, Modal, ModalFooter, Popover, ProgressBar, RowTitle, SETTINGS_HELP, SETTINGS_SELECT, SettingsSegmented, TextField,
} from '../ui';
import { CalendarDots, Eye, Hourglass, SlidersHorizontal, TextT } from '../icons';
import { lazyPart } from '../chunkLoad';
import {
  DATE_COUNTER_NAME_MAX, type DateCounterDraft, type DateCounterMode, type DateCounterUnit, type SavedDateCounter,
} from './model';
import { resolveDateCounter } from './resolve';
import { dateCounterBadge, formatDateCounterMeta, formatDateCounterValue } from './format';
import { PALETTE, TEXT_COLORS } from '../editorColors';
import { isImeComposing } from '../imeComposing';
import { formatDay, toLocalIso } from '../intlFormat';
import { isLookColor, setItemLook } from '../itemStyles';
import { LooksContext, PathGlyph } from '../looks/LookGlyph';
import { useLookPaths } from '../looks/lookIconsLoader';
import { MonthGrid } from '../MonthGrid';
import { shiftDay } from '../schedule';
import { TRACKER_COLORS } from '../trackerTypes';
import { MarkTile } from '../trackers/CustomTrackerGlyph';
import { loadLocalSettings } from '../userSettings';

const LookPicker = lazyPart(() => import('../looks/LookPicker').then((m) => m.LookPicker));
const NO_DAYS = new Set<string>();

export function DateCounterIcon({ icon, color, size = 16 }: { icon?: string; color?: string; size?: number }) {
  const { customIcons } = useContext(LooksContext);
  const paths = useLookPaths(icon, customIcons);
  const style = color ? { color } : undefined;
  const cls = color ? 'shrink-0' : 'shrink-0 text-accent';
  if (!paths) return <Hourglass size={size} className={cls} style={style} aria-hidden="true" />;
  return <PathGlyph paths={paths} size={size} className={cls} style={style} />;
}

export function DateCounterModal({
  initial,
  prefill,
  usedColors = [],
  canAdd,
  onSave,
  onDelete,
  onClose,
}: {
  /** Existing counter when editing; omit when creating. */
  initial?: SavedDateCounter;
  /** Optional prefill when opening from Calendar Day Counter. */
  prefill?: Partial<DateCounterDraft>;
  usedColors?: readonly string[];
  /** False when creating would exceed DATE_COUNTER_MAX. */
  canAdd: boolean;
  onSave: (draft: DateCounterDraft, id?: string) => void;
  onDelete?: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(['shell', 'stats', 'trackers', 'notes', 'common']);
  const today = toLocalIso(new Date());
  const defaultUntil = shiftDay(today, 30);
  const defaultSince = shiftDay(today, -30);

  const [name, setName] = useState(initial?.name ?? prefill?.name ?? '');
  const [mode, setMode] = useState<DateCounterMode>(initial?.mode ?? prefill?.mode ?? 'until');
  const [date, setDate] = useState(initial?.date ?? prefill?.date ?? (mode === 'since' ? defaultSince : defaultUntil));
  const [dateTouched, setDateTouched] = useState(Boolean(initial?.date || prefill?.date));
  const [startDate, setStartDate] = useState(initial?.startDate ?? prefill?.startDate ?? today);
  const [showProgress, setShowProgress] = useState(initial?.showProgress ?? prefill?.showProgress ?? false);
  const [repeatYearly, setRepeatYearly] = useState(initial?.repeatYearly ?? prefill?.repeatYearly ?? false);
  const [allowReset, setAllowReset] = useState(initial?.allowReset ?? prefill?.allowReset ?? false);
  const [unit, setUnit] = useState<DateCounterUnit>(initial?.unit ?? prefill?.unit ?? 'ymd');
  const [color, setColor] = useState<string>(
    () => initial?.color ?? prefill?.color ?? TRACKER_COLORS.slice(1).find((c) => !usedColors.includes(c)) ?? TRACKER_COLORS[1]!,
  );
  const [icon, setIcon] = useState<string | undefined>(initial?.icon ?? prefill?.icon);
  const [pickingLook, setPickingLook] = useState(false);
  const [pickingDay, setPickingDay] = useState<'date' | 'start' | null>(null);
  const [nameMissing, setNameMissing] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);
  const dateBtnRef = useRef<HTMLButtonElement>(null);
  const startBtnRef = useRef<HTMLButtonElement>(null);
  const nameErrorId = useId();

  const draft: DateCounterDraft = {
    name: name.trim() || t('shell:dateCounter.namePlaceholder'),
    mode,
    date,
    ...(mode === 'until' && showProgress ? { showProgress: true, ...(repeatYearly ? {} : { startDate }) } : {}),
    ...(mode === 'until' && repeatYearly ? { repeatYearly: true } : {}),
    ...(mode === 'since' && allowReset ? { allowReset: true } : {}),
    ...(unit !== 'ymd' ? { unit } : {}),
    color,
    ...(icon ? { icon } : {}),
  };

  const resolved = resolveDateCounter(draft, today);
  const badge = dateCounterBadge(draft, resolved, t);
  const primaryText = formatDateCounterValue(resolved.span, draft.unit, t);
  const meta = formatDateCounterMeta(draft, resolved, t);

  const handleSubmit = () => {
    const clean = name.trim();
    if (!clean) {
      setNameMissing(true);
      nameRef.current?.focus();
      return;
    }
    if (!initial && !canAdd) return;
    onSave({ ...draft, name: clean }, initial?.id);
  };

  const datePickerField = (which: 'date' | 'start', value: string, ref: React.RefObject<HTMLButtonElement | null>, label: string) => (
    <div className="flex flex-col gap-1.5 min-w-0">
      <RowTitle icon={CalendarDots}>{label}</RowTitle>
      <button
        ref={ref}
        type="button"
        onClick={() => setPickingDay(pickingDay === which ? null : which)}
        className={`${SETTINGS_SELECT} inline-flex items-center gap-1.5 w-full text-start`}
      >
        <CalendarDots className="shrink-0 text-accent" aria-hidden="true" />
        <span className="truncate">{formatDay(value, 'date')}</span>
      </button>
      <Popover open={pickingDay === which} anchorRef={ref} onClose={() => setPickingDay(null)}>
        <div className="w-[272px] max-w-[calc(100vw-24px)] px-3 pt-3 pb-2">
          <MonthGrid
            wide
            marked={NO_DAYS}
            selected={value}
            initialMonth={value}
            onPick={(picked) => {
              if (which === 'date') {
                setDate(picked);
                setDateTouched(true);
              } else setStartDate(picked);
              setPickingDay(null);
            }}
          />
        </div>
      </Popover>
    </div>
  );

  return (
    <Modal
      title={t(initial ? 'shell:dateCounter.editTitle' : 'shell:dateCounter.newTitle')}
      onClose={onClose}
      header="bar"
      className="max-w-md max-h-[min(88dvh,100%)] flex flex-col"
    >
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-4">
        {/* Live preview */}
        <div className="flex flex-col gap-1.5">
          <RowTitle icon={Eye}>{t('trackers:config.preview')}</RowTitle>
          <div className="rounded-xl border border-divider bg-surface-2 p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <MarkTile color={color}>
                  <DateCounterIcon icon={icon} color={color} size={18} />
                </MarkTile>
                <span className={`truncate text-compact font-semibold ${name.trim() ? 'text-pn' : 'text-pn-muted font-normal'}`}>
                  {draft.name}
                </span>
              </div>
              <Badge tone={badge.tone}>{badge.label}</Badge>
            </div>
            <p className="text-heading font-semibold tabular-nums text-pn">{primaryText}</p>
            {resolved.progress !== null && (
              <ProgressBar
                value={resolved.progress / 100}
                label={t('shell:dateCounter.progressLabel', { pct: resolved.progress })}
              />
            )}
            <div className="flex items-center justify-between gap-2 text-meta text-pn-muted tabular-nums">
              <span className="truncate">{meta.dateText}</span>
              <span className="shrink-0">
                {resolved.progress !== null ? `${resolved.progress}%` : (meta.daysText ?? '')}
              </span>
            </div>
          </div>
        </div>

        {/* Name */}
        <div className="flex flex-col gap-1.5">
          <RowTitle icon={TextT}>{t('shell:filesList.sortName')}</RowTitle>
          <div className="relative">
            <TextField
              ref={nameRef}
              size="sm"
              type="text"
              placeholder={t('shell:dateCounter.namePlaceholder')}
              aria-label={t('shell:dateCounter.namePlaceholder')}
              aria-invalid={nameMissing || undefined}
              aria-describedby={nameMissing ? nameErrorId : undefined}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (e.target.value.trim()) setNameMissing(false);
              }}
              className={`w-full h-9 !pe-14${nameMissing ? ' !border-danger' : ''}`}
              maxLength={DATE_COUNTER_NAME_MAX}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isImeComposing(e)) handleSubmit();
              }}
            />
            <span className={`pointer-events-none absolute inset-y-0 end-3 flex items-center text-meta tabular-nums ${name.length >= DATE_COUNTER_NAME_MAX ? 'text-danger' : 'text-pn-muted'}`}>
              {name.length}/{DATE_COUNTER_NAME_MAX}
            </span>
          </div>
          {nameMissing && <p id={nameErrorId} role="alert" className="text-small text-danger">{t('trackers:config.nameMissing')}</p>}
        </div>

        {/* Mode */}
        <div className="flex flex-col gap-1.5">
          <RowTitle icon={Hourglass}>{t('shell:dateCounter.modeLabel')}</RowTitle>
          <SettingsSegmented
            label={t('shell:dateCounter.modeLabel')}
            value={mode}
            onChange={(v) => {
              const nextMode = v as DateCounterMode;
              setMode(nextMode);
              if (!dateTouched) setDate(nextMode === 'since' ? defaultSince : defaultUntil);
            }}
            options={[
              { value: 'until', label: t('shell:dateCounter.modeUntil') },
              { value: 'since', label: t('shell:dateCounter.modeSince') },
            ]}
          />
        </div>

        {/* Anchor date */}
        {datePickerField(
          'date',
          date,
          dateBtnRef,
          t(mode === 'until' ? 'shell:dateCounter.targetDate' : 'shell:taskReminder.startDate'),
        )}

        {/* Format */}
        <div className="flex flex-col gap-1.5">
          <RowTitle icon={SlidersHorizontal}>{t('shell:dateCounter.formatLabel')}</RowTitle>
          <SettingsSegmented
            label={t('shell:dateCounter.formatLabel')}
            value={unit}
            onChange={(v) => setUnit(v as DateCounterUnit)}
            options={[
              { value: 'ymd', label: t('shell:dateCounter.formatYmd') },
              { value: 'days', label: t('shell:dateCounter.formatDays') },
              { value: 'weeks', label: t('shell:dateCounter.formatWeeks') },
            ]}
          />
        </div>

        {/* Mode options */}
        {mode === 'until' ? (
          <div className="flex flex-col gap-2.5">
            <Checkbox
              checked={repeatYearly}
              onChange={(e) => setRepeatYearly(e.target.checked)}
              label={<span className="text-compact">{t('shell:dateCounter.repeatYearly')}</span>}
            />
            <Checkbox
              checked={showProgress}
              onChange={(e) => setShowProgress(e.target.checked)}
              label={<span className="text-compact">{t('shell:dateCounter.showProgress')}</span>}
            />
            {showProgress && !repeatYearly && (
              datePickerField('start', startDate, startBtnRef, t('shell:dateCounter.progressStart'))
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <Checkbox
              checked={allowReset}
              onChange={(e) => setAllowReset(e.target.checked)}
              label={<span className="text-compact">{t('shell:dateCounter.allowReset')}</span>}
            />
            <p className={SETTINGS_HELP}>{t('shell:dateCounter.allowResetHelp')}</p>
          </div>
        )}

        {/* Icon & Color */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <Button
            icon={<DateCounterIcon icon={icon} color={color} size={15} />}
            onClick={() => setPickingLook(true)}
          >
            {t('shell:looks.menu')}
          </Button>
          {initial && onDelete && (
            <DeleteButton
              label={t('notes:graph.deleteView', { name: initial.name })}
              onConfirm={() => onDelete(initial.id)}
            />
          )}
          {pickingLook && (
            <Suspense fallback={null}>
              <LookPicker
                target={{ kind: 'tracker', lookKey: 'dateCounter:draft', name: draft.name }}
                styles={setItemLook(loadLocalSettings().itemStyles, 'dateCounter:draft', {
                  icon: icon ?? null,
                  color: TEXT_COLORS.find((c) => c.value === color)?.name.toLowerCase() ?? null,
                })}
                onPick={(patch) => {
                  if (patch.icon !== undefined) setIcon(patch.icon ?? undefined);
                  if (isLookColor(patch.color)) setColor(PALETTE[patch.color]);
                }}
                onClose={() => setPickingLook(false)}
              />
            </Suspense>
          )}
        </div>
        {!initial && !canAdd && (
          <p role="alert" className="text-small text-danger">{t('shell:dateCounter.limitReached')}</p>
        )}
      </div>

      <ModalFooter bar>
        <Button action="cancel" onClick={onClose} />
        <Button
          action={initial ? 'save' : 'create'}
          variant="primary"
          disabled={!initial && !canAdd}
          onClick={handleSubmit}
        />
      </ModalFooter>
    </Modal>
  );
}
