import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { CardCopyEntry, IdentityCopyEntry, LoginCopyEntry, SshKeyCopyEntry } from '@notes/shared/extension';
import { KEY_OS } from '@web/shortcutMatch';
import { Question, Lock, Tag } from '@web/icons';
import { MASKED_SECRET, PasswordText } from '@web/PasswordText';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';

export type VaultCopyEntry = LoginCopyEntry | CardCopyEntry | IdentityCopyEntry | SshKeyCopyEntry;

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
          <span className="truncate">{label}</span>
        </div>
        <div className="mt-0.5 text-body text-pn break-words" dir="auto">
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

export function VaultItemCustomFields({ entry, copiedKey, copyValue, isShownKey, toggleReveal }: {
  entry: VaultCopyEntry;
  copiedKey: string | null;
  copyValue: CopyFieldValue;
  isShownKey: (key: string) => boolean;
  toggleReveal: (key: string) => void;
}) {
  const { t } = useTranslation('extension');
  return (
    <>
      {entry.fields && entry.fields.map((field, idx) => {
        const key = `field-${idx}`;
        const isQuestion = field.type === 'question';
        const isHidden = field.type === 'hidden' || isQuestion;
        const isShown = !isHidden || isShownKey(key);
        if (isQuestion) {
          return (
            <div key={`${field.label}-${idx}`} className="px-3 py-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-meta font-medium text-pn-muted">
                <span className="inline-flex shrink-0 text-accent" aria-hidden="true"><Question /></span>
                <span>{t('auth:loginForm.fieldTypeQuestion')}</span>
              </div>
              <div className="text-body text-pn break-words" dir="auto">{field.label}</div>
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="min-w-0 flex-1 break-all" dir="ltr">
                  {isShown ? (
                    <span className="font-mono"><PasswordText value={field.value} /></span>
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
            icon={isHidden ? <Lock /> : <Tag />}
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
                <span dir="ltr" className="font-mono break-all"><PasswordText value={field.value} /></span>
              ) : (
                <span className="whitespace-pre-wrap break-words">{field.value}</span>
              )
            ) : (
              <span dir="ltr" className="font-mono tracking-wider text-pn-muted">{MASKED_SECRET}</span>
            )}
          </ViewRow>
        );
      })}
    </>
  );
}
