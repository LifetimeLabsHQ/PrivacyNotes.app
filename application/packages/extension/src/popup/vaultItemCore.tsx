import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { CardCopyEntry, CustomCopyEntry, IdentityCopyEntry, LoginCopyEntry, SshKeyCopyEntry } from '@notes/shared/extension';
import { customFieldGlyph, customPresetGlyph } from '@web/customPresetIcons';
import { customPresetBadgeKey, visibleCustomFields } from '@web/customPresets';
import { parseDay } from '@web/localDate';
import { isValidExpiryDay } from '@web/vaultExpiry';
import { KEY_OS } from '@web/shortcutMatch';
import { Calendar, Question, Lock, Tag } from '@web/icons';
import { MASKED_SECRET, PasswordText } from '@web/PasswordText';
import { SectionEyebrow } from '@web/settingsUI';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';

export type VaultCopyEntry = LoginCopyEntry | CardCopyEntry | IdentityCopyEntry | SshKeyCopyEntry | CustomCopyEntry;

export const PEEK_KEY_CAP = KEY_OS === 'mac' ? '⌥' : 'Ctrl';

export function ViewRow({
  icon,
  label,
  actions,
  children,
}: {
  icon: ReactNode;
  label: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-meta font-medium text-pn-muted">
          <span className="inline-flex shrink-0 text-pn-muted" aria-hidden="true">{icon}</span>
          <bdi className="wrap-anywhere">{label}</bdi>
        </div>
        <div className="mt-0.5 text-body text-pn wrap-anywhere">
          {children}
        </div>
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-1 pt-0.5">
          {actions}
        </div>
      )}
    </div>
  );
}

export type CopyFieldValue = (key: string, value: string, done: string, secret?: boolean) => Promise<void>;

export function VaultItemCustomFields({ entry, copiedKey, copyValue, isShownKey, toggleReveal, children }: {
  children?: ReactNode;
  entry: VaultCopyEntry;
  copiedKey: string | null;
  copyValue: CopyFieldValue;
  isShownKey: (key: string) => boolean;
  toggleReveal: (key: string) => void;
}) {
  const { t } = useTranslation('extension');
  type Field = NonNullable<VaultCopyEntry['fields']>[number];
  const renderField = (field: Field, idx: number) => {
    const SlotIcon = 'slot' in field && field.slot && customFieldGlyph(field.slot, field.type);
    const key = `field-${idx}`;
    const isQuestion = field.type === 'question';
    const isDate = field.type === 'date';
    const isHidden = field.type === 'hidden' || isQuestion;
    const isShown = !isHidden || isShownKey(key);
    const formattedDate = isDate && isValidExpiryDay(field.value)
      ? parseDay(field.value).toLocaleDateString(undefined, { dateStyle: 'medium' })
      : field.value;
    if (isQuestion) {
      return (
        <div key={`${field.label}-${idx}`} className="px-3 py-2.5 space-y-1">
          <div className="flex items-center gap-1.5 text-meta font-medium text-pn-muted">
            <span className="inline-flex shrink-0 text-accent" aria-hidden="true"><Question /></span>
            <span>{t('auth:loginForm.fieldTypeQuestion')}</span>
          </div>
          <div className="text-body text-pn break-words" dir="auto">{field.label}</div>
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="min-w-0 flex-1 break-all">
              {isShown ? (
                <span dir="ltr" className="font-mono"><PasswordText value={field.value} /></span>
              ) : (
                <span className="font-mono tracking-wider text-pn-muted">{MASKED_SECRET}</span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <VaultFieldAction
                kind="reveal"
                active={isShown}
                title={isShown ? t('common:sshKeyForm.hide') : t('common:sshKeyForm.show')}
                keys={isShown ? undefined : PEEK_KEY_CAP}
                onClick={() => toggleReveal(key)}
              />
              {field.value && (
                <VaultFieldAction
                  kind="copy"
                  active={copiedKey === key}
                  title={t('common:actions.copy')}
                  onClick={() => void copyValue(key, field.value, t('shell:vaultItem.copied'), true)}
                />
              )}
            </div>
          </div>
        </div>
      );
    }
    return (
      <ViewRow
        key={`${field.label}-${idx}`}
        icon={SlotIcon ? <SlotIcon /> : isHidden ? <Lock /> : isDate ? <Calendar /> : <Tag />}
        label={field.label}
        actions={
          <>
            {isHidden && (
              <VaultFieldAction
                kind="reveal"
                active={isShown}
                title={isShown ? t('common:sshKeyForm.hide') : t('common:sshKeyForm.show')}
                keys={isShown ? undefined : PEEK_KEY_CAP}
                onClick={() => toggleReveal(key)}
              />
            )}
            {field.value && (
              <VaultFieldAction
                kind="copy"
                active={copiedKey === key}
                title={t('common:actions.copy')}
                onClick={() => void copyValue(key, field.value, t('shell:vaultItem.copied'), isHidden)}
              />
            )}
          </>
        }
      >
        {isShown ? (
          isHidden ? (
            <span dir="ltr" className="font-mono whitespace-pre-wrap break-all"><PasswordText value={field.value} /></span>
          ) : isDate ? (
            <span>{formattedDate}</span>
          ) : (
            <bdi className="whitespace-pre-wrap">{field.value}</bdi>
          )
        ) : (
          <span dir="ltr" className="font-mono tracking-wider text-pn-muted">{MASKED_SECRET}</span>
        )}
      </ViewRow>
    );
  };
  if (entry.kind !== 'custom') return <>{entry.fields?.map(renderField)}</>;

  const fields = entry.fields ?? [];
  const { primary, details, extra } = visibleCustomFields(entry.preset, fields);
  const PresetGlyph = customPresetGlyph(entry.preset);
  // Peek and copy shortcuts use the original copy order.
  const row = (field: typeof fields[number]) => renderField(field, fields.indexOf(field));
  return (
    <>
      <div className="flex items-center gap-2 px-3 py-2 text-meta text-pn-muted">
        <span className="inline-flex shrink-0 text-accent" aria-hidden="true"><PresetGlyph size={15} /></span>
        <span className="font-medium text-pn">{t(customPresetBadgeKey(entry.preset))}</span>
      </div>
      {primary.map(row)}
      {children}
      {details.map(row)}
      {extra.length > 0 && (
        <SectionEyebrow className="px-3 py-2">{t('auth:loginForm.customFieldsLabel')}</SectionEyebrow>
      )}
      {extra.map(row)}
    </>
  );
}
