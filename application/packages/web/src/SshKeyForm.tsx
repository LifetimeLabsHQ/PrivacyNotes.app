import { VaultFieldAction } from './ui/VaultFieldAction';
import { Button, DashedAddButton, PinProtectToggle } from './ui';
import { VaultFormActions } from './ui/VaultFormActions';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useIsTouchDevice } from './useIsMobile';
import { useTranslation } from 'react-i18next';
import { Calendar, Fingerprint, Key, Lock, NotePencil, Paperclip, Shield, Tag, Terminal } from './icons';
import { hasPin } from './pin';
import { useCopyToClipboard } from './clipboard';
import { PasswordField } from './PasswordText';
import { FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from './formFields';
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
import { VaultAddBar, type VaultAddChip } from './VaultAddBar';
import { vaultFiles } from './vaultBody';
import { VaultExpiryFields } from './VaultExpiryFields';
import type { VaultDayAlert } from './vaultExpiry';

export { parseSshKeyBody, serializeSshKeyBody, type SshKeyData } from './sshKeyBody';
import { extractKeyComment, parseSshKeyBody, serializeSshKeyBody, sshKeyFingerprint, type SshKeyData } from './sshKeyBody';

const SSH_FIELD_TYPES = ['text', 'date', 'hidden'] as const;
const NO_SSH_FIELDS: LoginField[] = [];

/* ────────────────────────────────────────────────────────────────
 * Ed25519 key pair generation via Web Crypto (or fallback message)
 *
 * Web Crypto doesn't support Ed25519 in all browsers. We attempt
 * it and show a message if it fails. Both keys are written in the
 * OpenSSH formats, the only ones every `ssh` build reads.
 * ──────────────────────────────────────────────────────────────── */

/** The key comment runs to the end of the line, so the label is folded onto one line. An
 *  empty label writes no comment, which is still a valid public key. Loaded on use so
 *  vaultFields never pulls the OpenSSH encoder onto the boot path. */
export async function generateEd25519Pair(label: string): Promise<{ privateKey: string; publicKey: string } | null> {
  const { generateEd25519Pair: generate } = await import('./sshKeyGen');
  return generate(label);
}


/* ────────────────────────────────────────────────────────────────
 * SshKeyForm - the editor replacement for ssh-key type notes.
 * ──────────────────────────────────────────────────────────────── */
interface SshKeyFormProps {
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
 *  never writes into ~/.ssh, and Windows has no chmod (issue #673). */
function sshKeyDownloadHint() {
  if (detectPlatform() !== 'desktop') return 'sshKeyForm.downloadHint';
  return __PN_BUILD_PLATFORM__ === 'windows' ? 'sshKeyForm.downloadHintWindows' : 'sshKeyForm.downloadHintDesktop';
}

export function SshKeyForm({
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
  // Never memoize this. Settings opens over a mounted form, so a PIN
  // can appear or vanish while the toggle below is on screen, and
  // localStorage fires nothing that would refresh a frozen value.
  const pinConfigured = hasPin();
  const [showPrivate, setShowPrivate] = useState(false);
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState('');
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

  /** Auto-derive title from label on blur. */
  const handleLabelBlur = useCallback(() => {
    if (!title.trim() && data.label.trim()) {
      onTitleChange(noteId, data.label.trim());
    }
  }, [noteId, title, data.label, onTitleChange]);

  /** Auto-derive title from user@host on blur. */
  const handleHostBlur = useCallback(() => {
    if (!title.trim() && data.host.trim()) {
      onTitleChange(noteId, data.host.trim());
    }
  }, [noteId, title, data.host, onTitleChange]);

  /** Auto-derive title from public key comment on blur. */
  const handlePublicKeyBlur = useCallback(() => {
    if (!title.trim() && data.publicKey.trim()) {
      const comment = extractKeyComment(data.publicKey);
      if (comment) onTitleChange(noteId, comment);
    }
  }, [noteId, title, data.publicKey, onTitleChange]);

  const handleGenerate = useCallback(async () => {
    setGenerating(true);
    setGenError('');
    const result = await generateEd25519Pair(data.label || data.host);
    if (result) {
      updateBody({ privateKey: result.privateKey, publicKey: result.publicKey });
      if (!title.trim()) {
        const comment = extractKeyComment(result.publicKey);
        if (comment) onTitleChange(noteId, comment);
      }
    } else {
      setGenError('Ed25519 not supported in this browser. Paste your keys manually.');
    }
    setGenerating(false);
  }, [noteId, title, data.label, data.host, onTitleChange, updateBody]);

  const downloadKey = useCallback(async (which: 'private' | 'public') => {
    setDownloadError(null);
    const { downloadSshKey } = await import('./sshKeyFile');
    const saved = await downloadSshKey(which, data);
    if (!saved.ok && saved.reason === 'failed') setDownloadError(saveFailureText(saved, t('sshKeyForm.downloadFailed')));
  }, [data.privateKey, data.publicKey, t]);

  const fieldClass = FIELD_CLASS;
  useDateFormatKey();
  const weekStart = useWeekStart();
  const hasFiles = vaultFiles(body).length > 0;
  const [showPassphraseField, setShowPassphraseField] = useState(Boolean(data.passphrase));
  const [showFields, setShowFields] = useState(fields.length > 0);
  const [showExpiry, setShowExpiry] = useState(Boolean(expiryDay));
  const [showNotes, setShowNotes] = useState(Boolean(data.notes));
  const [showFiles, setShowFiles] = useState(hasFiles);

  useEffect(() => {
    const parsed = parseSshKeyBody(body);
    setShowPassphraseField(Boolean(parsed.passphrase));
    setShowFields(fields.length > 0);
    setShowExpiry(Boolean(expiryDay));
    setShowNotes(Boolean(parsed.notes));
    setShowFiles(vaultFiles(body).length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  useEffect(() => { if (data.passphrase) setShowPassphraseField(true); }, [data.passphrase]);
  useEffect(() => { if (fields.length > 0) setShowFields(true); }, [fields.length]);
  useEffect(() => { if (expiryDay) setShowExpiry(true); }, [expiryDay]);

  const addChips: VaultAddChip[] = [];
  if (!showPassphraseField && !data.passphrase) {
    addChips.push({
      key: 'passphrase',
      label: t('sshKeyForm.passphrase'),
      icon: <Shield />,
      onAdd: () => setShowPassphraseField(true),
    });
  }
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
      label: t('common:cardForm.notes'),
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
        {/* Label + Host paired on desktop, stacked on phones */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <FieldLabel icon={<Tag />}>{t('sshKeyForm.label')}</FieldLabel>
            <input
              type="text"
              value={data.label}
              onChange={(e) => updateBody({ label: e.target.value })}
              onBlur={handleLabelBlur}
              placeholder={t('sshKeyForm.labelPlaceholder')}
              disabled={locked}
              autoComplete="off"
              {...NO_TEXT_ASSIST}
              className={fieldClass}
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
                onBlur={handleHostBlur}
                placeholder={t('sshKeyForm.hostPlaceholder')}
                disabled={locked}
                autoComplete="off"
                {...NO_TEXT_ASSIST}
                className={`${fieldClass} font-mono`} /* rtl-ok: user@host target, never reordered */
              />
              <VaultFieldAction
                kind="copy"
                onClick={() => copy(data.host, 'host')}
                active={copied === 'host'}
                title={t('sshKeyForm.copyHost')}
              />
            </div>
          </div>
        </div>

        {/* Generate button */}
        {!locked && (
          <Button action="generate" onClick={() => void handleGenerate()} disabled={generating}>
            {generating ? 'Generating...' : 'Generate Ed25519 Key Pair'}
          </Button>
        )}
        {genError && (
          <div className="text-small text-warning">{genError}</div>
        )}

        {/* Public Key */}
        <div>
          <FieldLabel icon={<Key />}>{t('sshKeyForm.publicKey')}</FieldLabel>
          <div className="flex gap-1.5 items-start">
            <textarea
              value={data.publicKey}
              onChange={(e) => updateBody({ publicKey: e.target.value })}
              onBlur={handlePublicKeyBlur}
              placeholder="ssh-ed25519 AAAA..."
              disabled={locked}
              rows={4}
              {...NO_TEXT_ASSIST}
              className={`${fieldClass} font-mono text-small resize-y`}
            />
            <VaultFieldAction kind="copy"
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
              <div dir="ltr" className={`${fieldClass} font-mono text-small text-pn-muted break-all`} /* rtl-ok: fingerprint digest */>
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
                  value={data.privateKey}
                  onChange={(e) => updateBody({ privateKey: e.target.value })}
                  disabled={locked}
                  rows={6}
                  {...NO_TEXT_ASSIST}
                  className={`${fieldClass} font-mono text-small resize-y`}
                />
              ) : (
                <div
                  className={`${fieldClass} font-mono text-small cursor-pointer min-h-[4rem] flex items-center justify-center text-pn-muted`}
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
                value={data.passphrase}
                onChange={(e) => updateBody({ passphrase: e.target.value })}
                revealed={showPassphrase}
                disabled={locked}
                placeholder={t('sshKeyForm.passphrasePlaceholder')}
                fieldClass={fieldClass}
              />
              <VaultFieldAction kind="reveal" active={showPassphrase} title={showPassphrase ? t('sshKeyForm.hide') : t('sshKeyForm.show')} onClick={() => setShowPassphrase(!showPassphrase)} />
              <VaultFieldAction kind="copy"
                onClick={() => copy(data.passphrase, 'passphrase', { secret: true })}
                active={copied === 'passphrase'}
                title={t('sshKeyForm.copyPassphrase')}
              />
            </div>
          </div>
        )}

        {/* Custom fields (shown when open or populated) */}
        {onFieldsChange && (showFields || fields.length > 0) && (
          <div>
            <FieldLabel icon={<Tag />}>{t('auth:loginForm.customFieldsLabel')}</FieldLabel>
            <CustomFieldList
              fields={fields}
              types={SSH_FIELD_TYPES}
              locked={locked}
              noTextAssist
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
