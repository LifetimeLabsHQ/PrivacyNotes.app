import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowSquareOut,
  Calendar,
  Check,
  Copy,
  Globe,
  NotePencil,
  Paperclip,
  Tag,
  TextAa,
} from './icons';
import { useCopyToClipboard, type CopyFn } from './clipboard';
import type { LocalNote } from './db';
import {
  DETAIL_COLUMN,
  DetailAction,
  DetailCopyAction,
  DetailHero,
  DetailLink,
  DetailRow,
  DetailTile,
} from './detailPane';
import { CustomFieldRow, NotesThenFields } from './CustomFields';
import { CustomItemFields, PresetPickerButton } from './CustomItemFields';
import { FIELD_BUTTON, FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST, VAULT_MAX } from './formFields';
import { HoverLabel } from './HoverLabel';
import { NotesField } from './NotesField';
import { PasswordGeneratorModal } from './PasswordGenerator';
import { VaultAddBar, type VaultAddChip } from './VaultAddBar';
import { VaultExpiryBadge } from './VaultExpiryBadge';
import { VaultExpiryFields } from './VaultExpiryFields';
import { effectiveDateOrder, formatDay, toLocalIso, useDateFormatKey } from './intlFormat';
import { intlLocale } from './languages';
import { useWeekStart } from './MonthGrid';
import { customExtrasOf, newLoginField, type LoginField } from './loginExtras';
import { openExternal } from './openExternal';
import type { UpgradeTrigger } from './UpgradeModal';
import { vaultFiles } from './vaultBody';
import { vaultExpiryDay, vaultExpiryStatus, type VaultDayAlert } from './vaultExpiry';
import {
  parseCustomBody,
  serializeCustomBody,
  vendorWebHref,
  type CustomData,
} from './customBody';
import {
  customPresetById,
  visibleCustomFields,
  singleLicenseKeyField,
} from './customPresets';
import { customPresetGlyph } from './customPresetIcons';
import { Button, ButtonRow } from './ui';
import { VaultFieldAction } from './ui/VaultFieldAction';
import { VaultFormActions } from './ui/VaultFormActions';
import { shownUrl } from './vaultItem/viewParts';

const CUSTOM_FIELD_TYPES = ['hidden', 'text', 'date'] as const;

interface CustomFormProps {
  presetSlot: HTMLElement | null;
  noteId: string;
  body: string;
  locked: boolean;
  pinControl: ReactNode;
  onBodyChange: (id: string, body: string) => void;
  onSave: () => void;
  onCancel: () => void;
  isNew: boolean;
  saveError?: string;
  fields: LoginField[];
  onFieldsChange: (fields: LoginField[]) => void;
  expiryDay?: string | null;
  expiryAlerts?: VaultDayAlert[];
  defaultVaultAlert?: VaultDayAlert | null;
  isPro?: boolean | null;
  onOpenUpgrade?: (trigger: UpgradeTrigger) => void;
  onExpiryDayChange?: (day: string | null) => void;
  onExpiryAlertsChange?: (alerts: VaultDayAlert[] | undefined) => void;
  files?: ReactNode;
}

export function CustomForm({
  presetSlot,
  noteId,
  body,
  locked,
  pinControl,
  onBodyChange,
  onSave,
  onCancel,
  isNew,
  saveError,
  fields,
  onFieldsChange,
  expiryDay = null,
  expiryAlerts,
  defaultVaultAlert = null,
  isPro = null,
  onOpenUpgrade,
  onExpiryDayChange,
  onExpiryAlertsChange,
  files,
}: CustomFormProps) {
  const { t } = useTranslation(['common', 'auth', 'shell', 'security', 'notes']);
  useDateFormatKey();
  const weekStart = useWeekStart();
  const data = parseCustomBody(body);
  const presetDef = customPresetById(data.preset);
  const { copy, copied } = useCopyToClipboard();
  const [generatorField, setGeneratorField] = useState<LoginField | null>(null);
  const [fieldRevealSignals, setFieldRevealSignals] = useState<Record<string, number>>({});

  const [showWebsite, setShowWebsite] = useState(Boolean(data.website));
  const [showExpiry, setShowExpiry] = useState(Boolean(expiryDay));
  const [showNotes, setShowNotes] = useState(Boolean(data.notes));
  const [showFiles, setShowFiles] = useState(() => vaultFiles(body).length > 0);

  const initRef = useRef({ body, expiryDay });
  initRef.current = { body, expiryDay };
  useEffect(() => {
    const parsed = parseCustomBody(initRef.current.body);
    setShowWebsite(Boolean(parsed.website));
    setShowExpiry(Boolean(initRef.current.expiryDay));
    setShowNotes(Boolean(parsed.notes));
    setShowFiles(vaultFiles(initRef.current.body).length > 0);
  }, [noteId]);

  useEffect(() => {
    if (expiryDay) setShowExpiry(true);
  }, [expiryDay]);

  const updateBody = useCallback(
    (patch: Partial<CustomData>) => {
      const next = { ...data, ...patch };
      onBodyChange(noteId, serializeCustomBody(next, body));
    },
    [noteId, data, body, onBodyChange],
  );

  const expiryVisible = showExpiry || Boolean(expiryDay || presetDef?.expiryLabelKey);
  const websiteVisible = showWebsite || Boolean(data.website) || Boolean(presetDef?.hasInitialWebsite);
  const websiteHref = vendorWebHref(data.website);
  const websiteHint = data.website.trim() && !websiteHref ? t('auth:loginForm.urlHint') : null;
  const websiteLabel = presetDef?.websiteLabelKey ? t(presetDef.websiteLabelKey) : t('auth:loginForm.websiteLabel');
  const expiryLabel = presetDef?.expiryLabelKey ? t(presetDef.expiryLabelKey) : t('shell:vaultItem.fieldExpires');
  const hasFiles = vaultFiles(body).length > 0;

  const fieldTypes = useMemo(() => {
    const extra = fields.some((f) => f.type === 'question') ? ['question'] : [];
    return [...CUSTOM_FIELD_TYPES, ...extra];
  }, [fields]);

  const picker = (
    <PresetPickerButton
      inTagRow={!!presetSlot}
      preset={data.preset}
      locked={locked}
      onSelect={(preset) => {
        setFieldRevealSignals({});
        updateBody({ preset });
      }}
    />
  );
  const addChips: VaultAddChip[] = [
    {
      key: 'field',
      label: t('shell:repeat.custom'),
      icon: <Tag />,
      onAdd: () => onFieldsChange([...fields, newLoginField('hidden')]),
    },
  ];
  if (!websiteVisible) {
    addChips.push({
      key: 'website',
      label: t('auth:loginForm.websiteLabel'),
      icon: <Globe />,
      onAdd: () => setShowWebsite(true),
    });
  }
  if (onExpiryDayChange && onExpiryAlertsChange && !expiryVisible) {
    addChips.push({
      key: 'expiry',
      label: expiryLabel,
      icon: <Calendar />,
      onAdd: () => setShowExpiry(true),
    });
  }
  if (!showNotes && !data.notes) {
    addChips.push({
      key: 'notes',
      label: t('notes:newMenu.note'),
      icon: <NotePencil />,
      onAdd: () => setShowNotes(true),
    });
  }
  if (files && !showFiles && !hasFiles) {
    addChips.push({
      key: 'files',
      label: t('shell:fileTypes.file'),
      icon: <Paperclip />,
      onAdd: () => setShowFiles(true),
    });
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4">
      <div className="space-y-4">
        {presetSlot ? createPortal(picker, presetSlot) : <div className="flex items-center">{picker}</div>}

        <CustomItemFields
          preset={data.preset}
          fields={fields}
          types={fieldTypes}
          locked={locked}
          noTextAssist
          nameMax={VAULT_MAX.fieldName}
          valueMax={VAULT_MAX.fieldValue}
          keyMax={VAULT_MAX.key}
          onChange={onFieldsChange}
          onGenerate={setGeneratorField}
          revealSignals={fieldRevealSignals}
          copy={copy}
          copied={copied}
          dateOrder={effectiveDateOrder()}
          dateLocaleTag={intlLocale()}
          formatDate={(d) => formatDay(d, 'date')}
          weekStart={weekStart}
        >
          {/* Website (immediately visible on software-license; behind + Website chip on others) */}
          {websiteVisible && (
            <div>
              <FieldLabel icon={<Globe />} htmlFor="pn-custom-website">{websiteLabel}</FieldLabel>
              <div className="flex gap-1.5">
                <input
                  id="pn-custom-website"
                  type="url"
                  value={data.website}
                  onChange={(e) => updateBody({ website: e.target.value })}
                  placeholder="https://example.com"
                  disabled={locked}
                  maxLength={Math.max(VAULT_MAX.url, data.website.length)}
                  autoComplete="off"
                  {...NO_TEXT_ASSIST}
                  className={FIELD_CLASS}
                />
                {websiteHref && (
                  <HoverLabel label={t('shell:contacts.open')} position="above">
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => openExternal(websiteHref, { browser: true })}
                      aria-label={t('shell:contacts.open')}
                      className={FIELD_BUTTON}
                    >
                      <ArrowSquareOut aria-hidden="true" />
                    </button>
                  </HoverLabel>
                )}
                <VaultFieldAction
                  kind="copy"
                  disabled={!data.website.trim()}
                  position="above-end"
                  onClick={() => copy(data.website, 'website')}
                  active={copied === 'website'}
                  title={t('shell:contextMenu.copyBookmarkUrl')}
                />
              </div>
              {websiteHint && <p className="mt-1 text-meta text-warning">{websiteHint}</p>}
            </div>
          )}

          {/* Expiration date and reminder */}
          {onExpiryDayChange && onExpiryAlertsChange && onOpenUpgrade && expiryVisible && (
            <VaultExpiryFields
              paired
              label={expiryLabel}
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
        </CustomItemFields>

        {/* Notes */}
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

        {/* Files */}
        {files && (showFiles || hasFiles) && files}

        {/* Progressive-disclosure add chips */}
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

      {generatorField && (
        <PasswordGeneratorModal
          isPro={isPro}
          initialMode="password"
          tabs="all"
          onOpenUpgrade={() => onOpenUpgrade?.('passphrase')}
          onGenerate={(val) => {
            const { id } = generatorField;
            const next = { ...generatorField, value: val };
            onFieldsChange(fields.some((f) => f.id === id)
              ? fields.map((f) => f.id === id ? next : f)
              : [...fields, next]);
            setFieldRevealSignals((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
            setGeneratorField(null);
          }}
          onClose={() => setGeneratorField(null)}
        />
      )}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Custom Item Read View (lazy-loaded with CustomForm)
 * ──────────────────────────────────────────────────────────────── */

export function CustomViewBody({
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
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation(['shell', 'common', 'auth']);
  const data = parseCustomBody(note.body);
  const presetDef = customPresetById(data.preset);
  const PresetIcon = customPresetGlyph(data.preset);
  const fields = customExtrasOf(note.trackers).fields;
  const { primary, details, extra } = visibleCustomFields(data.preset, fields);
  const rowProps = { copy, copied, peek, peekKeys, onLargeView };
  const renderField = (field: LoginField) => <CustomFieldRow key={field.id} field={field} {...rowProps} />;
  const licenseKey = singleLicenseKeyField(data.preset, fields);
  const websiteHref = vendorWebHref(data.website);
  const websiteLabel = presetDef?.websiteLabelKey ? t(presetDef.websiteLabelKey) : t('shell:vaultItem.fieldUrl');
  const expiryLabel = presetDef?.expiryLabelKey ? t(presetDef.expiryLabelKey) : t('shell:vaultItem.fieldExpires');
  const expiryDay = vaultExpiryDay(note);
  const expiryStatus = expiryDay ? vaultExpiryStatus(expiryDay, toLocalIso(new Date())) : null;
  const copyTip = (id: string) => (copied === id ? t('shell:vaultItem.copied') : t('common:actions.copy'));

  return (
    <div className={`flex-1 overflow-y-auto p-6 ${DETAIL_COLUMN}`}>
      <DetailHero
        tile={<DetailTile><PresetIcon size={24} /></DetailTile>}
        title={note.title || t('shell:vaultItem.untitledCustom')}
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

      {licenseKey && (
        <ButtonRow className="mt-3">
          <Button
            variant="secondary"
            icon={copied === 'licenseKey' ? <Check className="text-success" aria-hidden="true" /> : <Copy aria-hidden="true" />}
            onClick={() => copy(licenseKey.value, 'licenseKey', { secret: true })}
            className="w-full"
          >
            {copied === 'licenseKey' ? t('shell:vaultItem.copied') : t('common:customForm.copyLicenseKey')}
          </Button>
          <Button
            variant="secondary"
            icon={<TextAa aria-hidden="true" />}
            onClick={() => onLargeView(licenseKey.label || t('auth:loginForm.licenseKeyField'), licenseKey.value)}
            className="w-full"
          >
            <span>{t('shell:vaultItem.largeType')}</span>
          </Button>
        </ButtonRow>
      )}

      {(primary.length > 0 || details.length > 0 || data.website || expiryDay) && (
        <div className="mt-3">
          {primary.map(renderField)}

          {data.website && (
            <DetailRow
              label={websiteLabel}
              icon={<Globe />}
              actions={
                <>
                  {websiteHref && (
                    <DetailAction
                      label={t('shell:contacts.open')}
                      onClick={() => openExternal(websiteHref, { browser: true })}
                    >
                      <ArrowSquareOut />
                    </DetailAction>
                  )}
                  <DetailCopyAction
                    value={data.website}
                    id="website"
                    copied={copied}
                    onCopy={copy}
                    label={copyTip('website')}
                  />
                </>
              }
            >
              {websiteHref ? (
                <DetailLink href={websiteHref}>{shownUrl(data.website)}</DetailLink>
              ) : (
                <span dir="ltr" className="font-mono text-small break-all">{data.website}</span>
              )}
            </DetailRow>
          )}

          {expiryDay && (
            <DetailRow label={expiryLabel} icon={<Calendar />}>
              <span className="inline-flex flex-wrap items-center gap-2">
                <span>{formatDay(expiryDay, 'date')}</span>
                <VaultExpiryBadge status={expiryStatus} />
                {expiryAlertNote}
              </span>
            </DetailRow>
          )}
          {details.map(renderField)}
        </div>
      )}

      <NotesThenFields notes={data.notes} fields={extra} {...rowProps} />

      {files}
    </div>
  );
}
