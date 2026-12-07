import { useEffect, useRef, useState, type ButtonHTMLAttributes, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ContextMenu, useContextMenu } from './ContextMenu';
import { FIELD_BUTTON, FIELD_CLASS, NO_TEXT_ASSIST } from './formFields';
import { HoverLabel } from './HoverLabel';
import { ArrowDown, ArrowUp, Question, Trash, X } from './icons';
import { isPublicField, moveField, reorderField, type LoginField } from './loginExtras';
import { MASKED_SECRET, PasswordField } from './PasswordText';
import { IconButton } from './ui/Button';
import { Checkbox } from './ui/Checkbox';
import { Select, TextField } from './ui/fields';
import { DRAG_SOURCE, DragGrip, DragPreview, DropLine, halfOf, nearestRow, usePointerReorder } from './ui/reorder';
import { VaultFieldAction } from './ui/VaultFieldAction';
import { DateInputField } from './VaultExpiryDateField';
import type { NumericDateOrder } from './localDate';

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
 * One custom field in a form: optional drag grip, name, type, optional
 * up/down reorder buttons and remove on the first line, the value under it.
 * `types` is what this form offers; a stored type outside it shows as hidden,
 * the type it is treated as. `copy` adds a copy button (the vault forms have
 * one on every field; the contact form has none). `onGenerate` adds a Generate
 * action on hidden/security-question fields; `generateLabel` names it (default
 * "Generate value") and `generatePro` marks it Pro; `generateKind="roll"` draws it
 * as a die, and `generateRocket={false}` keeps the Pro mark to its tooltip, as a
 * persona's field dice.
 *
 * Split from CustomFields.tsx so the browser extension popup can reuse this
 * editor without pulling detailPane.tsx or the full UI barrel.
 */
function CustomFieldEditor({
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
  /** No box of its own and an X to remove it: the field sits in a card that
   *  already frames it (a contact section), whose own remove is the trash. */
  plain?: boolean;
  /** Disable OS autocorrect, auto-capitalization, and spellcheck on values. */
  noTextAssist?: boolean;
  types: readonly string[];
  locked: boolean;
  onChange: (patch: Partial<LoginField>) => void;
  onRemove: () => void;
  /** Opens the password/passphrase generator for a hidden or security-question field (#1055). */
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
  /** Show DragGrip (click/Enter opens Move up/down) when 2+ editable fields exist (#1128). */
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
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    if (revealSignal && revealSignal > 0) setRevealed(true);
  }, [revealSignal]);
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
    : t('loginForm.fieldValuePlaceholder');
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
    valueControl = (
      <PasswordField
        value={field.value}
        onChange={(e) => onChange({ value: e.target.value })}
        revealed={false}
        disabled={locked}
        maxLength={valueMax}
        placeholder={valuePlaceholder}
        fieldClass={FIELD_CLASS}
      />
    );
  } else if (field.type === 'date') {
    valueControl = (
      <div className="flex-1 min-w-0">
        <DateInputField
          value={field.value}
          onChange={(value) => onChange({ value })}
          disabled={locked}
          ariaLabel={field.label || t('editor:date')}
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
        value={field.value}
        onChange={(e) => onChange({ value: e.target.value })}
        placeholder={valuePlaceholder}
        aria-label={valuePlaceholder}
        disabled={locked}
        maxLength={valueMax}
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
        value={field.value}
        onChange={(e) => onChange({ value: e.target.value })}
        placeholder={valuePlaceholder}
        aria-label={valuePlaceholder}
        disabled={locked}
        maxLength={valueMax}
        rows={2}
        {...(hidden || noTextAssist ? NO_TEXT_ASSIST : { spellCheck: true })}
        dir="auto"
        className={`${FIELD_CLASS} min-h-[3.25rem] resize-y`}
      />
    );
  }
  const gripLabel = t('editor:formatBar.optionsFor', { item: field.label || t('loginForm.fieldNamePlaceholder') });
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
          {!locked && (plain ? (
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
        <div className="flex gap-1.5">
          {valueControl}
          {hidden && (
            <VaultFieldAction kind="reveal" active={revealed} title={revealed ? t('loginForm.hidePassword') : t('loginForm.showPassword')} onClick={() => setRevealed(!revealed)} />
          )}
          {hidden && !locked && onGenerate && (
            <VaultFieldAction kind={generateKind} title={generateLabel ?? t('loginForm.generateValue')} pro={generatePro} rocket={generateRocket} onClick={onGenerate} />
          )}
          {copy && field.type !== 'yesno' && (
            <VaultFieldAction kind="copy" onClick={() => copy(field.value, `field-${field.id}`, { secret: hidden })} active={copied === `field-${field.id}`} title={t('loginForm.copyField')} />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Editable list of custom fields with drag-to-reorder (and click/keyboard Move
 * up/down menu on the grip) when two or more fields are present (#1128).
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
  plain?: boolean;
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
              plain={plain}
              noTextAssist={noTextAssist}
              nameMax={nameMax}
              valueMax={valueMax}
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
