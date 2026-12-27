/**
 * A persona form's field row: a text field with its label, its die and its copy, each in a tool slot that is
 * always there (an empty one holds an unseen glyph), so every input in a column ends on one edge; a choice from a
 * list (Country, Language, Gender) sits in the same row as the app's menu under the field.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ACTIONS } from './ui/actions';
import { useTranslation } from 'react-i18next';
import { FIELD_BUTTON, FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST, VAULT_MAX } from './formFields';
import { VaultFieldAction } from './ui/VaultFieldAction';
import { MenuSelect, type MenuSelectOption } from './ui';
import { DateInputField } from './VaultExpiryDateField';
import { effectiveDateOrder, formatDay } from './intlFormat';
import { formatOrderedIsoDay } from './localDate';
import { intlLocale } from './languages';
import { useWeekStart } from './MonthGrid';

/** A date in the app's own field, set as Identity's date of birth is: the order and week start of Settings >
 *  Calendar, which the browser's date input ignores. */
function DateValue({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled: boolean }) {
  const weekStart = useWeekStart();
  return (
    <div className="flex-1 min-w-0">
      <DateInputField
        value={value}
        onChange={onChange}
        disabled={disabled}
        ariaLabel={label}
        dateOrder={effectiveDateOrder()}
        locale={intlLocale()}
        formatDate={(d) => formatDay(d, 'date')}
        weekStart={weekStart}
      />
    </div>
  );
}

/** One text field with its label, a die when `onRoll` is given, and a copy
 *  button when `copyId` is given. In two columns both slots are always there (an empty one
 *  holds a spacer), so every input in a column ends at the same edge; in one column (a phone, a narrow pane, the
 *  form's own @container) the empty slots go, as the other vault forms keep none. A date brings its own calendar
 *  button, which takes the copy slot. */
export const ToolSpacer = () => <span aria-hidden="true" data-tool-spacer="" className={`${FIELD_BUTTON} invisible @max-lg:hidden`}><RollGlyph aria-hidden="true" /></span>;
/** The glyph a field's die draws: an empty slot holds it unseen, so it is exactly a tool's width. */
const RollGlyph = ACTIONS.roll.icon;
export function TextField({ label, icon, value, onChange, onBlur, disabled, copyId, onCopy, copied, mono = false, type = 'text', onRoll, rollLabel }: {
  label: string;
  icon?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  disabled: boolean;
  copyId?: string;
  onCopy?: (value: string, key: string) => void;
  copied?: string | null;
  mono?: boolean;
  type?: 'text' | 'date';
  onRoll?: () => void;
  rollLabel?: string;
}) {
  const { t } = useTranslation('shell');
  return (
    <div>
      <FieldLabel icon={icon}>{label}</FieldLabel>
      <div className="flex gap-1.5">
        {type === 'date' ? <DateValue label={label} value={value} onChange={onChange} disabled={disabled} /> : (
          <input
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onBlur}
            disabled={disabled}
            maxLength={VAULT_MAX.value}
            autoComplete="off"
            {...NO_TEXT_ASSIST}
            className={`${FIELD_CLASS}${mono ? ' font-mono' : ''}`}
          />
        )}
        {onRoll && !disabled ? (
          <VaultFieldAction kind="roll" title={rollLabel ?? t('common:personaForm.rollField', { label })} onClick={onRoll} />
        ) : <ToolSpacer />}
        {copyId && onCopy ? (
          <VaultFieldAction
            kind="copy"
            active={copied === copyId}
            title={t('vaultItem.copyField', { label })}
            // A date copies as the field shows it, in Settings > Calendar's order, not as stored.
            onClick={() => onCopy(type === 'date' ? formatOrderedIsoDay(value, effectiveDateOrder()) : value, copyId)}
          />
        ) : <ToolSpacer />}
      </div>
    </div>
  );
}

/** A choice from a list in a TextField's row: the app's menu under the field (MenuSelect, never Android's full-screen
 *  list), the die in its slot and the copy slot empty. With `writeOwn`, the menu's last row turns the field into a
 *  text input in place, focused; leaving it keeps what was typed, which the closed field then shows. */
export function ChoiceField({ label, icon, value, options, onChange, disabled, onRoll, rollLabel, writeOwn = false, copyId, onCopy, copied }: {
  label: string;
  icon?: ReactNode;
  value: string;
  options: MenuSelectOption[];
  onChange: (v: string) => void;
  disabled: boolean;
  onRoll?: () => void;
  rollLabel?: string;
  writeOwn?: boolean;
  /** Copy in the second slot, as a text field's, while there is a value: the chosen one as the field shows it. */
  copyId?: string;
  onCopy?: (value: string, key: string) => void;
  copied?: string | null;
}) {
  const { t } = useTranslation('shell');
  const [writing, setWriting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const row = useRef<HTMLDivElement>(null);
  // Enter or Escape gives the focus back to the field it came from; a click elsewhere leaves it there.
  const backToField = useRef(false);
  useEffect(() => {
    // The value selected, so typing replaces it and an arrow key keeps it.
    if (writing) { input.current?.focus(); input.current?.select(); return; }
    if (!backToField.current) return;
    backToField.current = false;
    row.current?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.focus();
  }, [writing]);
  return (
    <div>
      <FieldLabel icon={icon}>{label}</FieldLabel>
      <div ref={row} className="flex gap-1.5">
        {writing && !disabled ? (
          <input
            ref={input}
            type="text"
            aria-label={label}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onBlur={() => setWriting(false)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== 'Escape') return;
              // Ctrl or Cmd with Enter is the vault Save key: it goes on to the form, with what was typed.
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) return;
              // Escape ends the typing, not the edit of the whole persona.
              e.preventDefault();
              e.stopPropagation();
              backToField.current = true;
              setWriting(false);
            }}
            autoComplete="off"
            maxLength={VAULT_MAX.value}
            {...NO_TEXT_ASSIST}
            className={FIELD_CLASS}
          />
        ) : (
          <MenuSelect
            value={value}
            options={options}
            onChange={onChange}
            ariaLabel={label}
            disabled={disabled}
            className="min-w-0"
            writeOwnLabel={writeOwn ? t('common:personaForm.writeOwn') : undefined}
            onWriteOwn={writeOwn ? () => setWriting(true) : undefined}
          />
        )}
        {onRoll && !disabled ? (
          <VaultFieldAction kind="roll" title={rollLabel ?? t('common:personaForm.rollField', { label })} onClick={onRoll} />
        ) : <ToolSpacer />}
        {copyId && onCopy && value.trim() ? (
          <VaultFieldAction
            kind="copy"
            active={copied === copyId}
            title={t('vaultItem.copyField', { label })}
            onClick={() => onCopy(options.find((o) => o.value === value)?.label ?? value, copyId)}
          />
        ) : <ToolSpacer />}
      </div>
    </div>
  );
}
