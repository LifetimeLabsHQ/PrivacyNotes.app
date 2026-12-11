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
  NotePencil,
  Paperclip,
  QrCode,
  Shield,
  Tag,
  TextAa,
  WifiHigh,
} from './icons';
import { hasPin } from './pin';
import { useCopyToClipboard, type CopyFn } from './clipboard';
import type { LocalNote } from './db';
import { DETAIL_COLUMN, DetailCopyAction, DetailHero, DetailNotes, DetailRow, DetailTile } from './detailPane';
import { CustomFieldRow, RevealAction } from './CustomFields';
import { CustomFieldList } from './CustomFieldEditor';
import { FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from './formFields';
import { MASKED_SECRET, PasswordField, PasswordText } from './PasswordText';
import { NotesField } from './NotesField';
import { PasswordGeneratorModal } from './PasswordGenerator';
import { VaultAddBar, type VaultAddChip } from './VaultAddBar';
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
import { Badge, Button, ButtonRow, Checkbox, DashedAddButton, Kbd, Modal, PinProtectToggle, Select } from './ui';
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
  pinProtected: boolean;
  onTitleChange: (id: string, title: string) => void;
  onBodyChange: (id: string, body: string) => void;
  onPinProtectedChange: (id: string, value: boolean) => void;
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
  pinProtected,
  onTitleChange,
  onBodyChange,
  onPinProtectedChange,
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
  const pinConfigured = hasPin();
  const [showPassword, setShowPassword] = useState(false);
  const [generatorTarget, setGeneratorTarget] = useState<
    | { kind: 'password' }
    | { kind: 'field'; id: string }
    | null
  >(null);
  const [fieldRevealSignals, setFieldRevealSignals] = useState<Record<string, number>>({});

  // Progressive disclosure for empty optional sections; populated sections auto-open.
  const [showFields, setShowFields] = useState(fields.length > 0);
  const [showExpiry, setShowExpiry] = useState(Boolean(expiryDay));
  const [showNotes, setShowNotes] = useState(Boolean(data.notes));
  const [showFiles, setShowFiles] = useState(() => vaultFiles(body).length > 0);

  useEffect(() => {
    setShowFields(fields.length > 0);
    setShowExpiry(Boolean(expiryDay));
    setShowNotes(Boolean(parseWifiBody(body).notes));
    setShowFiles(vaultFiles(body).length > 0);
    // Reset only when switching to another note.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  useEffect(() => {
    if (fields.length > 0) setShowFields(true);
  }, [fields.length]);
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
  if (onExpiryDayChange && !showExpiry && !expiryDay) {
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
    <div className="flex-1 overflow-y-auto p-6">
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
                value={data.password}
                onChange={(e) => updateBody({ password: e.target.value })}
                revealed={showPassword}
                disabled={locked}
                placeholder={t('auth:loginForm.passwordPlaceholder')}
                fieldClass={FIELD_CLASS}
              />
              <VaultFieldAction
                kind="reveal"
                active={showPassword}
                title={showPassword ? t('auth:loginForm.hidePassword') : t('auth:loginForm.showPassword')}
                onClick={() => setShowPassword((v) => !v)}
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

        {/* Custom fields (shown when open or populated) */}
        {onFieldsChange && (showFields || fields.length > 0) && (
          <div>
            <FieldLabel icon={<Tag />}>{t('auth:loginForm.customFieldsLabel')}</FieldLabel>
            <CustomFieldList
              fields={fields}
              types={WIFI_FIELD_TYPES}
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

        {/* Files (shown when open or populated) */}
        {files && (showFiles || hasFiles) && files}

        {/* Progressive disclosure + Add chips for remaining empty optional sections */}
        <VaultAddBar chips={addChips} disabled={locked} />

        {/* PIN protection */}
        <PinProtectToggle
          checked={pinProtected}
          pinConfigured={pinConfigured}
          onChange={(v) => onPinProtectedChange(noteId, v)}
        />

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
  const [qrVisible, setQrVisible] = useState(true);
  const [enlarged, setEnlarged] = useState(false);
  const [saveError, setSaveError] = useState('');
  const qrWrapRef = useRef<HTMLDivElement>(null);
  const modalQrRef = useRef<HTMLDivElement>(null);

  useSecretOnScreen((qrVisible || enlarged) && hasPassword);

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
              <div
                ref={qrWrapRef}
                className={`inline-flex transition ${qrVisible ? '' : 'blur-md opacity-25 select-none'}`}
              >
                <QRCodeCanvas value={payload} size={112} level="M" marginSize={2} />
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

      {enlarged && (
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

        {wifiExtrasOf(note.trackers).fields.map((f) => (
          <CustomFieldRow
            key={f.id}
            field={f}
            copy={copy}
            copied={copied}
            peek={peek}
            peekKeys={peekKeys}
            onLargeView={onLargeView}
          />
        ))}
      </div>

      {/* Join Wi-Fi QR card (works on web, desktop, and mobile) */}
      {qrPayload && (
        <WifiQrCard
          ssid={data.ssid}
          security={data.security}
          hasPassword={Boolean(data.password)}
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

      {data.notes && <DetailNotes heading={t('common:cardForm.notes')} markdown>{data.notes}</DetailNotes>}
      {files}
    </div>
  );
}
