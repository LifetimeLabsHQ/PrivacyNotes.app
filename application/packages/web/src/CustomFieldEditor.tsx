import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FIELD_BUTTON, FIELD_CLASS, NO_TEXT_ASSIST } from './formFields';
import { HoverLabel } from './HoverLabel';
import { Question, Trash, X } from './icons';
import { isPublicField, type LoginField } from './loginExtras';
import { PasswordField } from './PasswordText';
import { IconButton } from './ui/Button';
import { Checkbox } from './ui/Checkbox';
import { Select, TextField } from './ui/fields';
import { VaultFieldAction } from './ui/VaultFieldAction';

/** The type picker's text for each type a form offers. */
const TYPE_LABEL: Record<string, string> = {
  text: 'loginForm.fieldTypeText',
  number: 'trackers:custom.typeLabels.number',
  yesno: 'trackers:custom.typeLabels.yesno',
  hidden: 'loginForm.fieldTypeHidden',
  question: 'loginForm.fieldTypeQuestion',
};

/**
 * One custom field in a form: name, type and remove on the first line, the
 * value under it. `types` is what this form offers; a stored type outside it
 * shows as hidden, the type it is treated as. `copy` adds a copy button
 * (the vault forms have one on every field; the contact form has none).
 * `onGenerate` adds a Generate action on hidden/security-question fields.
 *
 * Split from CustomFields.tsx so the browser extension popup can reuse this
 * editor without pulling detailPane.tsx or the full UI barrel.
 */
export function CustomFieldEditor({ field, types, locked, onChange, onRemove, onGenerate, revealSignal, copy, copied, nameMax, valueMax, plain = false, noTextAssist = false }: {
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
  /** Incremented by the host when a generated value lands in this field so it auto-reveals. */
  revealSignal?: number;
  copy?: (text: string, label: string, opts?: { secret?: boolean }) => void;
  copied?: string | null;
  nameMax?: number;
  valueMax?: number;
}) {
  const { t } = useTranslation('auth');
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
        rows={1}
        {...(hidden || noTextAssist ? NO_TEXT_ASSIST : { spellCheck: true })}
        dir="auto"
        className={`${FIELD_CLASS} resize-y`}
      />
    );
  }
  return (
    <div className={`flex flex-col gap-1.5 ${plain ? 'py-2' : 'rounded-md border border-divider p-2'}`}>
      <div className="flex items-center gap-1.5">
        {isQuestion ? (
          <span className="flex-1 min-w-0 inline-flex items-center gap-1.5 text-small font-medium text-pn-muted">
            <Question className="shrink-0 text-accent" aria-hidden="true" />
            <span className="truncate">{t('loginForm.fieldTypeQuestion')}</span>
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
            className="flex-1"
          />
        )}
        <Select
          value={type}
          onChange={(e) => changeType(e.target.value)}
          disabled={locked}
          aria-label={t('loginForm.fieldTypeLabel')}
          className="!w-auto shrink-0"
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
          <VaultFieldAction kind="generate" title={t('loginForm.generateValue')} onClick={onGenerate} />
        )}
        {copy && field.type !== 'yesno' && (
          <VaultFieldAction kind="copy" onClick={() => copy(field.value, `field-${field.id}`, { secret: hidden })} active={copied === `field-${field.id}`} title={t('loginForm.copyField')} />
        )}
      </div>
    </div>
  );
}
