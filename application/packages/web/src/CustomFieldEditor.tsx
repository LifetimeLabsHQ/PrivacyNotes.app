import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ClipboardEvent, type CSSProperties, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ContextMenu, useContextMenu } from './ContextMenu';
import { FIELD_BUTTON, FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from './formFields';
import { HoverLabel } from './HoverLabel';
import { ArrowDown, ArrowUp, Calendar, Check, Lock, PencilSimple, Question, TextAa, Trash, X } from './icons';
import { isPublicField, moveField, reorderField, type LoginField } from './loginExtras';
import { MASKED_SECRET, PasswordField } from './PasswordText';
import { IconButton } from './ui/Button';
import { Checkbox } from './ui/Checkbox';
import { Select, TextField } from './ui/fields';
import { DRAG_SOURCE, DragGrip, DragPreview, DropLine, halfOf, nearestRow, usePointerReorder } from './ui/reorder';
import { VaultFieldAction } from './ui/VaultFieldAction';
import { DateInputField } from './VaultExpiryDateField';
import type { NumericDateOrder } from './localDate';

/** Whether this browser masks textareas via `-webkit-text-security` (Chromium/WebKit, not Firefox). */
const SUPPORTS_TEXT_SECURITY =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('-webkit-text-security', 'disc');

const MASKED_TEXTAREA_STYLE = { WebkitTextSecurity: 'disc' } as CSSProperties;

/** The type picker's text for each type a form offers. */
const TYPE_LABEL: Record<string, string> = {
  text: 'loginForm.fieldTypeText',
  number: 'trackers:custom.typeLabels.number',
  yesno: 'trackers:custom.typeLabels.yesno',
  date: 'shell:contacts.itemDate',
  hidden: 'loginForm.fieldTypeHidden',
  question: 'loginForm.fieldTypeQuestion',
};

/**
 * One custom field in a form. `types` is what this form offers; a stored type
 * outside it shows as hidden, the type it is treated as. Split from
 * CustomFields.tsx so the browser extension popup can reuse this editor
 * without pulling detailPane.tsx or the full UI barrel.
 */
export function CustomFieldEditor({
  fixedIcon,
  field,
  types,
  locked,
  onChange,
  onRemove,
  onGenerate,
  generateLabel,
  generatePro = false,
  generateKind = 'generate',
  generateRocket = true,
  revealSignal,
  copy,
  copied,
  nameMax,
  valueMax,
  multiline = false,
  compact = false,
  plain = false,
  noTextAssist = false,
  canReorder = false,
  dragging = false,
  dragHandleProps,
  onOpenMoveMenu,
  dateOrder,
  dateLocaleTag,
  formatDate,
  weekStart,
  popoverClassName,
}: {
  field: LoginField;
  fixedIcon?: React.ReactNode;
  /** No box of its own and an X to remove it: the field sits in a card that
   *  already frames it (a contact section), whose own remove is the trash. */
  plain?: boolean;
  compact?: boolean;
  /** Disable OS autocorrect, auto-capitalization, and spellcheck on values. */
  noTextAssist?: boolean;
  types: readonly string[];
  locked: boolean;
  onChange: (patch: Partial<LoginField>) => void;
  onRemove?: () => void;
  /** Opens the password/passphrase generator for a hidden or security-question field. */
  onGenerate?: () => void;
  generateLabel?: string;
  generatePro?: boolean;
  generateKind?: 'generate' | 'roll';
  generateRocket?: boolean;
  /** Incremented by the host when a generated value lands in this field so it auto-reveals. */
  revealSignal?: number;
  copy?: (text: string, label: string, opts?: { secret?: boolean }) => void;
  copied?: string | null;
  nameMax?: number;
  valueMax?: number;
  /** Prefer a multiline control for long/multiline keys and secrets. */
  multiline?: boolean;
  /** Show DragGrip (click/Enter opens Move up/down) when 2+ editable fields exist. */
  canReorder?: boolean;
  dragging?: boolean;
  dragHandleProps?: ButtonHTMLAttributes<HTMLButtonElement>;
  onOpenMoveMenu?: (e: MouseEvent<HTMLButtonElement>) => void;
  dateOrder?: NumericDateOrder;
  dateLocaleTag?: string;
  formatDate?: (day: string) => string;
  weekStart?: number;
  popoverClassName?: string;
}) {
  const { t } = useTranslation(['auth', 'editor', 'settings']);
  const valueId = useId();
  const [editingName, setEditingName] = useState(!field.label.trim());
  const fixed = Boolean(fixedIcon);
  const labeled = fixed || (compact && !editingName);
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    if (revealSignal && revealSignal > 0) setRevealed(true);
  }, [revealSignal]);
  useEffect(() => {
    if (!revealed || (!fixed && !compact)) return;
    const hide = () => { if (document.hidden) setRevealed(false); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [revealed, fixed, compact]);
  const hidden = !isPublicField(field);
  const isQuestion = field.type === 'question';
  const type = types.includes(field.type) ? field.type : 'hidden';
  const changeType = (next: string) => {
    // A yes-or-no field holds `yes` or `no` only, so a switch to or from one
    // starts its value again rather than keeping text it cannot show.
    if (next === 'yesno') onChange({ type: next, value: 'no' });
    else if (field.type === 'yesno') onChange({ type: next, value: '' });
    else onChange({ type: next });
  };
  const valuePlaceholder = isQuestion
    ? t('loginForm.securityAnswerPlaceholder')
    : labeled ? '' : t('loginForm.fieldValuePlaceholder');
  // Preserve already-stored longer imported values on unrelated edits instead of clipping them.
  const effectiveValueMax = valueMax !== undefined ? Math.max(valueMax, field.value.length) : undefined;
  const isMultilineSecret = hidden && (multiline || field.value.includes('\n'));
  const handleSecretPaste = (e: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (locked) return;
    const pasted = e.clipboardData?.getData('text/plain');
    if (!pasted || !/[\r\n]/.test(pasted)) return;
    e.preventDefault();
    const normalized = pasted.replace(/\r\n?/g, '\n');
    const el = e.currentTarget;
    const start = el.selectionStart ?? field.value.length;
    const end = el.selectionEnd ?? field.value.length;
    const next = field.value.slice(0, start) + normalized + field.value.slice(end);
    onChange({ value: effectiveValueMax !== undefined ? next.slice(0, effectiveValueMax) : next });
  };
  const valueLabel = labeled ? field.label : valuePlaceholder;
  const textareaSize = labeled
    ? `field-sizing-content max-h-48 resize-none${isMultilineSecret ? ' min-h-16' : ''}`
    : isMultilineSecret && !revealed ? 'min-h-[4.25rem] resize-y' : 'min-h-[3.25rem] resize-y';
  let valueControl: React.ReactNode;
  if (field.type === 'yesno') {
    valueControl = (
      <Checkbox
        label={t('trackers:custom.yes')}
        checked={field.value === 'yes'}
        onChange={(e) => onChange({ value: e.target.checked ? 'yes' : 'no' })}
        disabled={locked}
        className="flex-1 px-1 py-1.5"
      />
    );
  } else if (hidden && !revealed) {
    if (isMultilineSecret && SUPPORTS_TEXT_SECURITY) {
      valueControl = (
        <textarea
          id={valueId}
          value={field.value}
          onChange={(e) => onChange({ value: e.target.value })}
          placeholder={valuePlaceholder}
          aria-label={field.label || valuePlaceholder}
          disabled={locked}
          maxLength={effectiveValueMax}
          rows={labeled ? 2 : 3}
          {...NO_TEXT_ASSIST}
          dir="ltr" /* rtl-ok: a secret is a code, never reordered */
          style={MASKED_TEXTAREA_STYLE}
          className={`${FIELD_CLASS} font-mono ${textareaSize}`}
        />
      );
    } else if (isMultilineSecret) {
      // Fallback for browsers without `-webkit-text-security` (e.g. Firefox): keep masked and accept multiline paste cleanly.
      valueControl = (
        <textarea
          id={valueId}
          readOnly
          value={field.value ? MASKED_SECRET : ''}
          placeholder={valuePlaceholder}
          aria-label={field.label || valuePlaceholder}
          disabled={locked}
          onPaste={(e) => {
            if (locked) return;
            const pasted = e.clipboardData?.getData('text/plain');
            if (!pasted) return;
            e.preventDefault();
            const normalized = pasted.replace(/\r\n?/g, '\n');
            onChange({ value: effectiveValueMax !== undefined ? normalized.slice(0, effectiveValueMax) : normalized });
          }}
          onClick={() => { if (!locked) setRevealed(true); }}
          rows={2}
          dir="ltr"
          className={`${FIELD_CLASS} min-h-[3.25rem] font-mono tracking-wider resize-none cursor-pointer`}
        />
      );
    } else {
      valueControl = (
        <PasswordField
          id={valueId}
          value={field.value}
          onChange={(e) => onChange({ value: e.target.value })}
          onPaste={handleSecretPaste}
          revealed={false}
          disabled={locked}
          maxLength={effectiveValueMax}
          placeholder={valuePlaceholder}
          fieldClass={FIELD_CLASS}
        />
      );
    }
  } else if (field.type === 'date') {
    valueControl = (
      <div className="flex-1 min-w-0">
        <DateInputField
          id={valueId}
          value={field.value}
          onChange={(value) => onChange({ value })}
          disabled={locked}
          ariaLabel={field.label || t(TYPE_LABEL.date!)}
          dateOrder={dateOrder}
          locale={dateLocaleTag}
          formatDate={formatDate}
          weekStart={weekStart}
          popoverClassName={popoverClassName}
        />
      </div>
    );
  } else if (field.type === 'number') {
    valueControl = (
      <TextField
        id={valueId}
        value={field.value}
        onChange={(e) => onChange({ value: e.target.value })}
        placeholder={valuePlaceholder}
        aria-label={valueLabel}
        disabled={locked}
        maxLength={effectiveValueMax}
        inputMode="decimal"
        autoComplete="off"
        {...NO_TEXT_ASSIST}
        dir="ltr"
        className="w-full"
      />
    );
  } else {
    valueControl = (
      <textarea
        id={valueId}
        value={field.value}
        onChange={(e) => onChange({ value: e.target.value })}
        placeholder={valuePlaceholder}
        aria-label={valueLabel}
        disabled={locked}
        maxLength={effectiveValueMax}
        inputMode={fixed && field.slot === 'port' ? 'numeric' : undefined}
        rows={labeled ? (isMultilineSecret ? 2 : 1) : isMultilineSecret ? 3 : 2}
        {...(hidden || noTextAssist ? NO_TEXT_ASSIST : { spellCheck: true })}
        dir={hidden ? 'ltr' : 'auto'}
        className={`${FIELD_CLASS} ${textareaSize}${hidden ? ' font-mono' : ''}`}
      />
    );
  }
  const revealTitle = fixed || compact
    ? t(revealed ? 'common:sshKeyForm.hide' : 'common:sshKeyForm.show')
    : t(revealed ? 'loginForm.hidePassword' : 'loginForm.showPassword');
  const valueRow = (
    <div className="flex gap-1.5">
      {valueControl}
      {hidden && (
        <VaultFieldAction kind="reveal" active={revealed} title={revealTitle} onClick={() => setRevealed(!revealed)} />
      )}
      {hidden && !locked && onGenerate && (
        <VaultFieldAction kind={generateKind} title={generateLabel ?? t('loginForm.generateValue')} pro={generatePro} rocket={generateRocket} onClick={onGenerate} />
      )}
      {copy && field.type !== 'yesno' && (
        <VaultFieldAction kind="copy" disabled={!field.value} onClick={() => copy(field.value, `field-${field.id}`, { secret: hidden })} active={copied === `field-${field.id}`} title={t('loginForm.copyField')} />
      )}
    </div>
  );

  const gripLabel = t('editor:formatBar.optionsFor', { item: field.label || t('loginForm.fieldNamePlaceholder') });
  if (labeled) {
    return (
      <div className="group/drag min-w-0">
        <div className="flex items-center gap-1">
          <FieldLabel htmlFor={valueId} icon={fixedIcon ?? (hidden ? <Lock /> : type === 'date' ? <Calendar /> : <TextAa />)}>
            <span className="wrap-anywhere">{field.label}</span>
          </FieldLabel>
          {!fixedIcon && !locked && (
            <IconButton label={t('common:actions.edit')} onClick={() => setEditingName(true)}>
              <PencilSimple />
            </IconButton>
          )}
          {canReorder && (
            <DragGrip
              variant="row"
              className="ms-auto"
              active={dragging}
              aria-label={gripLabel}
              tooltip={t('settings:ninjaGuide.actions.keys.move')}
              {...dragHandleProps}
              onClick={onOpenMoveMenu}
            />
          )}
        </div>
        {valueRow}
      </div>
    );
  }

  return (
    <div
      className={
        plain
          ? 'group/drag flex items-stretch gap-1.5 py-2'
          : `group/drag relative flex flex-col gap-1.5 rounded-md border border-divider p-2${canReorder ? ' pt-3.5' : ''}`
      }
    >
      {canReorder && !plain && (
        <DragGrip
          variant="card"
          active={dragging}
          aria-label={gripLabel}
          tooltip={t('settings:ninjaGuide.actions.keys.move')}
          {...dragHandleProps}
          onClick={onOpenMoveMenu}
        />
      )}
      {canReorder && plain && (
        <DragGrip
          variant="row"
          active={dragging}
          aria-label={gripLabel}
          tooltip={t('settings:ninjaGuide.actions.keys.move')}
          {...dragHandleProps}
          onClick={onOpenMoveMenu}
          className="-ms-1 self-center"
        />
      )}
      <div className="flex-1 min-w-0 flex flex-col gap-1.5">
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
          {isQuestion ? (
            <span className="basis-full sm:basis-auto flex-1 min-w-0 inline-flex items-center gap-1.5 text-small font-medium text-pn-muted">
              <Question className="shrink-0 text-accent" aria-hidden="true" />
              <span className="break-words">{t('loginForm.fieldTypeQuestion')}</span>
            </span>
          ) : (
            <TextField
              type="text"
              dir="auto"
              value={field.label}
              autoFocus={compact}
              onChange={(e) => onChange({ label: e.target.value })}
              placeholder={t('loginForm.fieldNamePlaceholder')}
              aria-label={t('loginForm.fieldNamePlaceholder')}
              disabled={locked}
              maxLength={nameMax}
              autoComplete="off"
              {...(noTextAssist ? NO_TEXT_ASSIST : {})}
              className="basis-full sm:basis-auto flex-1 min-w-0"
            />
          )}
          <Select
            value={type}
            onChange={(e) => changeType(e.target.value)}
            disabled={locked}
            aria-label={t('loginForm.fieldTypeLabel')}
            className="flex-1 sm:flex-none sm:!w-auto min-w-0 shrink-0"
          >
            {types.map((ty) => <option key={ty} value={ty}>{t(TYPE_LABEL[ty] ?? 'loginForm.fieldTypeText')}</option>)}
          </Select>
          {compact && !locked && (
            <IconButton label={t('common:actions.done')} disabled={!field.label.trim()} onClick={() => setEditingName(false)}>
              <Check />
            </IconButton>
          )}
          {!locked && onRemove && (plain ? (
            // Muted like the section's own trash beside it, so the card's two
            // removes differ only in their glyph.
            <IconButton label={t('loginForm.removeField')} tone="danger" position="start" onClick={onRemove}>
              <X />
            </IconButton>
          ) : (
            <HoverLabel label={t('loginForm.removeField')} position="start">
              <button type="button" onClick={onRemove} aria-label={t('loginForm.removeField')} className={FIELD_BUTTON}>
                <Trash />
              </button>
            </HoverLabel>
          ))}
        </div>
        {isQuestion && (
          <textarea
            value={field.label}
            onChange={(e) => onChange({ label: e.target.value })}
            placeholder={t('loginForm.securityQuestionPlaceholder')}
            aria-label={t('loginForm.securityQuestionPlaceholder')}
            disabled={locked}
            maxLength={nameMax}
            rows={2}
            dir="auto"
            className={`${FIELD_CLASS} resize-y`}
          />
        )}
        {valueRow}
      </div>
    </div>
  );
}

/**
 * Editable list of custom fields with drag-to-reorder (and click/keyboard Move
 * up/down menu on the grip) when two or more fields are present.
 * Shared by Vault forms, Contacts, and the browser extension popup.
 */
export function CustomFieldList({
  fields,
  types,
  locked,
  onChange,
  onGenerate,
  generateLook,
  revealSignals,
  copy,
  copied,
  nameMax,
  valueMax,
  valueMaxFor,
  multilineFor,
  compact = false,
  plain = false,
  noTextAssist = false,
  className,
  dateOrder,
  dateLocaleTag,
  formatDate,
  weekStart,
  popoverClassName,
}: {
  fields: LoginField[];
  types: readonly string[];
  locked: boolean;
  onChange: (fields: LoginField[]) => void;
  onGenerate?: (field: LoginField) => void;
  /** Each field's Generate action as the form wants it: its name, a Pro mark, a die (`kind: 'roll'`), and whether
   *  the Pro mark is the rocket or only in its tooltip (a persona's security answers). */
  generateLook?: (field: LoginField) => { label?: string; pro?: boolean; kind?: 'generate' | 'roll'; rocket?: boolean };
  revealSignals?: Record<string, number>;
  copy?: (text: string, label: string, opts?: { secret?: boolean }) => void;
  copied?: string | null;
  nameMax?: number;
  valueMax?: number;
  /** Per-field max value length override (e.g. VAULT_MAX.key for multiline keys). */
  valueMaxFor?: (field: LoginField) => number;
  /** Per-field multiline secret hint. */
  multilineFor?: (field: LoginField) => boolean;
  plain?: boolean;
  compact?: boolean;
  noTextAssist?: boolean;
  className?: string;
  dateOrder?: NumericDateOrder;
  dateLocaleTag?: string;
  formatDate?: (day: string) => string;
  weekStart?: number;
  popoverClassName?: string;
}) {
  const { t } = useTranslation(['editor', 'auth']);
  const listRef = useRef<HTMLDivElement>(null);
  const menu = useContextMenu();
  const canReorder = !locked && fields.length > 1;
  type Slot = { overId: string; place: 'before' | 'after' };
  const { drag, pressProps, endedDrag, preview } = usePointerReorder<Slot>({
    enabled: canReorder,
    resolve: (id, x, y) => {
      const el = nearestRow(listRef.current, x, y);
      const overId = el?.dataset.reorderId;
      if (!el || !overId || overId === id) return null;
      const place = halfOf(el, x, y);
      // A landing spot that keeps the current order draws no drop line.
      return reorderField(fields, id, overId, place) === fields ? null : { overId, place };
    },
    targetKey: (s) => `${s.overId}:${s.place}`,
    onDrop: (id, slot) => {
      const next = reorderField(fields, id, slot.overId, slot.place);
      if (next !== fields) onChange(next);
    },
  });

  function openMoveMenu(e: MouseEvent<HTMLButtonElement>, index: number) {
    if (endedDrag()) return;
    const box = e.currentTarget.getBoundingClientRect();
    menu.open(
      { clientX: box.left, clientY: box.bottom + 4, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() },
      [
        { label: t('formatBar.moveUp'), icon: <ArrowUp />, disabled: index === 0, onSelect: () => onChange(moveField(fields, index, index - 1)) },
        { label: t('formatBar.moveDown'), icon: <ArrowDown />, disabled: index === fields.length - 1, onSelect: () => onChange(moveField(fields, index, index + 1)) },
      ],
      e.detail === 0,
    );
  }

  if (fields.length === 0) return null;

  const draggedField = drag ? fields.find((f) => f.id === drag.id) ?? null : null;
  const draggedSecret = draggedField ? !isPublicField(draggedField) : false;
  const draggedTypeKey = draggedField
    ? TYPE_LABEL[types.includes(draggedField.type) ? draggedField.type : 'hidden'] ?? 'loginForm.fieldTypeText'
    : 'loginForm.fieldTypeText';

  return (
    <div
      ref={listRef}
      className={
        className ??
        (plain ? 'mt-1 flex flex-col divide-y divide-divider' : canReorder ? 'space-y-3' : 'space-y-2')
      }
    >
      {fields.map((f, index) => {
        const target = drag?.target?.overId === f.id ? drag.target : null;
        const isDragging = drag?.id === f.id;
        const look = generateLook?.(f);
        return (
          <div
            key={f.id}
            data-reorder-id={f.id}
            className={`relative ${isDragging ? DRAG_SOURCE : ''}`}
          >
            {target && <DropLine edge={target.place === 'before' ? 'top' : 'bottom'} />}
            <CustomFieldEditor
              field={f}
              types={types}
              locked={locked}
              compact={compact}
              plain={plain}
              noTextAssist={noTextAssist}
              nameMax={nameMax}
              valueMax={valueMaxFor ? valueMaxFor(f) : valueMax}
              multiline={multilineFor ? multilineFor(f) : false}
              canReorder={canReorder}
              dragging={isDragging}
              dragHandleProps={canReorder ? pressProps(f.id, { grip: true }) : undefined}
              onOpenMoveMenu={canReorder ? (e) => openMoveMenu(e, index) : undefined}
              onChange={(patch) => onChange(fields.map((x) => (x.id === f.id ? { ...x, ...patch } : x)))}
              onRemove={() => onChange(fields.filter((x) => x.id !== f.id))}
              onGenerate={onGenerate ? () => onGenerate(f) : undefined}
              generateLabel={look?.label}
              generatePro={look?.pro}
              generateKind={look?.kind}
              generateRocket={look?.rocket}
              revealSignal={revealSignals?.[f.id]}
              copy={copy}
              copied={copied}
              dateOrder={dateOrder}
              dateLocaleTag={dateLocaleTag}
              formatDate={formatDate}
              weekStart={weekStart}
              popoverClassName={popoverClassName}
            />
          </div>
        );
      })}
      <DragPreview active={!!draggedField} preview={preview} variant={plain ? 'row' : 'card'}>
        {draggedField && (plain ? (
          <span className="min-w-0 truncate font-medium" dir="auto">
            {draggedField.label || t('auth:loginForm.fieldNamePlaceholder')}
          </span>
        ) : (
          <div className="flex flex-col gap-1 pt-0.5 min-w-0">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="min-w-0 flex-1 truncate text-compact font-semibold text-pn" dir="auto">
                {draggedField.label || t('auth:loginForm.fieldNamePlaceholder')}
              </span>
              <span className="shrink-0 text-meta text-pn-muted">
                {draggedTypeKey.includes(':') ? t(draggedTypeKey) : t(`auth:${draggedTypeKey}`)}
              </span>
            </div>
            {draggedField.value && (
              <div className="truncate text-small text-pn-muted" dir={draggedSecret ? 'ltr' : 'auto'}>
                {draggedSecret ? MASKED_SECRET : draggedField.value}
              </div>
            )}
          </div>
        ))}
      </DragPreview>
      <ContextMenu state={menu.state} onClose={menu.close} />
    </div>
  );
}
