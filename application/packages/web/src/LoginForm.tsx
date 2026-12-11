import { VaultFieldAction } from './ui/VaultFieldAction';
import { LoginPersona } from './LoginPersona';
import { Button, ButtonRow, DashedAddButton, PinProtectToggle } from './ui';
import { VaultFormActions } from './ui/VaultFormActions';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useIsSmallScreen } from './useIsMobile';
import { useTranslation } from 'react-i18next';
import { Calendar, Fingerprint, Globe, Lock, NotePencil, Paperclip, Scan, Shield, Tag, Trash, Upload, User } from './icons';
import { hasPin } from './pin';
import { HoverLabel } from './HoverLabel';
import { useCopyToClipboard } from './clipboard';
import { parseTotpInput, parseTotpScan, generateTotpCode, totpSecondsRemaining, type ParsedTotpUri } from '@notes/shared';
import { proUnlocked } from './demo';
import { lazyModal } from './chunkLoad';
import { groupTotpCode } from './TotpRing';
import { domainFromUrlString } from './favicon';
import { PasswordField } from './PasswordText';
import { StrengthWord, usePasswordStrength } from './PasswordStrengthLine';
import { PasswordHealth } from './PasswordHealth';
import { FIELD_BUTTON, FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from './formFields';
import { NotesField } from './NotesField';
import { PasswordGeneratorModal } from './PasswordGenerator';
import type { UpgradeTrigger } from './UpgradeModal';
import { newLoginField, type LoginExtras, type LoginField } from './loginExtras';
import { CustomFieldList } from './CustomFields';
import { ConfirmModal } from './ConfirmModal';
import { effectiveDateOrder, formatDay, formatInstant, useDateFormatKey } from './intlFormat';
import { intlLocale } from './languages';
import { useWeekStart } from './MonthGrid';
import type { SitePasskey } from '@notes/shared';
import { VaultAddBar, type VaultAddChip } from './VaultAddBar';
import { vaultFiles } from './vaultBody';
import { VaultExpiryFields } from './VaultExpiryFields';
import type { VaultDayAlert } from './vaultExpiry';

/** The types a login's custom field can take. */
const LOGIN_FIELD_TYPES = ['text', 'date', 'hidden', 'question'] as const;

// The body format lives in loginBody.ts, a leaf module for the readers that
// need no form (exports, importers, the extension's logins copy).
export { parseLoginBody, serializeLoginBody, type LoginData } from './loginBody';
import { parseLoginBody, serializeLoginBody, type LoginData } from './loginBody';

const QrScannerModalLazy = lazyModal(() => import('./QrScannerModal').then((m) => m.QrScannerModal));

/* ────────────────────────────────────────────────────────────────
 * LoginForm - the editor replacement for login-type notes.
 * Renders structured fields instead of TipTap.
 * ──────────────────────────────────────────────────────────────── */
interface LoginFormProps {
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
  /** Whether the rotating-code preview may render below the field - the
   *  key itself is always visible and editable regardless of tier. Also
   *  gates the generator's passphrase mode. */
  isPro: boolean | null;
  onOpenUpgrade: (trigger: UpgradeTrigger) => void;
  /** Custom fields and additional websites, buffered with the body draft. */
  extras: LoginExtras;
  onExtrasChange: (extras: LoginExtras) => void;
  /** Optional expiration date & reminder override, buffered with the draft. */
  expiryDay?: string | null;
  expiryAlerts?: VaultDayAlert[];
  defaultVaultAlert?: VaultDayAlert | null;
  onExpiryDayChange?: (day: string | null) => void;
  onExpiryAlertsChange?: (alerts: VaultDayAlert[] | undefined) => void;
  /** Optional Files section so attachments can be managed while editing too. */
  files?: ReactNode;
  /** Portal slot in the tag/folder row beside Folder for the Persona chip. */
  personaChipSlot?: HTMLElement | null;
}

export function LoginForm({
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
  isPro,
  onOpenUpgrade,
  extras,
  onExtrasChange,
  expiryDay = null,
  expiryAlerts,
  defaultVaultAlert = null,
  onExpiryDayChange,
  onExpiryAlertsChange,
  files,
  personaChipSlot = null,
}: LoginFormProps) {
  const { t } = useTranslation('auth');
  const data = parseLoginBody(body);
  const strength = usePasswordStrength(data.password, data.username, data.url);
  const { copy, copied } = useCopyToClipboard();
  // Never memoize this. Settings opens over a mounted form, so a PIN
  // can appear or vanish while the toggle below is on screen, and
  // localStorage fires nothing that would refresh a frozen value.
  const pinConfigured = hasPin();
  const [showPassword, setShowPassword] = useState(false);
  const [generatorTarget, setGeneratorTarget] = useState<
    | { kind: 'password' }
    | { kind: 'username' }
    | { kind: 'field'; id: string; initialMode: 'password' | 'passphrase' }
    | null
  >(null);
  const [fieldRevealSignals, setFieldRevealSignals] = useState<Record<string, number>>({});
  const [scanningTotp, setScanningTotp] = useState(false);
  const [readingQrImage, setReadingQrImage] = useState(false);
  const [qrUploadError, setQrUploadError] = useState('');
  const [pendingTotpReplace, setPendingTotpReplace] = useState<ParsedTotpUri | null>(null);
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const setUrls = (extraUrls: string[]) => onExtrasChange({ ...extras, extraUrls });
  const setFields = (fields: LoginField[]) => onExtrasChange({ ...extras, fields });
  const patchField = (id: string, patch: Partial<LoginField>) =>
    setFields(extras.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)));

  /** Soft URL hint - shown when the field has content that doesn't
   *  look like a URL. Not a hard block; users can store anything. */
  const urlHint = (() => {
    const v = data.url.trim();
    if (!v) return null;
    // Contains a dot or known scheme → probably fine.
    if (v.includes('.') || /^https?:\/\//i.test(v)) return null;
    return t('loginForm.urlHint');
  })();

  /** Parsed authenticator key - null when empty or unparseable. Live codes are free on every tier. */
  const totpParams = useMemo(() => (data.totp.trim() ? parseTotpInput(data.totp) : null), [data.totp]);
  const [totpNow, setTotpNow] = useState(() => Date.now());

  // Tick once a second only while there's something valid to show -
  // no interval running for an empty or invalid key.
  useEffect(() => {
    if (!totpParams) return;
    const id = setInterval(() => setTotpNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [totpParams]);

  const totpCode = totpParams ? generateTotpCode(totpParams, totpNow) : null;
  const totpSecondsLeft = totpParams ? totpSecondsRemaining(totpParams.period, totpNow) : null;

  const updateBody = useCallback(
    (patch: Partial<LoginData>) => {
      const next = { ...data, ...patch };
      onBodyChange(noteId, serializeLoginBody(next, body));
    },
    [noteId, data, body, onBodyChange]
  );

  const applyScannedTotp = useCallback(
    (parsed: ParsedTotpUri) => {
      const patch: Partial<LoginData> = { totp: parsed.uri };
      if (!data.username.trim() && parsed.account) patch.username = parsed.account;
      updateBody(patch);
      if (!title.trim() && parsed.issuer) onTitleChange(noteId, parsed.issuer);
    },
    [data.username, title, noteId, onTitleChange, updateBody]
  );

  const acceptParsedTotp = useCallback(
    (parsed: ParsedTotpUri) => {
      setQrUploadError('');
      if (totpParams && data.totp.trim() !== parsed.uri) {
        setPendingTotpReplace(parsed);
        return;
      }
      applyScannedTotp(parsed);
    },
    [totpParams, data.totp, applyScannedTotp]
  );

  const handleTotpScanned = useCallback(
    (rawUri: string) => {
      setScanningTotp(false);
      const res = parseTotpScan(rawUri, { allowBareSecret: true });
      if (!res.ok) return;
      acceptParsedTotp(res.value);
    },
    [acceptParsedTotp]
  );

  const handleTotpQrFile = useCallback(
    async (file: File | Blob) => {
      setReadingQrImage(true);
      setQrUploadError('');
      try {
        const { decodeTotpQrFile } = await import('./totpQrFile');
        const outcome = await decodeTotpQrFile(file, { allowBareSecret: true });
        if (outcome.ok) acceptParsedTotp(outcome.value);
        else setQrUploadError(t(outcome.errorKey));
      } finally {
        setReadingQrImage(false);
      }
    },
    [acceptParsedTotp, t]
  );

  const handleUrlChange = useCallback(
    (url: string) => {
      updateBody({ url });
    },
    [updateBody]
  );

  /** Auto-derive title from URL domain on blur, only if title is still empty. */
  const handleUrlBlur = useCallback(() => {
    if (!title.trim() && data.url.trim()) {
      const domain = domainFromUrlString(data.url);
      if (domain) onTitleChange(noteId, domain);
    }
  }, [noteId, title, data.url, onTitleChange]);

  const fieldClass = FIELD_CLASS;
  useDateFormatKey();
  const weekStart = useWeekStart();
  const hasFiles = vaultFiles(body).length > 0;
  const [showTotp, setShowTotp] = useState(Boolean(data.totp.trim()));
  const [showFields, setShowFields] = useState(extras.fields.length > 0);
  const [showExpiry, setShowExpiry] = useState(Boolean(expiryDay));
  const [showNotes, setShowNotes] = useState(Boolean(data.notes));
  const [showFiles, setShowFiles] = useState(hasFiles);

  useEffect(() => {
    const parsed = parseLoginBody(body);
    setShowTotp(Boolean(parsed.totp.trim()));
    setShowFields(extras.fields.length > 0);
    setShowExpiry(Boolean(expiryDay));
    setShowNotes(Boolean(parsed.notes));
    setShowFiles(vaultFiles(body).length > 0);
    // Reset progressive-disclosure state only when switching to another login.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  useEffect(() => { if (data.totp.trim()) setShowTotp(true); }, [data.totp]);
  useEffect(() => { if (extras.fields.length > 0) setShowFields(true); }, [extras.fields.length]);
  useEffect(() => { if (expiryDay) setShowExpiry(true); }, [expiryDay]);

  const addChips: VaultAddChip[] = [];
  if (!showTotp && !data.totp.trim()) {
    addChips.push({
      key: 'totp',
      label: t('loginForm.totpLabel'),
      icon: <Shield />,
      onAdd: () => setShowTotp(true),
    });
  }
  if (extras.extraUrls.length === 0) {
    addChips.push({
      key: 'url',
      label: t('shell:contacts.addWebsite'),
      icon: <Globe />,
      onAdd: () => setUrls(['']),
    });
  }
  if (!showFields && extras.fields.length === 0) {
    addChips.push({
      key: 'field',
      label: t('shell:contacts.addField'),
      icon: <Tag />,
      onAdd: () => {
        setShowFields(true);
        setFields([...extras.fields, newLoginField('text')]);
      },
    });
  }
  if (onExpiryDayChange && onExpiryAlertsChange && !showExpiry && !expiryDay) {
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

  const [personaQuestionSlot, setPersonaQuestionSlot] = useState<HTMLDivElement | null>(null);

  const websitesLast = useIsSmallScreen();
  const username = (
    <div>
      <FieldLabel icon={<User />}>{t('loginForm.usernameLabel')}</FieldLabel>
      <div className="flex gap-1.5">
        <input
          type="text"
          value={data.username}
          onChange={(e) => updateBody({ username: e.target.value })}
          placeholder="user@example.com"
          disabled={locked}
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          className={fieldClass}
        />
        {!locked && (
          <VaultFieldAction
            kind="generate"
            title={t('loginForm.generateUsername')}
            onClick={() => setGeneratorTarget({ kind: 'username' })}
          />
        )}
        <VaultFieldAction kind="copy"
          onClick={() => copy(data.username, 'username')}
          active={copied === 'username'}
          title={t('loginForm.copyUsername')}
        />
      </div>
    </div>
  );
  const website = (
    <div>
      <FieldLabel icon={<Globe />}>{t('loginForm.websiteLabel')}</FieldLabel>
      <div className="flex gap-1.5">
        <input
          ref={urlRef}
          type="url"
          value={data.url}
          onChange={(e) => handleUrlChange(e.target.value)}
          onBlur={handleUrlBlur}
          placeholder="https://github.com"
          disabled={locked}
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          className={fieldClass}
        />
        <VaultFieldAction kind="copy"
          onClick={() => copy(data.url, 'url')}
          active={copied === 'url'}
          title={t('shell:contextMenu.copyBookmarkUrl')}
        />
      </div>
      {urlHint && (
        <p className="mt-1 text-meta text-warning">{urlHint}</p>
      )}
    </div>
  );
  const extraWebsites = (
    <>
      <div className="space-y-1.5">
        {extras.extraUrls.map((url, i) => (
          <div key={i} className="flex gap-1.5">
            <input
              type="url"
              value={url}
              onChange={(e) => setUrls(extras.extraUrls.map((u, j) => (j === i ? e.target.value : u)))}
              placeholder="https://"
              disabled={locked}
              autoComplete="off"
              {...NO_TEXT_ASSIST}
              aria-label={t('loginForm.websiteLabel')}
              className={fieldClass}
            />
            <VaultFieldAction kind="copy" onClick={() => copy(url, `url-${i}`)} active={copied === `url-${i}`} title={t('shell:contextMenu.copyBookmarkUrl')} />
            {!locked && (
              <HoverLabel label={t('loginForm.removeWebsite')} position="start">
                <button type="button" onClick={() => setUrls(extras.extraUrls.filter((_, j) => j !== i))} aria-label={t('loginForm.removeWebsite')} className={FIELD_BUTTON}>
                  <Trash />
                </button>
              </HoverLabel>
            )}
          </div>
        ))}
      </div>
      {!locked && (
        <DashedAddButton
          fullWidth
          className="mt-2"
          onClick={() => setUrls([...extras.extraUrls, ''])}
        >
          {t('shell:contacts.addWebsite')}
        </DashedAddButton>
      )}
    </>
  );

  return (
    /* Width comes from VAULT_COLUMN on the VaultItem wrapper. */
    <div className="flex-1 overflow-y-auto p-6">
      <div className="space-y-4">
        {/* Persona chip portals into the tag/folder row beside Folder when mounted inside the pane;
            falls back inline here in standalone mounts. Replace-typed prompt spans full width above fields. */}
        <div className="flex flex-wrap items-center gap-2 empty:hidden">
          <LoginPersona noteId={noteId} body={body} fields={extras.fields} isNew={isNew} locked={locked} onBodyChange={onBodyChange} onFieldsChange={setFields} chipSlot={personaChipSlot} questionSlot={personaQuestionSlot} />
        </div>
        <div ref={setPersonaQuestionSlot} className="empty:hidden" />

        {/* Username + Website paired from sm up. Below sm the column has room
            for one field a row, and the address follows the credentials there
            (as in the item's view), so the row is Username alone (#1277). */}
        {websitesLast ? username : (
          <div className="grid grid-cols-2 gap-3">
            {username}
            {website}
          </div>
        )}

        {/* Password with inline Reveal, Generate, Copy */}
        <div>
          <FieldLabel icon={<Lock />} end={<StrengthWord strength={strength} />}>{t('loginForm.passwordLabel')}</FieldLabel>
          <div className="flex gap-1.5">
            <PasswordField
              value={data.password}
              onChange={(e) => updateBody({ password: e.target.value })}
              revealed={showPassword}
              disabled={locked}
              placeholder={t('loginForm.passwordPlaceholder')}
              fieldClass={fieldClass}
              strength={strength}
            />
            <VaultFieldAction kind="reveal" active={showPassword} title={showPassword ? t('loginForm.hidePassword') : t('loginForm.showPassword')} onClick={() => setShowPassword(!showPassword)} />
            {!locked && (
              <VaultFieldAction
                kind="generate"
                title={t('loginForm.generatePassword')}
                onClick={() => setGeneratorTarget({ kind: 'password' })}
              />
            )}
            <VaultFieldAction kind="copy"
              onClick={() => copy(data.password, 'password', { secret: true })}
              active={copied === 'password'}
              title={t('loginForm.copyPassword')}
            />
          </div>
          {generatorTarget && (
            <PasswordGeneratorModal
              isPro={isPro}
              initialMode={generatorTarget.kind === 'field' ? generatorTarget.initialMode : generatorTarget.kind}
              siteHint={data.url || title}
              onOpenUpgrade={() => onOpenUpgrade('passphrase')}
              onGenerate={(value, kind) => {
                if (generatorTarget.kind === 'field') {
                  patchField(generatorTarget.id, { value });
                  setFieldRevealSignals((prev) => ({ ...prev, [generatorTarget.id]: (prev[generatorTarget.id] ?? 0) + 1 }));
                } else if (kind === 'username') {
                  updateBody({ username: value });
                } else {
                  updateBody({ password: value });
                  setShowPassword(true);
                }
                setGeneratorTarget(null);
              }}
              onClose={() => setGeneratorTarget(null)}
            />
          )}
        </div>

        {/* Extra websites (shown when present) */}
        {!websitesLast && extras.extraUrls.length > 0 && (
          <div>
            <FieldLabel icon={<Globe />}>{t('loginForm.websiteLabel')}</FieldLabel>
            {extraWebsites}
          </div>
        )}

        {/* Authenticator key (TOTP) - shown when open or populated */}
        {(showTotp || Boolean(data.totp.trim())) && (
          <div>
            <FieldLabel icon={<Shield />}>{t('loginForm.totpLabel')}</FieldLabel>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={data.totp}
                onChange={(e) => { updateBody({ totp: e.target.value }); if (qrUploadError) setQrUploadError(''); }}
                onPaste={(e) => {
                  if (locked) return;
                  const items = e.clipboardData?.items;
                  if (!items) return;
                  for (const item of Array.from(items)) {
                    if (item.type.startsWith('image/')) {
                      const file = item.getAsFile();
                      if (file) {
                        e.preventDefault();
                        void handleTotpQrFile(file);
                        return;
                      }
                    }
                  }
                }}
                placeholder={t('loginForm.totpPlaceholder')}
                disabled={locked}
                autoComplete="off"
                {...NO_TEXT_ASSIST}
                className={`${fieldClass} font-mono`}
              />
              <VaultFieldAction kind="copy"
                onClick={() => copy(data.totp, 'totp', { secret: true })}
                active={copied === 'totp'}
                title={t('loginForm.copyTotp')}
              />
            </div>
            {!locked && (
              <ButtonRow className="mt-2">
                <Button
                  icon={<Upload aria-hidden="true" className="text-accent" />}
                  onClick={() => qrFileInputRef.current?.click()}
                  disabled={readingQrImage}
                >
                  {readingQrImage ? t('qrScanner.readingImage') : t('importPhrase.uploadQr')}
                </Button>
                <Button
                  icon={<Scan aria-hidden="true" className="text-accent" />}
                  onClick={() => setScanningTotp(true)}
                >
                  {t('importPhrase.scanQr')}
                </Button>
              </ButtonRow>
            )}
            <input
              ref={qrFileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handleTotpQrFile(file);
              }}
            />
            {qrUploadError && (
              <p role="alert" className="mt-1 text-meta text-danger">{qrUploadError}</p>
            )}
            {data.totp.trim() && !totpParams && (
              <p className="mt-1 text-meta text-warning">{t('loginForm.totpInvalid')}</p>
            )}
            {totpParams && totpCode && totpSecondsLeft !== null && (
              <p className="mt-1 text-meta text-pn-muted flex items-center gap-1.5">
                <span dir="ltr" className="font-mono text-pn-soft tabular-nums" /* rtl-ok: generated digits, must not reorder */>
                  {groupTotpCode(totpCode)}
                </span>
                <span className="tabular-nums">· {t('loginForm.totpExpiresIn', { seconds: totpSecondsLeft })}</span>
              </p>
            )}
            {scanningTotp && (
              <Suspense fallback={null}>
                <QrScannerModalLazy
                  mode="totp"
                  allowBareSecret
                  onScanned={handleTotpScanned}
                  onClose={() => setScanningTotp(false)}
                />
              </Suspense>
            )}
            {pendingTotpReplace && (
              <ConfirmModal
                title={t('loginForm.replaceTotpTitle')}
                confirmLabel={t('loginForm.replaceTotpAction')}
                onConfirm={() => {
                  applyScannedTotp(pendingTotpReplace);
                  setPendingTotpReplace(null);
                }}
                onClose={() => setPendingTotpReplace(null)}
              >
                {t('loginForm.replaceTotpBody')}
              </ConfirmModal>
            )}
          </div>
        )}

        {/* Site passkeys - shown only when present */}
        {data.passkeys.length > 0 && (
          <SitePasskeyFields
            passkeys={data.passkeys}
            locked={locked}
            onRemove={(credentialId) => updateBody({ passkeys: data.passkeys.filter((p) => p.credentialId !== credentialId) })}
          />
        )}

        {websitesLast && (
          <div>
            {website}
            {extras.extraUrls.length > 0 && <div className="mt-1.5">{extraWebsites}</div>}
          </div>
        )}

        {/* Custom fields - shown when open or populated */}
        {(showFields || extras.fields.length > 0) && (
          <div>
            <FieldLabel icon={<Tag />}>{t('loginForm.customFieldsLabel')}</FieldLabel>
            <CustomFieldList
              fields={extras.fields}
              types={LOGIN_FIELD_TYPES}
              locked={locked}
              noTextAssist
              onChange={setFields}
              onGenerate={(f) => setGeneratorTarget({
                kind: 'field',
                id: f.id,
                initialMode: f.type === 'question' && proUnlocked(isPro) ? 'passphrase' : 'password',
              })}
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
                onClick={() => setFields([...extras.fields, newLoginField('text')])}
              >
                {t('shell:contacts.addField')}
              </DashedAddButton>
            )}
            {extras.fields.some((f) => f.type === 'text' || f.type === 'date') && (
              <p className="mt-1 text-meta text-pn-muted">{t('loginForm.textFieldSearchable')}</p>
            )}
          </div>
        )}

        {/* Optional expiration date and reminder */}
        {onExpiryDayChange && onExpiryAlertsChange && (showExpiry || Boolean(expiryDay)) && (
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

        {/* Notes - compact rows={3} when open or populated */}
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
        {/* The view's Password strength section, under Save so the form keeps its
            shape, and live while the password is typed. */}
        <PasswordHealth password={data.password} username={data.username} url={data.url} revealed={showPassword} />
      </div>
    </div>
  );
}

/**
 * A login's site passkeys in the form: the site, the account and the day each
 * was added, and Remove behind a confirm. Never the key, never a copy button.
 * The app cannot make a site passkey; the line under the rows says who does.
 */
function SitePasskeyFields({ passkeys, locked, onRemove }: {
  passkeys: SitePasskey[];
  locked: boolean;
  onRemove: (credentialId: string) => void;
}) {
  const { t } = useTranslation('notes');
  const [confirming, setConfirming] = useState<SitePasskey | null>(null);
  return (
    <div>
      <div className="space-y-2">
        {passkeys.map((p) => (
          <div key={p.credentialId}>
            <FieldLabel icon={<Fingerprint />}>{t('vaultPasskey.forSite', { rpId: p.rpId })}</FieldLabel>
            <div className="flex gap-1.5">
              <div className={`${FIELD_CLASS} min-w-0`} data-passkey-row="">
                <span className="block truncate" dir="auto">{p.userName || p.displayName}</span>
                <span className="block text-meta text-pn-muted">{t('security:twoFactor.addedOn', { date: formatInstant(p.created, 'date') })}</span>
              </div>
              {!locked && (
                <HoverLabel label={t('common:actions.remove')} position="start">
                  <button type="button" onClick={() => setConfirming(p)} aria-label={`${t('common:actions.remove')} ${t('vaultPasskey.forSite', { rpId: p.rpId })}`} className={FIELD_BUTTON}>
                    <Trash />
                  </button>
                </HoverLabel>
              )}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-1 text-meta text-pn-muted">{t('vaultPasskey.savedByExtension')}</p>
      {confirming && (
        <ConfirmModal
          title={t('vaultPasskey.removeTitle', { rpId: confirming.rpId })}
          confirmLabel={t('common:actions.remove')}
          onConfirm={() => onRemove(confirming.credentialId)}
          onClose={() => setConfirming(null)}
        >
          {t('vaultPasskey.removeBody', { rpId: confirming.rpId })}
        </ConfirmModal>
      )}
    </div>
  );
}
