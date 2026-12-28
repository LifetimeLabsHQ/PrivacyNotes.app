import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DetailAction, DetailCopyAction, DetailGroup, DetailNotes, DetailRow } from './detailPane';
import { Calendar, CheckSquare, Eye, EyeSlash, Hash, Lock, Question, Tag, TextAa } from './icons';
import { customFieldGlyph } from './customPresetIcons';
import { formatDay } from './intlFormat';
import { isPublicField, type LoginField } from './loginExtras';
import { MASKED_SECRET, PasswordText } from './PasswordText';
import { useSecretOnScreen } from './privacyScreen';
import { isValidExpiryDay } from './vaultExpiry';
import { ITEM_TEXT_ALIGN } from './textDirection';

export { CustomFieldList } from './CustomFieldEditor';

/**
 * The custom field, in its two states: the row a view draws and the box a
 * form edits. A login's custom fields and a contact's own sections
 * both draw these, so a hidden value is masked the same way everywhere.
 */

/** The reveal cell a secret row carries. Arms screen-capture protection while revealed. */
export function RevealAction({ shown, onToggle, keys }: { shown: boolean; onToggle: () => void; keys?: string }) {
  useSecretOnScreen(shown);
  const { t } = useTranslation('shell');
  return (
    <DetailAction label={shown ? t('common:sshKeyForm.hide') : t('vaultItem.reveal')} keys={shown ? undefined : keys} onClick={onToggle}>
      {shown ? <EyeSlash /> : <Eye />}
    </DetailAction>
  );
}

/** Opens the character-by-character large-type modal for a secret. */
export function LargeViewAction({ onClick, keys }: { onClick: () => void; keys?: string }) {
  const { t } = useTranslation('shell');
  return (
    <DetailAction label={t('vaultItem.largeType')} keys={keys} onClick={onClick}>
      <TextAa />
    </DetailAction>
  );
}

/** A custom field in a view. A hidden value is masked until revealed and is
 *  not in the DOM at all while masked. */
type FieldRowProps = {
  copy: (text: string, label: string, opts?: { secret?: boolean }) => void;
  copied: string | null;
  /** Temporary hold-to-peek reveal active on the parent vault view. */
  peek?: boolean;
  /** Shortcut key shown on the Reveal hover tooltip (e.g. `⌥` or `Ctrl`). */
  peekKeys?: string;
  /** Open the large-type character modal for a secret value. */
  onLargeView?: (title: string, value: string) => void;
};

/** A vault item's Notes, then its custom fields under their own heading, the
 *  order other password managers use (#1295). Every vault view draws this
 *  after its own rows, and every vault form keeps the same order. */
export function NotesThenFields({ notes, fields, ...rowProps }: FieldRowProps & { notes: string; fields: LoginField[] }) {
  const { t } = useTranslation('auth');
  return (
    <>
      {notes && <DetailNotes heading={t('common:cardForm.notes')} markdown>{notes}</DetailNotes>}
      {fields.length > 0 && (
        <DetailGroup heading={t('loginForm.customFieldsLabel')}>
          {fields.map((f) => <CustomFieldRow key={f.id} field={f} {...rowProps} />)}
        </DetailGroup>
      )}
    </>
  );
}

export function CustomFieldRow({ field, copy, copied, peek = false, peekKeys, onLargeView }: FieldRowProps & { field: LoginField }) {
  const { t } = useTranslation('shell');
  const [shown, setShown] = useState(false);
  const secret = !isPublicField(field);
  useEffect(() => {
    if (!shown) return;
    const hide = () => { if (document.hidden) setShown(false); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [shown]);
  const visible = !secret || shown || peek;
  const id = `field-${field.id}`;
  const SlotIcon = field.slot && customFieldGlyph(field.slot, field.type);
  const name = field.label || t('vaultItem.customField');
  const tip = copied === id ? t('vaultItem.copied') : t('vaultItem.copyField', { label: name });
  if (field.type === 'yesno') {
    return (
      <DetailRow label={<span dir="auto">{name}</span>} icon={<CheckSquare />}>
        {field.value === 'yes' ? t('trackers:custom.yes') : t('trackers:custom.no')}
      </DetailRow>
    );
  }
  // Security question: full-width question above masked answer so long
  // questions never squeeze into the narrow 128px DetailRow label column.
  if (field.type === 'question') {
    const answerTitle = field.label || t('auth:loginForm.fieldTypeQuestion');
    return (
      <div className="py-2 border-b border-divider last:border-b-0 space-y-1.5">
        <div className="flex items-center gap-1.5 text-small text-pn-muted">
          <span className="shrink-0 flex items-center text-accent" aria-hidden="true"><Question /></span>
          <span>{t('auth:loginForm.fieldTypeQuestion')}</span>
        </div>
        {field.label && (
          <div className="text-body text-pn break-words" dir="auto">{field.label}</div>
        )}
        <div className="flex items-center justify-between gap-3">
          <div className={`min-w-0 flex-1 text-body text-pn break-words ${ITEM_TEXT_ALIGN}`} dir="auto">
            {visible ? (
              <span>{field.value}</span>
            ) : (
              <span dir="ltr" className="font-mono tracking-wider" /* rtl-ok: mask symbols only */>{field.value ? MASKED_SECRET : ''}</span>
            )}
          </div>
          {field.value && (
            <span className="shrink-0 inline-flex items-center rounded-md border border-divider bg-surface-1">
              <RevealAction shown={visible} keys={peekKeys} onToggle={() => setShown(!shown)} />
              {onLargeView && <LargeViewAction onClick={() => onLargeView(answerTitle, field.value)} />}
              <DetailCopyAction value={field.value} id={id} copied={copied} onCopy={copy} label={tip} secret />
            </span>
          )}
        </div>
      </div>
    );
  }
  return (
    <DetailRow
      label={<span dir="auto">{name}</span>}
      icon={SlotIcon ? <SlotIcon /> : secret ? <Lock /> : field.type === 'number' ? <Hash /> : field.type === 'date' ? <Calendar /> : <Tag />}
      actions={
        field.value ? (
          <>
            {secret && <RevealAction shown={visible} keys={peekKeys} onToggle={() => setShown(!shown)} />}
            {secret && onLargeView && <LargeViewAction onClick={() => onLargeView(name, field.value)} />}
            <DetailCopyAction value={field.value} id={id} copied={copied} onCopy={copy} label={tip} secret={secret} />
          </>
        ) : undefined
      }
    >
      {secret && !visible ? (
        <span dir="ltr" className="font-mono tracking-wider" /* rtl-ok: a mask, symbols only */>{field.value ? MASKED_SECRET : ''}</span>
      ) : secret ? (
        <span dir="ltr" className="font-mono tracking-wider whitespace-pre-wrap break-all" /* rtl-ok: a secret is a code, never reordered */>
          <PasswordText value={field.value} />
        </span>
      ) : field.type === 'date' ? (
        <span dir={isValidExpiryDay(field.value) ? 'auto' : 'ltr'} className="tabular-nums">
          {isValidExpiryDay(field.value) ? formatDay(field.value, 'date') : field.value}
        </span>
      ) : (
        <span dir="auto" className="whitespace-pre-wrap break-all">{field.value}</span>
      )}
    </DetailRow>
  );
}
