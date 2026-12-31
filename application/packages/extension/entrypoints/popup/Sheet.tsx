/**
 * Shared chrome for popup sheets (generator, Add/Edit Login, Card, SSH key,
 * New note): sticky header with Back arrow, optional Pin toggle, sticky
 * Save/Cancel footer, Require PIN checkbox, and the shared Custom fields
 * editor reusing `@web/CustomFieldEditor`.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { INBOX_CUSTOM_FIELD_LIMITS, type InboxCustomField } from '@notes/shared/extension';
import { ArrowLeft, PictureInPicture, PushPin, Tag } from '@web/icons';
import { bindingKeyText } from '@web/shortcutMatch';
import { IconButton } from '@web/ui/Button';
import { DashedAddButton } from '@web/ui/DashedAddButton';
import { FieldLabel } from '@web/formFields';
import { CustomFieldList } from '@web/CustomFieldEditor';
import { newLoginField, type LoginField } from '@web/loginExtras';
import { SETTINGS_HELP } from '@web/settingsUI';
import { isValidExpiryDay } from '@web/vaultExpiry';
import { VaultExpiryDateField } from '@web/VaultExpiryDateField';
import { copyAndClear } from '../../src/copy';
import { canPopOut, popOutCurrentPopup } from '../../src/popout';

const EXTENSION_FIELD_TYPES = ['text', 'hidden'] as const;

/** Far-right Pop out icon button shared by the main header, disconnected header,
 *  and every SheetHeader; hides automatically inside standalone windows. */
export function PopOutButton() {
  const { t } = useTranslation('extension');
  if (!canPopOut()) return null;
  return (
    <IconButton
      label={t('header.popOut')}
      position="below-end"
      onClick={() => void popOutCurrentPopup()}
    >
      <PictureInPicture aria-hidden="true" />
    </IconButton>
  );
}

export function SheetHeader({ title, icon, onBack, end }: { title: ReactNode; icon?: ReactNode; onBack: () => void; end?: ReactNode }) {
  const { t } = useTranslation('common');
  const popOut = canPopOut();
  return (
    <header className="sticky top-0 z-[60] flex items-center gap-1.5 px-2 py-2 border-b border-divider bg-surface-0">
      {/* Position tooltip to the end so "Back Esc" stays inside the header bar
          and never overlaps the first field label underneath. */}
      <IconButton label={t('actions.back')} keys={bindingKeyText({ key: 'Escape' })} position="end" onClick={onBack}>
        <ArrowLeft aria-hidden="true" />
      </IconButton>
      {icon && <span className="shrink-0 text-accent" aria-hidden="true">{icon}</span>}
      <span className="text-body font-semibold text-pn truncate">{title}</span>
      {(end || popOut) && (
        <span className="ms-auto flex items-center gap-1">
          {end}
          <PopOutButton />
        </span>
      )}
    </header>
  );
}

/** Sticky Save/Cancel footer pinned to the bottom edge of a popup sheet. */
export function SheetFooter({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-[50] -mx-3 mt-3 px-3 py-2.5 border-t border-divider bg-surface-0">
      {children}
    </div>
  );
}

/** Pin toggle placed in the trailing slot of Vault add/edit sheet headers. */
export function PinToggleButton({ pinned, onToggle }: { pinned: boolean; onToggle: () => void }) {
  const { t } = useTranslation('shell');
  const label = pinned ? t('contextMenu.unpin') : t('contextMenu.pin');
  return (
    <IconButton
      label={label}
      position="below-end"
      active={pinned}
      onClick={onToggle}
    >
      <PushPin aria-hidden="true" weight={pinned ? 'fill' : 'regular'} />
    </IconButton>
  );
}

/** Convert inbox custom fields from a copy entry into editable form rows. */
export function fromInboxCustomFields(fields?: readonly InboxCustomField[]): LoginField[] {
  return (fields ?? []).map((f) => newLoginField(f.type, f.label, f.value));
}

function inboxFieldTypeOf(type: string): InboxCustomField['type'] {
  if (type === 'hidden' || type === 'question') return type;
  return 'text';
}

function normalizeInboxFields(list: readonly InboxCustomField[]): InboxCustomField[] {
  const out: InboxCustomField[] = [];
  for (const f of list) {
    const label = f.label.trim();
    if (!label && !f.value.trim()) continue;
    out.push({ label, value: f.value, type: inboxFieldTypeOf(f.type) });
  }
  return out;
}

/** True when two inbox custom field lists match in order, label, value, and type after form normalization. */
export function sameInboxCustomFields(a: readonly InboxCustomField[], b: readonly InboxCustomField[]): boolean {
  const na = normalizeInboxFields(a);
  const nb = normalizeInboxFields(b);
  return na.length === nb.length && na.every((x, i) => {
    const y = nb[i]!;
    return x.label === y.label && x.value === y.value && x.type === y.type;
  });
}

/** Convert form custom fields to inbox format; refuses unnamed values and over-limit lengths instead of silently truncating. */
export function toInboxCustomFields(fields: readonly LoginField[]): { valid: true; items: InboxCustomField[] } | { valid: false; reason: 'missingLabel' | 'tooLong' } {
  if (fields.some((f) => !f.label.trim() && f.value.trim())) return { valid: false, reason: 'missingLabel' };
  const items: InboxCustomField[] = [];
  for (const f of fields) {
    const label = f.label.trim();
    if (!label && !f.value.trim()) continue;
    if (label.length > INBOX_CUSTOM_FIELD_LIMITS.label || f.value.length > INBOX_CUSTOM_FIELD_LIMITS.value) {
      return { valid: false, reason: 'tooLong' };
    }
    items.push({
      label,
      value: f.value,
      type: inboxFieldTypeOf(f.type),
    });
    if (items.length >= INBOX_CUSTOM_FIELD_LIMITS.count) break;
  }
  return { valid: true, items };
}

/** Shared Custom fields section for Add/Edit Login, Card, and SSH key. */
export function VaultCustomFields({ fields, onChange, appendOnly, types = EXTENSION_FIELD_TYPES, onGenerateField, revealSignals }: {
  fields: LoginField[];
  onChange: (fields: LoginField[]) => void;
  /** True only when existing fields were omitted from the copy (oversized or unknown type). */
  appendOnly?: boolean;
  /** Offered field types (Login adds `'question'`). */
  types?: readonly string[];
  /** Opens the generator sheet to fill a hidden or security-question field. */
  onGenerateField?: (field: LoginField) => void;
  /** Per-field reveal counters incremented when a generated value lands in a field. */
  revealSignals?: Record<string, number>;
}) {
  const { t } = useTranslation('extension');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  useEffect(() => {
    if (!copiedId) return;
    const timer = setTimeout(() => setCopiedId(null), 2000);
    return () => clearTimeout(timer);
  }, [copiedId]);

  const copy = (value: string, key: string) => {
    if (!value) return;
    void copyAndClear(value).then((ok) => {
      if (ok) setCopiedId(key);
    });
  };

  return (
    <div>
      <FieldLabel icon={<Tag />}>{t('auth:loginForm.customFieldsLabel')}</FieldLabel>
      <CustomFieldList
        fields={fields}
        types={types}
        locked={false}
        noTextAssist
        nameMax={INBOX_CUSTOM_FIELD_LIMITS.label}
        valueMax={INBOX_CUSTOM_FIELD_LIMITS.value}
        onChange={onChange}
        onGenerate={onGenerateField}
        revealSignals={revealSignals}
        copy={copy}
        copied={copiedId}
      />
      {fields.length < INBOX_CUSTOM_FIELD_LIMITS.count && (
        <DashedAddButton
          fullWidth
          className={fields.length > 0 ? 'mt-2' : undefined}
          onClick={() => onChange([...fields, newLoginField('text')])}
        >
          {t('shell:contacts.addField')}
        </DashedAddButton>
      )}
      {fields.some((f) => f.type === 'text') && (
        <p className={`mt-1 ${SETTINGS_HELP}`}>{t('auth:loginForm.textFieldSearchable')}</p>
      )}
      {appendOnly && (
        <p className={`mt-1 ${SETTINGS_HELP}`}>{t('vault.editCustomFieldsHelp')}</p>
      )}
    </div>
  );
}

/**
 * Optional expiration date field for Add/Edit Login and SSH key in the
 * extension popup: reuses the app's shared `VaultExpiryDateField` calendar
 * popover so the web app and browser extension look and behave identically.
 */
export function VaultExpiryField({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const { i18n } = useTranslation('shell');
  return (
    <VaultExpiryDateField
      day={isValidExpiryDay(value) ? value : null}
      onDayChange={(next) => onChange(next ?? '')}
      locale={i18n.resolvedLanguage || i18n.language || 'en'}
      triggerClassName="!bg-surface-2 shadow-xs"
      popoverClassName="z-[70]"
    />
  );
}
