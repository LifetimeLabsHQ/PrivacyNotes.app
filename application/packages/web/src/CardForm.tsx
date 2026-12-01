import { VaultFieldAction } from './ui/VaultFieldAction';
import { VaultFormActions } from './ui/VaultFormActions';
import { DashedAddButton, PinProtectToggle, Select } from './ui';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { hasPin } from './pin';
import { Calendar, CreditCard, Lock, MapPin, Tag, User } from './icons';
import { useCopyToClipboard } from './clipboard';
import { FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from './formFields';
import { NotesField } from './NotesField';
import { PasswordGeneratorModal } from './PasswordGenerator';
import { CustomFieldEditor } from './CustomFieldEditor';
import { newLoginField, type LoginField } from './loginExtras';
import type { UpgradeTrigger } from './UpgradeModal';
import { VaultExpiryAlertField } from './VaultExpiryFields';
import { cardExpiryDayFromParts, type VaultDayAlert } from './vaultExpiry';

const CARD_FIELD_TYPES = ['text', 'hidden'] as const;
const NO_CARD_FIELDS: LoginField[] = [];

export { parseCardBody, serializeCardBody, detectCardNetwork, type CardData } from './cardBody';
import { cardExpiryYear, deriveCardTitle, formatCardNumber, isAutoCardTitle, parseCardBody, serializeCardBody, detectCardNetwork, type CardData } from './cardBody';

/** Max digit length by network: 15 for Amex, 16 for all others. */
function maxDigitsForNetwork(digits: string): number {
  const n2 = Number(digits.slice(0, 2));
  return (n2 === 34 || n2 === 37) ? 15 : 16;
}

/* ────────────────────────────────────────────────────────────────
 * CardForm - the editor replacement for card-type notes.
 * ──────────────────────────────────────────────────────────────── */
interface CardFormProps {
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
  /** Custom fields, buffered with the body draft in trackers.card. */
  fields?: LoginField[];
  onFieldsChange?: (fields: LoginField[]) => void;
  /** Optional per-item expiration reminder override. */
  expiryAlerts?: VaultDayAlert[];
  defaultVaultAlert?: VaultDayAlert | null;
  isPro?: boolean | null;
  onOpenUpgrade?: (trigger: UpgradeTrigger) => void;
  onExpiryAlertsChange?: (alerts: VaultDayAlert[] | undefined) => void;
  /** Optional Files section so attachments can be managed while editing too. */
  files?: ReactNode;
}

export function CardForm({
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
  fields = NO_CARD_FIELDS,
  onFieldsChange,
  expiryAlerts,
  defaultVaultAlert = null,
  isPro = null,
  onOpenUpgrade,
  onExpiryAlertsChange,
  files,
}: CardFormProps) {
  const { t } = useTranslation('common');
  const data = parseCardBody(body);
  const { copy, copied } = useCopyToClipboard();
  // Never memoize this. Settings opens over a mounted form, so a PIN
  // can appear or vanish while the toggle below is on screen, and
  // localStorage fires nothing that would refresh a frozen value.
  const pinConfigured = hasPin();
  const [showNumber, setShowNumber] = useState(false);
  const [numberFocused, setNumberFocused] = useState(false);
  const [showCvv, setShowCvv] = useState(false);
  const [genFieldId, setGenFieldId] = useState<string | null>(null);
  const [fieldRevealSignals, setFieldRevealSignals] = useState<Record<string, number>>({});

  const updateBody = useCallback(
    (patch: Partial<CardData>) => {
      const next = { ...data, ...patch };
      onBodyChange(noteId, serializeCardBody(next, body));
    },
    [noteId, data, body, onBodyChange]
  );

  const lastAutoTitleRef = useRef<string>(deriveCardTitle(data.cardNumber));
  useEffect(() => {
    lastAutoTitleRef.current = deriveCardTitle(parseCardBody(body).cardNumber);
    // Reset only when switching to another card note.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  const syncDerivedTitle = useCallback(
    (cardNumber: string) => {
      const derived = deriveCardTitle(cardNumber);
      if (!derived) return;
      const cur = title.trim();
      if (!cur || cur === lastAutoTitleRef.current || isAutoCardTitle(cur)) {
        if (derived !== title) onTitleChange(noteId, derived);
        lastAutoTitleRef.current = derived;
      }
    },
    [noteId, title, onTitleChange],
  );

  /** Auto-derive title from card number on blur. */
  const handleNumberBlur = useCallback(() => {
    syncDerivedTitle(data.cardNumber);
  }, [syncDerivedTitle, data.cardNumber]);

  /** Soft expired-card hint - informational, not blocking. */
  const isExpired = (() => {
    if (!data.expMonth || !data.expYear) return false;
    const now = new Date();
    const expYearFull = cardExpiryYear(data.expYear);
    if (expYearFull === null) return false;
    const expMonth = Number(data.expMonth);
    // Card expires at end of its expiry month.
    if (expYearFull < now.getFullYear()) return true;
    if (expYearFull === now.getFullYear() && expMonth < now.getMonth() + 1) return true;
    return false;
  })();

  // The select lists two-digit years from this year on. A stored year is
  // shown in that form, and one outside the list (an expired card, a far
  // year) is added, so the field never shows a blank for a card that has one.
  const storedYear = cardExpiryYear(data.expYear);
  const expYearOption = storedYear === null ? data.expYear : String(storedYear).slice(-2);
  const expYearOptions = Array.from({ length: 12 }, (_, i) => String(new Date().getFullYear() + i).slice(-2));
  if (expYearOption && !expYearOptions.includes(expYearOption)) expYearOptions.unshift(expYearOption);

  const fieldClass = FIELD_CLASS;

  const maskedNumber = data.cardNumber.replace(/\D/g, '').length > 4
    ? '•••• '.repeat(Math.floor((data.cardNumber.replace(/\D/g, '').length - 4) / 4)) +
      (data.cardNumber.replace(/\D/g, '').length % 4 > 0 && data.cardNumber.replace(/\D/g, '').length > 4
        ? '•'.repeat((data.cardNumber.replace(/\D/g, '').length - 4) % 4) + ' '
        : '') +
      data.cardNumber.replace(/\D/g, '').slice(-4)
    : data.cardNumber;

  return (
    /* Width comes from VAULT_COLUMN on the VaultItem wrapper. */
    <div className="flex-1 overflow-y-auto p-6">
      <div className="space-y-4">
        {/* Cardholder Name */}
        <div>
          <FieldLabel icon={<User />}>{t('cardForm.cardholderName')}</FieldLabel>
          <input
            type="text"
            value={data.cardholderName}
            onChange={(e) => updateBody({ cardholderName: e.target.value.replace(/[0-9]/g, '') })}
            placeholder={t('cardForm.cardholderPlaceholder')}
            disabled={locked}
            autoComplete="off"
            {...NO_TEXT_ASSIST}
            className={fieldClass}
          />
        </div>

        {/* Card Number */}
        <div>
          <FieldLabel icon={<CreditCard />}>{t('cardForm.cardNumber')}</FieldLabel>
          <div className="flex gap-1.5">
              <input
                type="text"
                value={showNumber || numberFocused ? formatCardNumber(data.cardNumber) : maskedNumber}
                onChange={(e) => {
                  const raw = e.target.value.replace(/\D/g, '');
                  const max = maxDigitsForNetwork(raw);
                  const nextNumber = raw.slice(0, max);
                  updateBody({ cardNumber: nextNumber });
                  syncDerivedTitle(nextNumber);
                }}
                onFocus={() => setNumberFocused(true)}
                onBlur={() => { setNumberFocused(false); handleNumberBlur(); }}
                placeholder={t('cardForm.cardNumberPlaceholder')}
                disabled={locked}
                autoComplete="off"
                {...NO_TEXT_ASSIST}
                inputMode="numeric"
                className={`${fieldClass} font-mono`}
              />
              <VaultFieldAction kind="reveal" active={showNumber} title={showNumber ? t('cardForm.hideNumber') : t('cardForm.showNumber')} onClick={() => setShowNumber(!showNumber)} />
            <VaultFieldAction kind="copy"
              onClick={() => copy(data.cardNumber, 'number', { secret: true })}
              active={copied === 'number'}
              title={t('cardForm.copyCardNumber')}
            />
          </div>
          {data.cardNumber && (() => {
            const digits = data.cardNumber.replace(/\D/g, '');
            const network = detectCardNetwork(data.cardNumber);
            const tooShort = digits.length > 0 && digits.length < 13;
            return (
              <>
                <div className="mt-1 text-small text-pn-muted">
                  {network || t('cardForm.unknownNetwork')}
                </div>
                {tooShort && (
                  <div className="mt-0.5 text-meta text-warning">
                    {t('cardForm.numberTooShort', { count: digits.length, expected: maxDigitsForNetwork(digits) })}
                  </div>
                )}
              </>
            );
          })()}
        </div>

        {/* Expiry + CVV row */}
        <div className="flex gap-3">
          <div className="flex-1">
            <FieldLabel icon={<Calendar />}>{t('cardForm.expiry')}</FieldLabel>
            <div className="flex gap-1.5">
              <Select
                value={data.expMonth}
                onChange={(e) => updateBody({ expMonth: e.target.value })}
                disabled={locked}
                className="w-full"
              >
                <option value="">{t('cardForm.monthPlaceholder')}</option>
                {Array.from({ length: 12 }, (_, i) => {
                  const m = String(i + 1).padStart(2, '0');
                  return <option key={m} value={m}>{m}</option>;
                })}
              </Select>
              <Select
                value={expYearOption}
                onChange={(e) => updateBody({ expYear: e.target.value })}
                disabled={locked}
                className="w-full"
              >
                <option value="">{t('cardForm.yearPlaceholder')}</option>
                {expYearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
              </Select>
            </div>
          </div>
          <div className="w-28">
            <FieldLabel icon={<Lock />}>{t('cardForm.cvv')}</FieldLabel>
            <div className="flex gap-1.5">
              <input
                type={showCvv ? 'text' : 'password'}
                value={data.cvv}
                onChange={(e) => updateBody({ cvv: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                placeholder={t('cardForm.cvvPlaceholder')}
                disabled={locked}
                autoComplete="off"
                {...NO_TEXT_ASSIST}
                inputMode="numeric"
                maxLength={4}
                className={`${fieldClass} font-mono`}
              />
              <VaultFieldAction kind="reveal" active={showCvv} title={showCvv ? t('cardForm.hideCvv') : t('cardForm.showCvv')} onClick={() => setShowCvv(!showCvv)} />
            </div>
          </div>
        </div>

        {isExpired && (
          <p className="text-meta text-warning -mt-2">{t('cardForm.expiredHint')}</p>
        )}

        {onExpiryAlertsChange && onOpenUpgrade && cardExpiryDayFromParts(data.expMonth, data.expYear) !== null && (
          <VaultExpiryAlertField
            alerts={expiryAlerts}
            defaultAlert={defaultVaultAlert}
            locked={locked}
            isPro={isPro}
            onOpenUpgrade={onOpenUpgrade}
            onChange={onExpiryAlertsChange}
          />
        )}

        {/* Billing Zip */}
        <div>
          <FieldLabel icon={<MapPin />}>{t('cardForm.billingZip')}</FieldLabel>
          <input
            type="text"
            value={data.billingZip}
            onChange={(e) => updateBody({ billingZip: e.target.value })}
            placeholder={t('cardForm.billingZipPlaceholder')}
            disabled={locked}
            autoComplete="off"
            {...NO_TEXT_ASSIST}
            className={fieldClass}
          />
        </div>

        {/* Custom fields */}
        {onFieldsChange && (fields.length > 0 || !locked) && (
          <div>
            <FieldLabel icon={<Tag />}>{t('auth:loginForm.customFieldsLabel')}</FieldLabel>
            <div className="space-y-2">
              {fields.map((f) => (
                <CustomFieldEditor
                  key={f.id}
                  field={f}
                  types={CARD_FIELD_TYPES}
                  locked={locked}
                  noTextAssist
                  onChange={(patch) => onFieldsChange(fields.map((x) => (x.id === f.id ? { ...x, ...patch } : x)))}
                  onRemove={() => onFieldsChange(fields.filter((x) => x.id !== f.id))}
                  onGenerate={() => setGenFieldId(f.id)}
                  revealSignal={fieldRevealSignals[f.id]}
                  copy={copy}
                  copied={copied}
                />
              ))}
            </div>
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
            {fields.some((f) => f.type === 'text') && (
              <p className="mt-1 text-meta text-pn-muted">{t('auth:loginForm.textFieldSearchable')}</p>
            )}
          </div>
        )}

        {/* Notes */}
        <NotesField
          label={t('cardForm.notes')}
          value={data.notes}
          onChange={(notes) => updateBody({ notes })}
          placeholder={t('cardForm.notesPlaceholder')}
          disabled={locked}
        />

        {files}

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
