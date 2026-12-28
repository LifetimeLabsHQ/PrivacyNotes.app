import { VaultFieldAction } from './ui/VaultFieldAction';
import { DashedAddButton } from './ui';
import { SshKeyGenerator } from './SshKeyGenerator';
import { VaultFormActions } from './ui/VaultFormActions';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useIsTouchDevice } from './useIsMobile';
import { useTranslation } from 'react-i18next';
import { Fingerprint, Key, Lock, Shield, Tag, Terminal } from './icons';
import { useCopyToClipboard } from './clipboard';
import { PasswordField, usePasswordReveal } from './PasswordText';
import { FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST, VAULT_MAX } from './formFields';
import { NotesField } from './NotesField';
import { PasswordGeneratorModal } from './PasswordGenerator';
import { saveFailureText } from './saveFile';
import { detectPlatform } from './devices';
import { CustomFieldList } from './CustomFieldEditor';
import { effectiveDateOrder, formatDay, useDateFormatKey } from './intlFormat';
import { intlLocale } from './languages';
import { useWeekStart } from './MonthGrid';
import { newLoginField, type LoginField } from './loginExtras';
import type { UpgradeTrigger } from './UpgradeModal';
import { VaultAddBar, vaultSectionChips } from './VaultAddBar';
import { vaultFiles } from './vaultBody';
import { VaultExpiryFields } from './VaultExpiryFields';
import type { VaultDayAlert } from './vaultExpiry';

export { parseSshKeyBody, serializeSshKeyBody, type SshKeyData } from './sshKeyBody';
import { extractKeyComment, parseSshKeyBody, serializeSshKeyBody, sshKeyFingerprint, type SshKeyData } from './sshKeyBody';

const SSH_FIELD_TYPES = ['text', 'date', 'hidden'] as const;
const NO_SSH_FIELDS: LoginField[] = [];

/* ────────────────────────────────────────────────────────────────
 * SshKeyForm - the editor replacement for ssh-key type notes.
 * ──────────────────────────────────────────────────────────────── */
interface SshKeyFormProps {
  noteId: string;
  title: string;
  body: string;
  locked: boolean;
  pinControl: ReactNode;
  onTitleChange: (id: string, title: string) => void;
  onBodyChange: (id: string, body: string) => void;
  onSave: () => void;
  onCancel: () => void;
  isNew: boolean;
  saveError?: string;
  /** Custom fields, buffered with the body draft in trackers.ssh. */
  fields?: LoginField[];
  onFieldsChange?: (fields: LoginField[]) => void;
  /** Optional expiration date & reminder override, buffered with the draft. */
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

/** A browser download lands wherever the browser puts it; the desktop app
 *  never writes into ~/.ssh, and Windows has no chmod. */
function sshKeyDownloadHint() {
  if (detectPlatform() !== 'desktop') return 'sshKeyForm.downloadHint';
  return __PN_BUILD_PLATFORM__ === 'windows' ? 'sshKeyForm.downloadHintWindows' : 'sshKeyForm.downloadHintDesktop';
}

export function SshKeyForm({
  noteId,
  title,
  body,
  locked,
  pinControl,
  onTitleChange,
  onBodyChange,
  onSave,
  onCancel,
  isNew,
  saveError,
  fields = NO_SSH_FIELDS,
  onFieldsChange,
  expiryDay = null,
  expiryAlerts,
  defaultVaultAlert = null,
  isPro = null,
  onOpenUpgrade,
  onExpiryDayChange,
  onExpiryAlertsChange,
  files,
}: SshKeyFormProps) {
  const { t } = useTranslation('common');
  const isTouch = useIsTouchDevice();
  const data = parseSshKeyBody(body);
  const { copy, copied } = useCopyToClipboard();
  const [showPrivate, setShowPrivate] = useState(false);
  const [showPassphrase, setShowPassphrase, passphraseRef] = usePasswordReveal();
  const [generating, setGenerating] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [fingerprint, setFingerprint] = useState('');
  const [genFieldId, setGenFieldId] = useState<string | null>(null);
  const [fieldRevealSignals, setFieldRevealSignals] = useState<Record<string, number>>({});

  useEffect(() => {
    let cancelled = false;
    void sshKeyFingerprint(data.publicKey).then((fp) => {
      if (!cancelled) setFingerprint(fp);
    });
    return () => { cancelled = true; };
  }, [data.publicKey]);

  const updateBody = useCallback(
    (patch: Partial<SshKeyData>) => {
      const next = { ...data, ...patch };
      onBodyChange(noteId, serializeSshKeyBody(next, body));
    },
    [noteId, data, body, onBodyChange]
  );

  function deriveTitle(candidate: string) {
    const value = candidate.trim();
    if (!title.trim() && value) onTitleChange(noteId, value);
  }

  /** Auto-derive title from public key comment on blur. */
  const handlePublicKeyBlur = useCallback(() => {
    if (!title.trim() && data.publicKey.trim()) {
      const comment = extractKeyComment(data.publicKey);
      if (comment) onTitleChange(noteId, comment);
    }
  }, [noteId, title, data.publicKey, onTitleChange]);

  const downloadKey = useCallback(async (which: 'private' | 'public') => {
    setDownloadError(null);
    const { downloadSshKey } = await import('./sshKeyFile');
    const saved = await downloadSshKey(which, data);
    if (!saved.ok && saved.reason === 'failed') setDownloadError(saveFailureText(saved, t('sshKeyForm.downloadFailed')));
  }, [data.privateKey, data.publicKey, t]);

  useDateFormatKey();
  const weekStart = useWeekStart();
  const hasFiles = vaultFiles(body).length > 0;
  const [showPassphraseField, setShowPassphraseField] = useState(Boolean(data.passphrase));
  const [showExpiry, setShowExpiry] = useState(Boolean(expiryDay));
  const [showNotes, setShowNotes] = useState(Boolean(data.notes));
  const [showFiles, setShowFiles] = useState(hasFiles);

  useEffect(() => {
    const parsed = parseSshKeyBody(body);
    setShowPassphraseField(Boolean(parsed.passphrase));
    setShowExpiry(Boolean(expiryDay));
    setShowNotes(Boolean(parsed.notes));
    setShowFiles(vaultFiles(body).length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  useEffect(() => { if (data.passphrase) setShowPassphraseField(true); }, [data.passphrase]);
  useEffect(() => { if (expiryDay) setShowExpiry(true); }, [expiryDay]);

  const addChips = vaultSectionChips(t, {
    field: onFieldsChange && fields.length === 0 ? () => onFieldsChange([...fields, newLoginField('text')]) : undefined,
  });
  if (!showPassphraseField && !data.passphrase) {
    addChips.push({
      key: 'passphrase',
      label: t('sshKeyForm.passphrase'),
      icon: <Shield />,
      onAdd: () => setShowPassphraseField(true),
    });
  }
  addChips.push(...vaultSectionChips(t, {
    expiry: onExpiryDayChange && onExpiryAlertsChange && onOpenUpgrade && !showExpiry && !expiryDay ? () => setShowExpiry(true) : undefined,
    notes: !showNotes && !data.notes ? () => setShowNotes(true) : undefined,
    files: files && !showFiles && !hasFiles ? () => setShowFiles(true) : undefined,
  }));

  return (
    /* Width comes from VAULT_COLUMN on the VaultItem wrapper. */
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
      <div className="space-y-4">
        {/* Label + Host paired on desktop, stacked on phones */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <FieldLabel icon={<Tag />}>{t('sshKeyForm.label')}</FieldLabel>
            <input
              type="text"
              dir="auto"
              value={data.label}
              onChange={(e) => updateBody({ label: e.target.value })}
              onBlur={() => deriveTitle(data.label)}
              placeholder={t('sshKeyForm.labelPlaceholder')}
              disabled={locked}
              maxLength={VAULT_MAX.value}
              autoComplete="off"
              {...NO_TEXT_ASSIST}
              className={FIELD_CLASS}
            />
          </div>
          <div>
            <FieldLabel icon={<Terminal />}>{t('sshKeyForm.host')}</FieldLabel>
            <div className="flex gap-1.5">
              <input
                type="text"
                dir="ltr"
                value={data.host}
                onChange={(e) => updateBody({ host: e.target.value })}
                onBlur={() => deriveTitle(data.host)}
                placeholder={t('sshKeyForm.hostPlaceholder')}
                disabled={locked}
                maxLength={VAULT_MAX.value}
                autoComplete="off"
                {...NO_TEXT_ASSIST}
                className={`${FIELD_CLASS} font-mono`} /* rtl-ok: user@host target, never reordered */
              />
              <VaultFieldAction
                kind="copy"
                disabled={!data.host.trim()}
                onClick={() => copy(data.host, 'host')}
                active={copied === 'host'}
                title={t('sshKeyForm.copyHost')}
              />
            </div>
          </div>
        </div>

        {!locked && (
          <SshKeyGenerator key={noteId} label={data.label || data.host} generating={generating} setGenerating={setGenerating}
            onGenerated={pair => {
              updateBody(pair);
              const comment = extractKeyComment(pair.publicKey);
              if (!title.trim() && comment) onTitleChange(noteId, comment);
            }} />
        )}

        {/* Public Key */}
        <div>
          <FieldLabel icon={<Key />}>{t('sshKeyForm.publicKey')}</FieldLabel>
          <div className="flex gap-1.5 items-start">
            <textarea
              dir="ltr"
              value={data.publicKey}
              onChange={(e) => updateBody({ publicKey: e.target.value })}
              onBlur={handlePublicKeyBlur}
              placeholder="ssh-ed25519 … / ssh-rsa …"
              disabled={locked || generating}
              maxLength={VAULT_MAX.key}
              rows={4}
              {...NO_TEXT_ASSIST}
              className={`${FIELD_CLASS} font-mono text-small resize-y`}
            />
            <VaultFieldAction kind="copy"
              disabled={!data.publicKey.trim()}
              onClick={() => copy(data.publicKey, 'publicKey')}
              active={copied === 'publicKey'}
              title={t('sshKeyForm.copyPublicKey')}
            />
            {data.publicKey.trim() && (
              <VaultFieldAction kind="download" onClick={() => void downloadKey('public')} title={t('sshKeyForm.downloadPublicKey')} />
            )}
          </div>
        </div>

        {/* Live SHA256 fingerprint preview */}
        {fingerprint && (
          <div>
            <FieldLabel icon={<Fingerprint />}>{t('sshKeyForm.fingerprint')}</FieldLabel>
            <div className="flex gap-1.5">
              <div dir="ltr" className={`${FIELD_CLASS} font-mono text-small text-pn-muted break-all`} /* rtl-ok: fingerprint digest */>
                {fingerprint}
              </div>
              <VaultFieldAction
                kind="copy"
                onClick={() => copy(fingerprint, 'fingerprint')}
                active={copied === 'fingerprint'}
                title={t('sshKeyForm.copyFingerprint')}
              />
            </div>
          </div>
        )}

        {/* Private Key */}
        <div>
          <FieldLabel icon={<Lock />}>{t('sshKeyForm.privateKey')}</FieldLabel>
          <div className="flex gap-1.5 items-start">
            <div className="flex-1 min-w-0">
              {showPrivate ? (
                <textarea
                  dir="ltr"
                  value={data.privateKey}
                  onChange={(e) => updateBody({ privateKey: e.target.value })}
                  disabled={locked || generating}
                  maxLength={VAULT_MAX.key}
                  rows={6}
                  {...NO_TEXT_ASSIST}
                  className={`${FIELD_CLASS} font-mono text-small resize-y`}
                />
              ) : (
                <div
                  className={`${FIELD_CLASS} font-mono text-small cursor-pointer min-h-[4rem] flex items-center justify-center text-pn-muted`}
                  onClick={() => setShowPrivate(true)}
                >
                  {data.privateKey ? (isTouch ? 'Tap to reveal private key' : 'Click to reveal private key') : 'No private key stored'}
                </div>
              )}
            </div>
            {data.privateKey && (
              <VaultFieldAction kind="reveal" active={showPrivate} title={showPrivate ? 'Hide private key' : 'Show private key'} onClick={() => setShowPrivate(!showPrivate)} />
            )}
            <VaultFieldAction kind="copy"
              disabled={!data.privateKey.trim()}
              onClick={() => copy(data.privateKey, 'privateKey', { secret: true })}
              active={copied === 'privateKey'}
              title={t('sshKeyForm.copyPrivateKey')}
            />
            {data.privateKey.trim() && (
              <VaultFieldAction kind="download" onClick={() => void downloadKey('private')} title={t('sshKeyForm.downloadPrivateKey')} />
            )}
          </div>
          {data.privateKey.trim() && (
            <p className="text-meta text-pn-muted mt-1.5">{t(sshKeyDownloadHint())}</p>
          )}
          {downloadError && (
            <p className="text-meta text-danger mt-1.5">{downloadError}</p>
          )}
        </div>

        {/* Passphrase (shown when open or populated) */}
        {(showPassphraseField || Boolean(data.passphrase)) && (
          <div>
            <FieldLabel icon={<Shield />}>{t('sshKeyForm.passphrase')}</FieldLabel>
            <div className="flex gap-1.5">
              <PasswordField
                inputRef={passphraseRef}
                value={data.passphrase}
                onChange={(e) => updateBody({ passphrase: e.target.value })}
                revealed={showPassphrase}
                disabled={locked}
                maxLength={VAULT_MAX.secret}
                placeholder={t('sshKeyForm.passphrasePlaceholder')}
                fieldClass={FIELD_CLASS}
              />
              <VaultFieldAction kind="reveal" active={showPassphrase} title={showPassphrase ? t('sshKeyForm.hide') : t('sshKeyForm.show')} onClick={() => setShowPassphrase(!showPassphrase)} />
              <VaultFieldAction kind="copy"
                disabled={!data.passphrase}
                onClick={() => copy(data.passphrase, 'passphrase', { secret: true })}
                active={copied === 'passphrase'}
                title={t('sshKeyForm.copyPassphrase')}
              />
            </div>
          </div>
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
            label={t('common:cardForm.notes')}
            value={data.notes}
            onChange={(notes) => updateBody({ notes })}
            placeholder={t('common:cardForm.notesPlaceholder')}
            disabled={locked}
            rows={3}
          />
        )}

        {/* Custom fields - shown only while populated */}
        {onFieldsChange && fields.length > 0 && (
          <div>
            <FieldLabel icon={<Tag />}>{t('auth:loginForm.customFieldsLabel')}</FieldLabel>
            <CustomFieldList
              fields={fields}
              types={SSH_FIELD_TYPES}
              locked={locked}
              noTextAssist
              nameMax={VAULT_MAX.fieldName}
              valueMax={VAULT_MAX.fieldValue}
              onChange={onFieldsChange}
              onGenerate={(f) => setGenFieldId(f.id)}
              revealSignals={fieldRevealSignals}
              copy={copy}
              copied={copied}
              dateOrder={effectiveDateOrder()}
              dateLocaleTag={intlLocale()}
              formatDate={(d) => formatDay(d, 'date')}
              weekStart={weekStart}
            />
            {genFieldId && onOpenUpgrade && (
              <PasswordGeneratorModal
                isPro={isPro}
                initialMode="password"
                onOpenUpgrade={() => onOpenUpgrade('passphrase')}
                onGenerate={(value) => {
                  onFieldsChange(fields.map((x) => (x.id === genFieldId ? { ...x, value } : x)));
                  setFieldRevealSignals((prev) => ({ ...prev, [genFieldId]: (prev[genFieldId] ?? 0) + 1 }));
                  setGenFieldId(null);
                }}
                onClose={() => setGenFieldId(null)}
              />
            )}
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

        {files && (showFiles || hasFiles) && files}

        {/* Progressive disclosure + Add chips for remaining empty optional sections */}
        <VaultAddBar chips={addChips} disabled={locked} />

        {pinControl}

        <VaultFormActions locked={locked} isNew={isNew} saveError={saveError} onSave={onSave} onCancel={onCancel} />
      </div>
    </div>
  );
}
