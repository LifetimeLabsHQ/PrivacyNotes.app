import { VaultFormActions } from './ui/VaultFormActions';
import { DashedAddButton, PinProtectToggle } from './ui';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { hasPin } from './pin';
import { Buildings, Calendar, Envelope, IdentificationCard, Lock, MapPin, NotePencil, Paperclip, Phone, Tag, User } from './icons';
import { useCopyToClipboard, type CopyFn } from './clipboard';
import type { LocalNote } from './db';
import { DETAIL_COLUMN, DetailCopyAction, DetailHero, DetailNotes, DetailRow, DetailTile } from './detailPane';
import { CustomFieldRow, LargeViewAction, RevealAction } from './CustomFields';
import { MASKED_SECRET } from './PasswordText';
import { effectiveDateOrder, formatDay, toLocalIso, useDateFormatKey } from './intlFormat';
import { intlLocale } from './languages';
import { useWeekStart } from './MonthGrid';
import { VaultExpiryBadge } from './VaultExpiryBadge';
import { FieldLabel } from './formFields';
import { NotesField } from './NotesField';
import { PasswordGeneratorModal } from './PasswordGenerator';
import { CustomFieldList } from './CustomFieldEditor';
import { identityExtrasOf, newLoginField, type LoginField } from './loginExtras';
import type { UpgradeTrigger } from './UpgradeModal';
import { VaultAddBar, type VaultAddChip } from './VaultAddBar';
import { vaultFiles } from './vaultBody';
import { VaultExpiryFields } from './VaultExpiryFields';
import { vaultExpiryDay, vaultExpiryStatus, type VaultDayAlert } from './vaultExpiry';
import { IdentityFields } from './IdentityFields';
import {
  deriveIdentityTitle,
  identityAddressLines,
  identityAddressText,
  identityFullName,
  parseIdentityBody,
  serializeIdentityBody,
  type IdentityData,
} from './identityBody';

const IDENTITY_FIELD_TYPES = ['text', 'date', 'hidden'] as const;
const NO_IDENTITY_FIELDS: LoginField[] = [];

interface IdentityFormProps {
  noteId: string;
  title: string;
  body: string;
  locked: boolean;
  pinProtected: boolean;
  onTitleChange: (id: string, title: string) => void;
  onBodyChange: (id: string, body: string) => void;
  onPinProtectedChange: (id: string, value: boolean) => void;
  onSave: () => void;
  onCancel: () => void;
  isNew: boolean;
  saveError?: string;
  /** Custom fields, buffered with the body draft in trackers.identity. */
  fields?: LoginField[];
  onFieldsChange?: (fields: LoginField[]) => void;
  /** Optional expiration date (e.g. passport or ID card) and reminder. */
  expiryDay?: string | null;
  expiryAlerts?: VaultDayAlert[];
  defaultVaultAlert?: VaultDayAlert | null;
  isPro?: boolean | null;
  onOpenUpgrade?: (trigger: UpgradeTrigger) => void;
  onExpiryDayChange?: (day: string | null) => void;
  onExpiryAlertsChange?: (alerts: VaultDayAlert[] | undefined) => void;
  /** Optional Files section so attachments can be managed while editing too. */
  files?: ReactNode;
}

export function IdentityForm({
  noteId,
  title,
  body,
  locked,
  pinProtected,
  onTitleChange,
  onBodyChange,
  onPinProtectedChange,
  onSave,
  onCancel,
  isNew,
  saveError,
  fields = NO_IDENTITY_FIELDS,
  onFieldsChange,
  expiryDay = null,
  expiryAlerts,
  defaultVaultAlert = null,
  isPro = null,
  onOpenUpgrade,
  onExpiryDayChange,
  onExpiryAlertsChange,
  files,
}: IdentityFormProps) {
  const { t } = useTranslation('common');
  useDateFormatKey();
  const weekStart = useWeekStart();
  const data = parseIdentityBody(body);
  const { copy, copied } = useCopyToClipboard();
  const pinConfigured = hasPin();
  const [generatorTarget, setGeneratorTarget] = useState<
    | { kind: 'username' }
    | { kind: 'field'; id: string }
    | null
  >(null);
  const [fieldRevealSignals, setFieldRevealSignals] = useState<Record<string, number>>({});

  const updateBody = useCallback(
    (patch: Partial<IdentityData>) => {
      const next = { ...data, ...patch };
      onBodyChange(noteId, serializeIdentityBody(next, body));
    },
    [noteId, data, body, onBodyChange],
  );

  const lastAutoTitleRef = useRef<string>(deriveIdentityTitle(data));
  useEffect(() => {
    lastAutoTitleRef.current = deriveIdentityTitle(parseIdentityBody(body));
    // Reset only when switching to another identity note.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  const syncAutoTitle = useCallback(
    (nextData: IdentityData) => {
      const derived = deriveIdentityTitle(nextData);
      if (!derived) return;
      const cur = title.trim();
      if (!cur || cur === lastAutoTitleRef.current) {
        if (derived !== title) onTitleChange(noteId, derived);
        lastAutoTitleRef.current = derived;
      }
    },
    [noteId, title, onTitleChange],
  );

  const handleNameBlur = useCallback(() => {
    syncAutoTitle(data);
  }, [syncAutoTitle, data]);

  const hasFiles = vaultFiles(body).length > 0;
  const [showFields, setShowFields] = useState(fields.length > 0);
  const [showExpiry, setShowExpiry] = useState(Boolean(expiryDay));
  const [showNotes, setShowNotes] = useState(Boolean(data.notes));
  const [showFiles, setShowFiles] = useState(hasFiles);

  useEffect(() => {
    setShowFields(fields.length > 0);
    setShowExpiry(Boolean(expiryDay));
    setShowNotes(Boolean(parseIdentityBody(body).notes));
    setShowFiles(vaultFiles(body).length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  useEffect(() => { if (fields.length > 0) setShowFields(true); }, [fields.length]);
  useEffect(() => { if (expiryDay) setShowExpiry(true); }, [expiryDay]);

  const addChips: VaultAddChip[] = [];
  if (onFieldsChange && !showFields && fields.length === 0) {
    addChips.push({
      key: 'field',
      label: t('shell:contacts.addField'),
      icon: <Tag />,
      onAdd: () => {
        setShowFields(true);
        onFieldsChange([...fields, newLoginField('text')]);
      },
    });
  }
  if (onExpiryDayChange && onExpiryAlertsChange && onOpenUpgrade && !showExpiry && !expiryDay) {
    addChips.push({
      key: 'expiry',
      label: t('shell:vaultItem.fieldExpires'),
      icon: <Calendar />,
      onAdd: () => setShowExpiry(true),
    });
  }
  if (!showNotes && !data.notes) {
    addChips.push({
      key: 'notes',
      label: t('cardForm.notes'),
      icon: <NotePencil />,
      onAdd: () => setShowNotes(true),
    });
  }
  if (files && !showFiles && !hasFiles) {
    addChips.push({
      key: 'files',
      label: t('editor:toolbar.attachFile'),
      icon: <Paperclip />,
      onAdd: () => setShowFiles(true),
    });
  }

  return (
    /* Width comes from VAULT_COLUMN on the VaultItem wrapper. */
    <div className="flex-1 overflow-y-auto p-6">
      <div className="space-y-4">
        <IdentityFields
          data={data}
          onChange={updateBody}
          disabled={locked}
          collapsible
          onNameBlur={handleNameBlur}
          onCopy={(value, key, secret) => copy(value, key, secret ? { secret: true } : undefined)}
          copied={copied}
          onGenerateUsername={!locked ? () => setGeneratorTarget({ kind: 'username' }) : undefined}
          dateOrder={effectiveDateOrder()}
          dateLocaleTag={intlLocale()}
          formatDate={(d) => formatDay(d, 'date')}
          weekStart={weekStart}
        />

        {/* Custom fields (shown when open or populated) */}
        {onFieldsChange && (showFields || fields.length > 0) && (
          <div>
            <FieldLabel icon={<Tag />}>{t('auth:loginForm.customFieldsLabel')}</FieldLabel>
            <CustomFieldList
              fields={fields}
              types={IDENTITY_FIELD_TYPES}
              locked={locked}
              noTextAssist
              onChange={onFieldsChange}
              onGenerate={(f) => setGeneratorTarget({ kind: 'field', id: f.id })}
              revealSignals={fieldRevealSignals}
              copy={copy}
              copied={copied}
              dateOrder={effectiveDateOrder()}
              dateLocaleTag={intlLocale()}
              formatDate={(d) => formatDay(d, 'date')}
              weekStart={weekStart}
            />
            {!locked && (
              <DashedAddButton
                fullWidth
                className="mt-2"
                onClick={() => onFieldsChange([...fields, newLoginField('text')])}
              >
                {t('shell:contacts.addField')}
              </DashedAddButton>
            )}
            {fields.some((f) => f.type === 'text' || f.type === 'date') && (
              <p className="mt-1 text-meta text-pn-muted">{t('auth:loginForm.textFieldSearchable')}</p>
            )}
          </div>
        )}

        {generatorTarget && (
          <PasswordGeneratorModal
            isPro={isPro}
            initialMode={generatorTarget.kind === 'username' ? 'username' : 'password'}
            tabs={generatorTarget.kind === 'username' ? 'name' : 'all'}
            onOpenUpgrade={() => onOpenUpgrade?.('passphrase')}
            onGenerate={(value) => {
              if (generatorTarget.kind === 'username') {
                updateBody({ username: value });
                syncAutoTitle({ ...data, username: value });
              } else if (onFieldsChange) {
                onFieldsChange(fields.map((x) => (x.id === generatorTarget.id ? { ...x, value } : x)));
                setFieldRevealSignals((prev) => ({ ...prev, [generatorTarget.id]: (prev[generatorTarget.id] ?? 0) + 1 }));
              }
              setGeneratorTarget(null);
            }}
            onClose={() => setGeneratorTarget(null)}
          />
        )}

        {/* Optional expiration date and reminder */}
        {onExpiryDayChange && onExpiryAlertsChange && onOpenUpgrade && (showExpiry || Boolean(expiryDay)) && (
          <VaultExpiryFields
            day={expiryDay}
            alerts={expiryAlerts}
            defaultAlert={defaultVaultAlert}
            locked={locked}
            isPro={isPro}
            onOpenUpgrade={onOpenUpgrade}
            onDayChange={onExpiryDayChange}
            onAlertsChange={onExpiryAlertsChange}
          />
        )}

        {/* Notes (shown when open or populated) */}
        {(showNotes || Boolean(data.notes)) && (
          <NotesField
            label={t('cardForm.notes')}
            value={data.notes}
            onChange={(notes) => updateBody({ notes })}
            placeholder={t('cardForm.notesPlaceholder')}
            disabled={locked}
            rows={3}
          />
        )}

        {files && (showFiles || hasFiles) && files}

        {/* Progressive disclosure + Add chips for remaining empty optional sections */}
        <VaultAddBar chips={addChips} disabled={locked} />

        {/* PIN-protect toggle */}
        <PinProtectToggle
          checked={pinProtected}
          pinConfigured={pinConfigured}
          onChange={(next) => onPinProtectedChange(noteId, next)}
        />

        <VaultFormActions locked={locked} isNew={isNew} saveError={saveError} onSave={onSave} onCancel={onCancel} />
      </div>
    </div>
  );
}

/** Read-only view mode for an Identity Vault item (lazy-loaded with IdentityForm to keep icons off the boot path). */
export function IdentityViewBody({
  note,
  onEdit,
  locked,
  copy,
  copied,
  badge,
  expiryAlertNote,
  files,
  peek,
  peekKeys,
  showKeyHints,
  onLargeView,
}: {
  note: LocalNote;
  onEdit: () => void;
  locked: boolean;
  copy: CopyFn;
  copied: string | null;
  badge: ReactNode;
  expiryAlertNote: ReactNode;
  files: ReactNode;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation('shell');
  const data = parseIdentityBody(note.body);
  const [showSsn, setShowSsn] = useState(false);
  const [showPassport, setShowPassport] = useState(false);
  const ssnVisible = showSsn || peek;
  const passportVisible = showPassport || peek;
  const copyFieldTip = (id: string, label: string) => (copied === id ? t('vaultItem.copied') : t('vaultItem.copyField', { label }));
  const fullName = identityFullName(data);
  const addressLines = identityAddressLines(data);
  const addressText = identityAddressText(data);
  const expiryDay = vaultExpiryDay(note);
  const expiryStatus = expiryDay ? vaultExpiryStatus(expiryDay, toLocalIso(new Date())) : null;

  return (
    <div className={`flex-1 overflow-y-auto p-6 ${DETAIL_COLUMN}`}>
      <DetailHero
        tile={<DetailTile><IdentificationCard size={24} /></DetailTile>}
        title={fullName || note.title || t('vaultItem.untitledIdentity')}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {badge}
            <VaultExpiryBadge status={expiryStatus} />
          </span>
        }
        onEdit={onEdit}
        editLabel={t('common:actions.edit')}
        editKeys={showKeyHints && !locked ? 'E' : undefined}
      />

      <div className="mt-3">
        {fullName && (
          <DetailRow
            label={t('vaultItem.fieldName')}
            icon={<User />}
            actions={
              <DetailCopyAction value={fullName} id="name" copied={copied} onCopy={copy} label={copyFieldTip('name', t('vaultItem.fieldName'))} keys={showKeyHints ? 'U' : undefined} />
            }
          >
            <span dir="auto">{fullName}</span>
          </DetailRow>
        )}

        {data.birthDate && (
          <DetailRow
            label={t('common:identityForm.birthDate')}
            icon={<Calendar />}
            actions={<DetailCopyAction value={data.birthDate} id="birthDate" copied={copied} onCopy={copy} label={copyFieldTip('birthDate', t('common:identityForm.birthDate'))} />}
          >
            <span dir="ltr">{/^\d{4}-\d{2}-\d{2}$/.test(data.birthDate) ? formatDay(data.birthDate, 'date') : data.birthDate}</span>
          </DetailRow>
        )}

        {data.username && (
          <DetailRow
            label={t('auth:loginForm.modeUsername')}
            icon={<User />}
            actions={<DetailCopyAction value={data.username} id="username" copied={copied} onCopy={copy} label={copyFieldTip('username', t('auth:loginForm.modeUsername'))} />}
          >
            <span className="break-all" dir="auto">{data.username}</span>
          </DetailRow>
        )}

        {data.company && (
          <DetailRow
            label={t('contacts.company')}
            icon={<Buildings />}
            actions={<DetailCopyAction value={data.company} id="company" copied={copied} onCopy={copy} label={copyFieldTip('company', t('contacts.company'))} />}
          >
            <span dir="auto">{data.company}</span>
          </DetailRow>
        )}

        {data.jobTitle && (
          <DetailRow
            label={t('contacts.jobTitle')}
            icon={<Buildings />}
            actions={<DetailCopyAction value={data.jobTitle} id="jobTitle" copied={copied} onCopy={copy} label={copyFieldTip('jobTitle', t('contacts.jobTitle'))} />}
          >
            <span dir="auto">{data.jobTitle}</span>
          </DetailRow>
        )}

        {data.ssn && (
          <DetailRow
            label={t('common:identityForm.ssn')}
            icon={<Lock />}
            actions={
              <>
                <RevealAction shown={ssnVisible} keys={peekKeys} onToggle={() => setShowSsn((v) => !v)} />
                <LargeViewAction keys={showKeyHints ? 'V' : undefined} onClick={() => onLargeView(t('common:identityForm.ssn'), data.ssn)} />
                <DetailCopyAction value={data.ssn} id="ssn" copied={copied} onCopy={copy} secret label={copyFieldTip('ssn', t('common:identityForm.ssn'))} keys={showKeyHints ? 'P' : undefined} />
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider break-all">
              {ssnVisible ? data.ssn : MASKED_SECRET}
            </span>
          </DetailRow>
        )}

        {data.passportNumber && (
          <DetailRow
            label={t('common:identityForm.passportNumber')}
            icon={<Lock />}
            actions={
              <>
                <RevealAction shown={passportVisible} keys={peekKeys} onToggle={() => setShowPassport((v) => !v)} />
                <LargeViewAction keys={showKeyHints && !data.ssn ? 'V' : undefined} onClick={() => onLargeView(t('common:identityForm.passportNumber'), data.passportNumber)} />
                <DetailCopyAction value={data.passportNumber} id="passport" copied={copied} onCopy={copy} secret label={copyFieldTip('passport', t('common:identityForm.passportNumber'))} keys={showKeyHints && !data.ssn ? 'P' : undefined} />
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider break-all">
              {passportVisible ? data.passportNumber : MASKED_SECRET}
            </span>
          </DetailRow>
        )}

        {data.licenseNumber && (
          <DetailRow
            label={t('common:identityForm.licenseNumber')}
            icon={<IdentificationCard />}
            actions={<DetailCopyAction value={data.licenseNumber} id="license" copied={copied} onCopy={copy} label={copyFieldTip('license', t('common:identityForm.licenseNumber'))} />}
          >
            <span dir="ltr" className="font-mono break-all">{data.licenseNumber}</span>
          </DetailRow>
        )}

        {data.email && (
          <DetailRow
            label={t('contacts.groupEmail')}
            icon={<Envelope />}
            actions={<DetailCopyAction value={data.email} id="email" copied={copied} onCopy={copy} label={copyFieldTip('email', t('contacts.groupEmail'))} />}
          >
            <span className="break-all" dir="ltr">{data.email}</span>
          </DetailRow>
        )}

        {data.phone && (
          <DetailRow
            label={t('contacts.groupPhone')}
            icon={<Phone />}
            actions={<DetailCopyAction value={data.phone} id="phone" copied={copied} onCopy={copy} label={copyFieldTip('phone', t('contacts.groupPhone'))} />}
          >
            <span dir="ltr">{data.phone}</span>
          </DetailRow>
        )}

        {addressLines.length > 0 && (
          <DetailRow
            label={t('contacts.groupAddress')}
            icon={<MapPin />}
            actions={
              <DetailCopyAction
                value={addressText}
                id="address"
                copied={copied}
                onCopy={copy}
                label={copied === 'address' ? t('vaultItem.copied') : t('common:identityForm.copyFullAddress')}
                keys={showKeyHints ? 'L' : undefined}
              />
            }
          >
            <div className="space-y-0.5" dir="auto">
              {addressLines.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          </DetailRow>
        )}

        {expiryDay && (
          <DetailRow label={t('vaultItem.fieldExpires')} icon={<Calendar />}>
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>{formatDay(expiryDay, 'date')}</span>
              <VaultExpiryBadge status={expiryStatus} />
              {expiryAlertNote}
            </span>
          </DetailRow>
        )}

        {identityExtrasOf(note.trackers).fields.map((f) => (
          <CustomFieldRow key={f.id} field={f} copy={copy} copied={copied} peek={peek} peekKeys={peekKeys} onLargeView={onLargeView} />
        ))}
      </div>

      {data.notes && <DetailNotes heading={t('common:cardForm.notes')} markdown>{data.notes}</DetailNotes>}
      {files}
    </div>
  );
}
