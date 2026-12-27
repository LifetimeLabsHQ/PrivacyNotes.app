import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { QRCodeCanvas } from 'qrcode.react';
import {
  ArrowsOutSimple,
  Calendar,
  Check,
  Copy,
  Download,
  Eye,
  EyeSlash,
  Lock,
  QrCode,
  Shield,
  Tag,
  TextAa,
  WifiHigh,
} from './icons';
import { useCopyToClipboard, type CopyFn } from './clipboard';
import type { LocalNote } from './db';
import { DETAIL_COLUMN, DetailCopyAction, DetailHero, DetailRow, DetailTile } from './detailPane';
import { NotesThenFields, RevealAction } from './CustomFields';
import { CustomFieldList } from './CustomFieldEditor';
import { FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST, VAULT_MAX } from './formFields';
import { MASKED_SECRET, PasswordField, PasswordText, usePasswordReveal } from './PasswordText';
import { NotesField } from './NotesField';
import { PasswordGeneratorModal } from './PasswordGenerator';
import { VaultAddBar, vaultSectionChips } from './VaultAddBar';
import { VaultExpiryBadge } from './VaultExpiryBadge';
import { VaultExpiryFields } from './VaultExpiryFields';
import { effectiveDateOrder, formatDay, toLocalIso, useDateFormatKey } from './intlFormat';
import { intlLocale } from './languages';
import { useWeekStart } from './MonthGrid';
import { newLoginField, wifiExtrasOf, type LoginField } from './loginExtras';
import { useSecretOnScreen } from './privacyScreen';
import type { UpgradeTrigger } from './UpgradeModal';
import { vaultFiles } from './vaultBody';
import { vaultExpiryDay, vaultExpiryStatus, type VaultDayAlert } from './vaultExpiry';
import {
  WIFI_SECURITY_OPTIONS,
  buildWifiQrPayload,
  parseWifiBody,
  serializeWifiBody,
  type WifiData,
  type WifiSecurity,
} from './wifiBody';
import { Badge, Button, ButtonRow, Checkbox, DashedAddButton, Kbd, Modal, Select } from './ui';
import { VaultFieldAction } from './ui/VaultFieldAction';
import { VaultFormActions } from './ui/VaultFormActions';
import { saveBlob, saveFailureText } from './saveFile';

const WIFI_FIELD_TYPES = ['text', 'date', 'hidden'] as const;
const NO_WIFI_FIELDS: LoginField[] = [];

function securityLabel(security: WifiSecurity, t: (key: string) => string): string {
  return security === 'none' ? t('common:wifiForm.securityNone') : security;
}

interface WifiFormProps {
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
  fields?: LoginField[];
  onFieldsChange?: (fields: LoginField[]) => void;
  expiryDay?: string | null;
  expiryAlerts?: VaultDayAlert[];
  defaultVaultAlert?: VaultDayAlert | null;
  isPro?: boolean | null;
  onOpenUpgrade?: (trigger: UpgradeTrigger) => void;
  onExpiryDayChange?: (day: string | null) => void;
  onExpiryAlertsChange?: (alerts: VaultDayAlert[] | undefined) => void;
  files?: ReactNode;
}

export function WifiForm({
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
  fields = NO_WIFI_FIELDS,
  onFieldsChange,
  expiryDay = null,
  expiryAlerts,
  defaultVaultAlert = null,
  isPro = null,
  onOpenUpgrade,
  onExpiryDayChange,
  onExpiryAlertsChange,
  files,
}: WifiFormProps) {
  const { t } = useTranslation(['common', 'auth', 'shell']);
  useDateFormatKey();
  const weekStart = useWeekStart();
  const data = parseWifiBody(body);
  const { copy, copied } = useCopyToClipboard();
  const [showPassword, setShowPassword, passwordRef] = usePasswordReveal();
  const [generatorTarget, setGeneratorTarget] = useState<
    | { kind: 'password' }
    | { kind: 'field'; id: string }
    | null
  >(null);
  const [fieldRevealSignals, setFieldRevealSignals] = useState<Record<string, number>>({});

  // Progressive disclosure for empty optional sections; populated sections auto-open.
  const [showExpiry, setShowExpiry] = useState(Boolean(expiryDay));
  const [showNotes, setShowNotes] = useState(Boolean(data.notes));
  const [showFiles, setShowFiles] = useState(() => vaultFiles(body).length > 0);

  useEffect(() => {
    setShowExpiry(Boolean(expiryDay));
    setShowNotes(Boolean(parseWifiBody(body).notes));
    setShowFiles(vaultFiles(body).length > 0);
    // Reset only when switching to another note.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  useEffect(() => {
    if (expiryDay) setShowExpiry(true);
  }, [expiryDay]);

  const updateBody = useCallback(
    (patch: Partial<WifiData>) => {
      const next = { ...data, ...patch };
      onBodyChange(noteId, serializeWifiBody(next, body));
    },
    [noteId, data, body, onBodyChange],
  );

  const lastAutoTitleRef = useRef(data.ssid.trim());
  useEffect(() => {
    lastAutoTitleRef.current = parseWifiBody(body).ssid.trim();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  const handleSsidBlur = useCallback(() => {
    const derived = data.ssid.trim();
    if (!derived) return;
    const cur = title.trim();
    if (!cur || cur === lastAutoTitleRef.current) {
      if (derived !== title) onTitleChange(noteId, derived);
      lastAutoTitleRef.current = derived;
    }
  }, [data.ssid, title, noteId, onTitleChange]);

  const hasFiles = vaultFiles(body).length > 0;
  const addChips = vaultSectionChips(t, {
    field: onFieldsChange && fields.length === 0 ? () => onFieldsChange([...fields, newLoginField('text')]) : undefined,
    expiry: onExpiryDayChange && !showExpiry && !expiryDay ? () => setShowExpiry(true) : undefined,
    notes: !showNotes && !data.notes ? () => setShowNotes(true) : undefined,
    files: files && !showFiles && !hasFiles ? () => setShowFiles(true) : undefined,
  });

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
      <div className="space-y-4">
        {/* SSID + Security paired on desktop, stacked on phones */}
        <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_11rem] gap-3">
          <div>
            <FieldLabel icon={<WifiHigh />}>{t('common:wifiForm.ssid')}</FieldLabel>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={data.ssid}
                onChange={(e) => updateBody({ ssid: e.target.value })}
                onBlur={handleSsidBlur}
                placeholder={t('common:wifiForm.ssidPlaceholder')}
                disabled={locked}
                maxLength={VAULT_MAX.value}
                autoComplete="off"
                {...NO_TEXT_ASSIST}
                dir="auto"
                className={FIELD_CLASS}
              />
              {data.ssid && (
                <VaultFieldAction
                  kind="copy"
                  onClick={() => copy(data.ssid, 'ssid')}
                  active={copied === 'ssid'}
                  title={t('common:wifiForm.copySsid')}
                />
              )}
            </div>
          </div>
          <div>
            <FieldLabel icon={<Shield />}>{t('common:wifiForm.security')}</FieldLabel>
            <Select
              value={data.security}
              onChange={(e) => updateBody({ security: e.target.value as WifiSecurity })}
              disabled={locked}
              aria-label={t('common:wifiForm.security')}
              className="w-full"
            >
              {WIFI_SECURITY_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {securityLabel(opt, t)}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {/* Password */}
        {data.security === 'none' ? (
          <p className="text-meta text-pn-muted">{t('common:wifiForm.openHint')}</p>
        ) : (
          <div>
            <FieldLabel icon={<Lock />}>{t('auth:loginForm.passwordLabel')}</FieldLabel>
            <div className="flex gap-1.5">
              <PasswordField
                inputRef={passwordRef}
                value={data.password}
                onChange={(e) => updateBody({ password: e.target.value })}
                revealed={showPassword}
                disabled={locked}
                maxLength={VAULT_MAX.secret}
                placeholder={t('auth:loginForm.passwordPlaceholder')}
                fieldClass={FIELD_CLASS}
              />
              <VaultFieldAction
                kind="reveal"
                active={showPassword}
                title={showPassword ? t('auth:loginForm.hidePassword') : t('auth:loginForm.showPassword')}
                onClick={() => setShowPassword(!showPassword)}
              />
              {!locked && (
                <VaultFieldAction
                  kind="generate"
                  title={t('auth:loginForm.generatePassword')}
                  onClick={() => setGeneratorTarget({ kind: 'password' })}
                />
              )}
              {data.password && (
                <VaultFieldAction
                  kind="copy"
                  onClick={() => copy(data.password, 'password', { secret: true })}
                  active={copied === 'password'}
                  title={t('auth:loginForm.copyPassword')}
                />
              )}
            </div>
          </div>
        )}

        {/* Hidden network */}
        <Checkbox
          label={t('common:wifiForm.hidden')}
          checked={data.hidden}
          onChange={(e) => updateBody({ hidden: e.target.checked })}
          disabled={locked}
        />

        {/* Expiration date (shown when open or populated) */}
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
            placeholder={t('common:wifiForm.notesPlaceholder')}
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
              types={WIFI_FIELD_TYPES}
              locked={locked}
              noTextAssist
              nameMax={VAULT_MAX.fieldName}
              valueMax={VAULT_MAX.fieldValue}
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

        {/* Files (shown when open or populated) */}
        {files && (showFiles || hasFiles) && files}

        {/* Progressive disclosure + Add chips for remaining empty optional sections */}
        <VaultAddBar chips={addChips} disabled={locked} />

        {pinControl}

        <VaultFormActions
          locked={locked}
          isNew={isNew}
          saveError={saveError}
          onSave={onSave}
          onCancel={onCancel}
        />
      </div>

      {generatorTarget && (
        <PasswordGeneratorModal
          isPro={isPro}
          initialMode="password"
          tabs={generatorTarget.kind === 'password' ? 'secret' : 'all'}
          onOpenUpgrade={() => onOpenUpgrade?.('passphrase')}
          onGenerate={(val) => {
            if (generatorTarget.kind === 'password') {
              updateBody({ password: val });
              setShowPassword(true);
            } else if (onFieldsChange) {
              onFieldsChange(fields.map((f) => (f.id === generatorTarget.id ? { ...f, value: val } : f)));
              setFieldRevealSignals((prev) => ({ ...prev, [generatorTarget.id]: (prev[generatorTarget.id] ?? 0) + 1 }));
            }
            setGeneratorTarget(null);
          }}
          onClose={() => setGeneratorTarget(null)}
        />
      )}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Wi-Fi Join QR card + enlarge modal (lazy-loaded with WifiForm)
 * ──────────────────────────────────────────────────────────────── */

function WifiQrCard({
  ssid,
  security,
  hasPassword,
  payload,
}: {
  ssid: string;
  security: WifiSecurity;
  hasPassword: boolean;
  payload: string;
}) {
  const { t } = useTranslation(['common', 'shell']);
  const [qrVisible, setQrVisible] = useState(!hasPassword);
  const [enlarged, setEnlarged] = useState(false);
  const [saveError, setSaveError] = useState('');
  const qrWrapRef = useRef<HTMLDivElement>(null);
  const modalQrRef = useRef<HTMLDivElement>(null);

  useSecretOnScreen(qrVisible && hasPassword);

  const savePng = useCallback(async () => {
    setSaveError('');
    const host = enlarged ? modalQrRef.current : qrWrapRef.current;
    const canvas = host?.querySelector('canvas');
    if (!canvas) {
      setSaveError(t('media:attachment.downloadFailed'));
      return;
    }
    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((b) => resolve(b), 'image/png');
      } catch {
        resolve(null);
      }
    });
    if (!blob) {
      setSaveError(t('media:attachment.downloadFailed'));
      return;
    }
    const slug = ssid.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'wifi';
    const res = await saveBlob(blob, `${slug}-wifi-qr.png`);
    if (!res.ok && res.reason === 'failed') {
      setSaveError(saveFailureText(res, t('media:attachment.downloadFailed')));
    }
  }, [enlarged, ssid, t]);

  return (
    <>
      <div className="mt-4 rounded-lg border border-divider bg-surface-1/60 p-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="relative self-center sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => (qrVisible ? setEnlarged(true) : setQrVisible(true))}
              aria-label={qrVisible ? t('common:wifiForm.enlargeQr') : t('common:sshKeyForm.show')}
              className="group relative block rounded-md bg-white p-1.5 shadow-xs ring-1 ring-black/5 hover:ring-accent/60 transition cursor-pointer"
            >
              <div ref={qrWrapRef} className="inline-flex size-28">
                {qrVisible && <QRCodeCanvas value={payload} size={112} level="M" marginSize={2} />}
              </div>
              {!qrVisible && (
                <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-md bg-surface-1/75 text-pn font-medium text-small">
                  <Eye aria-hidden="true" />
                  <span>{t('common:sshKeyForm.show')}</span>
                </span>
              )}
            </button>
          </div>
          <div className="flex-1 min-w-0 flex flex-col items-center sm:items-start text-center sm:text-start gap-2.5">
            <div>
              <div className="inline-flex items-center gap-1.5 text-body font-semibold text-pn">
                <QrCode className="shrink-0 text-accent" aria-hidden="true" />
                <span>{t('common:wifiForm.joinQrTitle')}</span>
              </div>
              <p className="mt-0.5 text-small text-pn-muted">{t('common:wifiForm.joinQrHint')}</p>
            </div>
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-center sm:justify-start gap-1.5">
              <Button
                variant="secondary"
                icon={<ArrowsOutSimple aria-hidden="true" />}
                disabled={!qrVisible}
                onClick={() => setEnlarged(true)}
                className="whitespace-nowrap px-2.5 py-1.5 text-small"
              >
                {t('common:wifiForm.enlargeQr')}
              </Button>
              <Button
                variant="secondary"
                icon={qrVisible ? <EyeSlash aria-hidden="true" /> : <Eye aria-hidden="true" />}
                onClick={() => setQrVisible((v) => !v)}
                className="whitespace-nowrap px-2.5 py-1.5 text-small"
              >
                {qrVisible ? t('common:sshKeyForm.hide') : t('common:sshKeyForm.show')}
              </Button>
              <Button
                variant="secondary"
                icon={<Download aria-hidden="true" />}
                disabled={!qrVisible}
                onClick={() => void savePng()}
                className="whitespace-nowrap px-2.5 py-1.5 text-small"
              >
                {t('common:wifiForm.savePng')}
              </Button>
            </div>
            {saveError && <p className="text-meta text-danger" role="alert">{saveError}</p>}
          </div>
        </div>
      </div>

      {enlarged && qrVisible && (
        <Modal
          title={ssid || t('common:wifiForm.joinQrTitle')}
          onClose={() => setEnlarged(false)}
          className="max-w-sm p-6 space-y-4"
        >
          <div className="flex flex-col items-center gap-3.5 text-center">
            <div ref={modalQrRef} className="rounded-lg bg-white p-2.5 shadow-xs ring-1 ring-black/5 inline-flex">
              <QRCodeCanvas value={payload} size={256} level="M" marginSize={3} />
            </div>
            <p className="text-small text-pn-muted">
              {securityLabel(security, t)} · {t('common:wifiForm.joinQrHint')}
            </p>
            <Button
              variant="secondary"
              icon={<Download aria-hidden="true" />}
              onClick={() => void savePng()}
              className="w-full"
            >
              {t('common:wifiForm.savePng')}
            </Button>
            {saveError && <p className="text-meta text-danger" role="alert">{saveError}</p>}
          </div>
        </Modal>
      )}
    </>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Wi-Fi View Body (lazy-loaded with WifiForm)
 * ──────────────────────────────────────────────────────────────── */

export function WifiViewBody({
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
  revealed,
  onToggleReveal,
  onLargeView,
}: {
  note: LocalNote;
  onEdit?: () => void;
  locked: boolean;
  copy: CopyFn;
  copied: string | null;
  badge: ReactNode;
  expiryAlertNote: ReactNode;
  files: ReactNode;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  revealed: boolean;
  onToggleReveal: () => void;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation(['shell', 'common', 'auth']);
  const data = parseWifiBody(note.body);
  const passwordVisible = revealed || peek;
  const expiryDay = vaultExpiryDay(note);
  const expiryStatus = expiryDay ? vaultExpiryStatus(expiryDay, toLocalIso(new Date())) : null;
  const qrPayload = buildWifiQrPayload(data);
  const qrHasPassword = data.security !== 'none' && Boolean(data.password);
  const copyTip = (id: string) => (copied === id ? t('shell:vaultItem.copied') : t('common:actions.copy'));
  const copyAll = () => {
    const lines = [
      data.ssid && `${t('common:wifiForm.ssid')}: ${data.ssid}`,
      data.password && `${t('auth:loginForm.passwordLabel')}: ${data.password}`,
    ].filter(Boolean);
    copy(lines.join('\n'), 'all', { secret: Boolean(data.password) });
  };

  return (
    <div className={`flex-1 overflow-y-auto p-6 ${DETAIL_COLUMN}`}>
      <DetailHero
        tile={<DetailTile><WifiHigh size={24} /></DetailTile>}
        title={data.ssid || note.title || t('shell:vaultItem.untitledWifi')}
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
        {data.ssid && (
          <DetailRow
            label={t('common:wifiForm.ssid')}
            icon={<WifiHigh />}
            actions={
              <DetailCopyAction
                value={data.ssid}
                id="ssid"
                copied={copied}
                onCopy={copy}
                label={copyTip('ssid')}
                keys={showKeyHints ? 'U' : undefined}
              />
            }
          >
            <span className="break-all" dir="auto">{data.ssid}</span>
          </DetailRow>
        )}

        {data.password && (
          <DetailRow
            label={t('auth:loginForm.passwordLabel')}
            icon={<Lock />}
            actions={
              <>
                <RevealAction shown={passwordVisible} keys={peekKeys} onToggle={onToggleReveal} />
                <DetailCopyAction
                  value={data.password}
                  id="password"
                  copied={copied}
                  onCopy={copy}
                  secret
                  label={copyTip('password')}
                  keys={showKeyHints ? 'P' : undefined}
                />
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider break-all">
              {passwordVisible ? <PasswordText value={data.password} /> : MASKED_SECRET}
            </span>
          </DetailRow>
        )}

        <DetailRow label={t('common:wifiForm.security')} icon={<Shield />}>
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span>{securityLabel(data.security, t)}</span>
            {data.hidden && <Badge tone="neutral">{t('common:wifiForm.hidden')}</Badge>}
          </span>
        </DetailRow>

        {expiryDay && (
          <DetailRow label={t('shell:vaultItem.fieldExpires')} icon={<Calendar />}>
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>{formatDay(expiryDay, 'date')}</span>
              <VaultExpiryBadge status={expiryStatus} />
              {expiryAlertNote}
            </span>
          </DetailRow>
        )}

      </div>

      {/* Join Wi-Fi QR card (works on web, desktop, and mobile) */}
      {qrPayload && (
        <WifiQrCard
          key={`${note.id}:${note.updatedAt}:${qrHasPassword}`}
          ssid={data.ssid}
          security={data.security}
          hasPassword={qrHasPassword}
          payload={qrPayload}
        />
      )}

      {/* Bottom action pair: 2-col row when both fit on one line, auto-stacks on narrow/long labels. */}
      {(data.ssid || data.password) && (
        <ButtonRow className="mt-4">
          {data.ssid && data.password && (
            <Button
              variant="secondary"
              icon={copied === 'all' ? <Check className="text-success" aria-hidden="true" /> : <Copy aria-hidden="true" />}
              onClick={copyAll}
              className="w-full"
            >
              {copied === 'all' ? t('shell:vaultItem.copied') : t('shell:vaultItem.copyAll')}
            </Button>
          )}
          {data.password && (
            <Button
              variant="secondary"
              icon={<TextAa aria-hidden="true" />}
              onClick={() => onLargeView(t('auth:loginForm.passwordLabel'), data.password)}
              className="w-full"
            >
              <span>{t('shell:vaultItem.largeType')}</span>
              {showKeyHints && <Kbd>V</Kbd>}
            </Button>
          )}
        </ButtonRow>
      )}

      <NotesThenFields notes={data.notes} fields={wifiExtrasOf(note.trackers).fields} copy={copy} copied={copied} peek={peek} peekKeys={peekKeys} onLargeView={onLargeView} />
      {files}
    </div>
  );
}
