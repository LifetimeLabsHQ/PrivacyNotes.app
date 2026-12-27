/**
 * Add or edit a payment card in the extension popup, matching the app's
 * CardForm. Add mode seals a `card` inbox row; Edit mode sends only changed
 * fields in a proven `cardedit` row (never touching app-only notes or existing
 * custom fields).
 */
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { INBOX_CARD_LIMITS, type CardCopyEntry } from '@notes/shared/extension';
import { cardExpiryYear, cvvDigitsForNetwork, deriveCardTitle, expectedDigitsForNetwork, formatCardNumber, isAutoCardTitle, maxDigitsForNetwork } from '@web/cardBody';
import { CardNetworkLabel } from '@web/CardNetworkLabel';
import { Calendar, CreditCard, Lock, MapPin, NotePencil, Tag, User } from '@web/icons';
import { newLoginField } from '@web/loginExtras';
import { Select } from '@web/ui/fields';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';
import { VaultAddBar, type VaultAddChip } from '@web/VaultAddBar';
import { FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from '@web/formFields';
import { copyAndClear } from '../../src/copy';
import type { CardFormDraft } from '../../src/draft';
import { cardEditBase, type CardEditSet } from '../../src/pending';
import type { OrganizeContext } from './ClipView';
import type { Notice } from './Footer';
import { ItemSheetFooter, ItemSheetForm, savedNotice, sheetDraft, useItemSheet, useSheetDraft } from './ItemSheet';
import { OrganizeFields } from './OrganizeFields';
import { PinToggleButton, SheetHeader, VaultCustomFields } from './Sheet';

export function maskCardNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length <= 4) return raw;
  const hidden = digits.length - 4;
  return (
    '•••• '.repeat(Math.floor(hidden / 4)) +
    (hidden % 4 > 0 ? '•'.repeat(hidden % 4) + ' ' : '') +
    digits.slice(-4)
  );
}

function monthOptionOf(expMonth: string): string {
  const m = expMonth.trim();
  return /^[1-9]$/.test(m) ? `0${m}` : m;
}

function yearOptionOf(expYear: string): string {
  const full = cardExpiryYear(expYear);
  return full === null ? expYear : String(full).slice(-2);
}

export function AddCardView({ organize, onDone, edit, persistDraft = true, initialDraft, returnTo }: {
  organize?: OrganizeContext;
  /** The card to edit; omit to add a new card. */
  edit?: CardCopyEntry;
  /** Persist unsaved draft in RAM-only storage.session (only while unlocked). */
  persistDraft?: boolean;
  /** Restored session draft when reopening a closed popup. */
  initialDraft?: CardFormDraft;
  returnTo?: string;
  onDone: (notice: Notice | null) => void;
}) {
  const { t } = useTranslation('extension');
  const initialMonthOpt = edit ? monthOptionOf(edit.expMonth) : '';
  const initialYearOpt = edit ? yearOptionOf(edit.expYear) : '';
  const [name, setName] = useState(initialDraft?.name ?? edit?.name ?? '');
  const [cardholderName, setCardholderName] = useState(initialDraft?.cardholderName ?? edit?.holder ?? '');
  const [cardNumber, setCardNumber] = useState(initialDraft?.cardNumber ?? (edit ? edit.number.replace(/\D/g, '') : ''));
  const [showNumber, setShowNumber] = useState(false);
  const [numberFocused, setNumberFocused] = useState(false);
  const [copiedNumber, setCopiedNumber] = useState(false);
  const [expMonth, setExpMonth] = useState(initialDraft?.expMonth ?? initialMonthOpt);
  const [expYear, setExpYear] = useState(initialDraft?.expYear ?? initialYearOpt);
  // CVV is never persisted in popup session drafts.
  const [cvv, setCvv] = useState(edit?.cvv ?? '');
  const [showCvv, setShowCvv] = useState(false);
  const [copiedCvv, setCopiedCvv] = useState(false);
  const [billingZip, setBillingZip] = useState(initialDraft?.billingZip ?? edit?.billingZip ?? '');
  const [notes, setNotes] = useState(initialDraft?.notes ?? (edit && !edit.notesOmitted ? (edit.notes ?? '') : ''));
  const sheet = useItemSheet({ edit, initialDraft, organize, onDone });
  const { fieldsOmitted, notesOmitted, customFields, customItems, customError, pinned, busy, done } = sheet;
  const [showNotes, setShowNotes] = useState(() => Boolean(notes));

  useSheetDraft(!done && persistDraft, () => {
    const hasDraft = edit
      ? Boolean(
          sheet.draftCommonDirty ||
          name !== edit.name || cardholderName !== edit.holder || cardNumber !== edit.number.replace(/\D/g, '') ||
          expMonth !== initialMonthOpt || expYear !== initialYearOpt ||
          billingZip !== (edit.billingZip ?? '') || (!notesOmitted && notes !== (edit.notes ?? '')),
        )
      : Boolean(
          sheet.draftCommonDirty ||
          name.trim() || cardholderName.trim() || cardNumber || expMonth || expYear ||
          billingZip.trim() || notes.trim(),
        );
    if (!hasDraft) return null;
    const data: CardFormDraft = {
      name, cardholderName, cardNumber, expMonth, expYear, billingZip,
      customFields, notes, ...sheet.draftOrganize,
    };
    return sheetDraft('Card', edit, returnTo, data);
  }, [edit, returnTo, initialMonthOpt, initialYearOpt, notesOmitted, sheet.draftCommonDirty, sheet.draftOrganize, name, cardholderName, cardNumber, expMonth, expYear, billingZip, customFields, notes]);

  const expiryMismatch = Boolean(expMonth) !== Boolean(expYear);
  const isExpired = (() => {
    if (!expMonth || !expYear) return false;
    const now = new Date();
    const full = cardExpiryYear(expYear);
    if (full === null) return false;
    const m = Number(expMonth);
    return full < now.getFullYear() || (full === now.getFullYear() && m < now.getMonth() + 1);
  })();

  const expYearOptions = useMemo(() => {
    const base = Array.from({ length: 12 }, (_, i) => String(new Date().getFullYear() + i).slice(-2));
    if (expYear && !base.includes(expYear)) base.unshift(expYear);
    return base;
  }, [expYear]);

  const digits = cardNumber.replace(/\D/g, '');
  const tooShort = digits.length > 0 && digits.length < 13;

  const changed: CardEditSet = {};
  if (edit) {
    if (name !== edit.name) changed.name = name.trim();
    if (cardholderName !== edit.holder) changed.cardholderName = cardholderName.trim();
    if (digits !== edit.number.replace(/\D/g, '')) changed.cardNumber = digits;
    if (expMonth !== initialMonthOpt || expYear !== initialYearOpt) {
      changed.expMonth = expMonth;
      changed.expYear = expYear;
    }
    if (cvv !== edit.cvv) changed.cvv = cvv;
    if (billingZip !== (edit.billingZip ?? '')) changed.billingZip = billingZip.trim();
    if (!notesOmitted && notes !== (edit.notes ?? '')) changed.notes = notes;
  }
  const unchanged = !!edit && Object.keys(changed).length === 0 && !sheet.pinnedChanged && !sheet.fieldsChanged;
  const hasAnyContent = Boolean(
    name.trim() || cardholderName.trim() || digits || cvv.trim() || billingZip.trim() || notes.trim() || customItems.length > 0,
  );
  const canSave = !busy && !done && !expiryMismatch && !customError && (edit ? !unchanged : hasAnyContent);

  const lastAutoTitleRef = useRef<string>(deriveCardTitle(edit?.number ?? ''));
  const syncDerivedTitle = (nextDigits: string) => {
    const derived = deriveCardTitle(nextDigits);
    if (!derived) return;
    const cur = name.trim();
    if (!cur || cur === lastAutoTitleRef.current || isAutoCardTitle(cur)) {
      if (derived !== name) setName(derived);
      lastAutoTitleRef.current = derived;
    }
  };

  const handleNumberBlur = () => {
    setNumberFocused(false);
    syncDerivedTitle(cardNumber);
  };

  const saveEdit = (card: CardCopyEntry) => sheet.send(() => {
    const request = {
      item: card.item,
      set: changed,
      ...sheet.editExtras(),
      pendingBase: cardEditBase(card),
    };
    return browser.runtime.sendMessage({ type: 'saveCardEdit', request });
  }, savedNotice(t, t('logins.saved')));

  const save = async () => {
    if (edit) return saveEdit(edit);
    return sheet.send(() => {
      const organized = sheet.organizeRequest();
      const finalName = name.trim() || deriveCardTitle(cardNumber);
      const request = {
        name: finalName,
        cardholderName: cardholderName.trim(),
        cardNumber: digits,
        expMonth,
        expYear,
        cvv,
        billingZip: billingZip.trim(),
        notes,
        ...(customItems.length ? { fields: customItems } : {}),
        ...(pinned ? { pinned: true } : {}),
        ...organized,
      };
      return browser.runtime.sendMessage({ type: 'saveCard', request });
    }, savedNotice(t, t('notice.cardSaved')));
  };

  const notesVisible = !notesOmitted && (showNotes || Boolean(notes));
  const addChips: VaultAddChip[] = [];
  if (customFields.length === 0 && !customError) {
    addChips.push({
      key: 'field',
      label: t('shell:repeat.custom'),
      icon: <Tag />,
      onAdd: () => sheet.setCustomFields([...customFields, newLoginField('text')]),
    });
  }
  if (!notesOmitted && !notesVisible) {
    addChips.push({
      key: 'notes',
      label: t('notes:newMenu.note'),
      icon: <NotePencil />,
      onAdd: () => setShowNotes(true),
    });
  }

  return (
    <ItemSheetForm canSave={canSave} onSave={() => void save()}>
      <SheetHeader
        title={edit ? t('cards.editTitle') : t('cards.addTitle')}
        onBack={sheet.cancel}
        end={<PinToggleButton pinned={pinned} onToggle={() => sheet.setPinned((p) => !p)} />}
      />
      <div>
        <FieldLabel icon={<Tag />} htmlFor="pn-card-name">{t('shell:vaultItem.fieldName')}</FieldLabel>
        <input id="pn-card-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`} dir="auto" />
      </div>
      <div>
        <FieldLabel icon={<User />} htmlFor="pn-card-holder">{t('common:cardForm.cardholderName')}</FieldLabel>
        <input
          id="pn-card-holder"
          value={cardholderName}
          onChange={(e) => setCardholderName(e.target.value)}
          placeholder={t('common:cardForm.cardholderPlaceholder')}
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`}
          dir="auto"
        />
      </div>
      <div>
        <FieldLabel icon={<CreditCard />} htmlFor="pn-card-number">{t('common:cardForm.cardNumber')}</FieldLabel>
        <div className="flex gap-1.5">
          <input
            id="pn-card-number"
            type="text"
            value={showNumber || numberFocused ? formatCardNumber(cardNumber) : maskCardNumber(cardNumber)}
            onChange={(e) => {
              const raw = e.target.value.replace(/\D/g, '');
              const nextNumber = raw.slice(0, maxDigitsForNetwork(raw));
              setCardNumber(nextNumber);
              syncDerivedTitle(nextNumber);
            }}
            onFocus={() => setNumberFocused(true)}
            onBlur={handleNumberBlur}
            placeholder={t('common:cardForm.cardNumberPlaceholder')}
            autoComplete="off"
            {...NO_TEXT_ASSIST}
            inputMode="numeric"
            dir="ltr"
            className={`${FIELD_CLASS} !bg-surface-2 shadow-xs font-mono`}
          />
          <VaultFieldAction kind="reveal" active={showNumber} title={showNumber ? t('common:cardForm.hideNumber') : t('common:cardForm.showNumber')} onClick={() => setShowNumber((v) => !v)} />
          <VaultFieldAction
            kind="copy"
            disabled={!cardNumber.trim()}
            position="above-end"
            active={copiedNumber}
            title={t('common:cardForm.copyCardNumber')}
            onClick={() => {
              if (digits) void copyAndClear(digits).then((ok) => setCopiedNumber(ok));
            }}
          />
        </div>
        {digits && (
          <div className="mt-1 space-y-0.5">
            <CardNetworkLabel number={digits} unknown={t('common:cardForm.unknownNetwork')} className="text-meta text-pn-muted" />
            {tooShort && (
              <div className="text-meta text-warning">
                {t('common:cardForm.numberTooShort', { count: digits.length, expected: expectedDigitsForNetwork(digits) })}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="flex gap-2">
        <div className="flex-1 min-w-0">
          <FieldLabel icon={<Calendar />} htmlFor="pn-card-month">{t('common:cardForm.expiry')}</FieldLabel>
          <div className="flex gap-1.5">
            <Select id="pn-card-month" value={expMonth} onChange={(e) => setExpMonth(e.target.value)} className="w-full !bg-surface-2">
              <option value="">{t('common:cardForm.monthPlaceholder')}</option>
              {Array.from({ length: 12 }, (_, i) => {
                const m = String(i + 1).padStart(2, '0');
                return <option key={m} value={m}>{m}</option>;
              })}
            </Select>
            <Select aria-label={t('common:cardForm.yearPlaceholder')} value={expYear} onChange={(e) => setExpYear(e.target.value)} className="w-full !bg-surface-2">
              <option value="">{t('common:cardForm.yearPlaceholder')}</option>
              {expYearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
            </Select>
          </div>
        </div>
        <div className="w-36 shrink-0">
          <FieldLabel icon={<Lock />} htmlFor="pn-card-cvv">{t('common:cardForm.cvv')}</FieldLabel>
          <div className="flex gap-1">
            <input
              id="pn-card-cvv"
              type={showCvv ? 'text' : 'password'}
              value={cvv}
              onChange={(e) => setCvv(e.target.value.replace(/\D/g, '').slice(0, cvvDigitsForNetwork(digits)))}
              placeholder={t('common:cardForm.cvvPlaceholder')}
              autoComplete="off"
              {...NO_TEXT_ASSIST}
              inputMode="numeric"
              maxLength={4}
              dir="ltr"
              className={`${FIELD_CLASS} !bg-surface-2 shadow-xs font-mono`}
            />
            <VaultFieldAction kind="reveal" active={showCvv} title={showCvv ? t('common:cardForm.hideCvv') : t('common:cardForm.showCvv')} onClick={() => setShowCvv((v) => !v)} />
            <VaultFieldAction
              kind="copy"
              disabled={!cvv.trim()}
              position="above-end"
              active={copiedCvv}
              title={t('vault.copyCvv')}
              onClick={() => {
                if (cvv) void copyAndClear(cvv).then((ok) => setCopiedCvv(ok));
              }}
            />
          </div>
        </div>
      </div>
      {expiryMismatch && <p className="text-small text-danger">{t('shell:vaultItem.expiryNeedsBoth')}</p>}
      {isExpired && !expiryMismatch && <p className="text-meta text-warning">{t('common:cardForm.expiredHint')}</p>}
      <div>
        <FieldLabel icon={<MapPin />} htmlFor="pn-card-zip">{t('common:cardForm.billingZip')}</FieldLabel>
        <input
          id="pn-card-zip"
          value={billingZip}
          onChange={(e) => setBillingZip(e.target.value)}
          placeholder={t('common:cardForm.billingZipPlaceholder')}
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`}
          dir="auto"
        />
      </div>
      {notesVisible && (
        <div>
          <FieldLabel icon={<NotePencil />} htmlFor="pn-card-notes">{t('common:cardForm.notes')}</FieldLabel>
          <textarea
            id="pn-card-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t('common:cardForm.notesPlaceholder')}
            maxLength={INBOX_CARD_LIMITS.notes}
            rows={3}
            className={`${FIELD_CLASS} !bg-surface-2 shadow-xs resize-y`}
            dir="auto"
          />
        </div>
      )}
      {(customFields.length > 0 || Boolean(customError)) && (
        <>
          <VaultCustomFields fields={customFields} onChange={sheet.setCustomFields} appendOnly={fieldsOmitted} />
          {customError && <p className="text-small text-danger">{customError}</p>}
        </>
      )}
      <VaultAddBar chips={addChips} disabled={busy || done} />
      {!edit && organize && <OrganizeFields {...organize} {...sheet.organizeProps} />}
      <ItemSheetFooter error={sheet.error} busy={busy} done={done} canSave={canSave} onCancel={sheet.cancel} />
    </ItemSheetForm>
  );
}
