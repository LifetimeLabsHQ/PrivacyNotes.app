/**
 * Add or edit a payment card in the browser extension popup: matches the app's
 * CardForm (auto-derived name on blur, grouped & masked card number with live
 * network detection, MM/YY expiry, masked CVV, billing ZIP, custom fields,
 * notes, folder & tags, Pin toggle, and Require PIN to view).
 *
 * Add mode seals a `card` inbox row; Edit mode sends only changed fields in a
 * proven `cardedit` row (never touching app-only notes or existing custom fields).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { INBOX_CARD_LIMITS, type CardCopyEntry, type InboxNewFolder } from '@notes/shared/extension';
import { cardExpiryYear, deriveCardTitle, detectCardNetwork, formatCardNumber, isAutoCardTitle } from '@web/cardBody';
import { Calendar, CreditCard, FloppyDisk, Lock, MapPin, NotePencil, Tag, User } from '@web/icons';
import { Button } from '@web/ui/Button';
import { Callout } from '@web/ui/feedback';
import { Select } from '@web/ui/fields';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';
import { HoverLabel } from '@web/HoverLabel';
import { bindingKeyText } from '@web/shortcutMatch';
import { FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from '@web/formFields';
import type { LoginField } from '@web/loginExtras';
import { copyAndClear } from '../../src/copy';
import { clearPopupDraft, entryDraftHash, writePopupDraft, type CardFormDraft } from '../../src/draft';
import { mergeTags } from '../../src/organize';
import { cardEditBase, type CardEditSet } from '../../src/pending';
import type { LoginEditResult, SaveResult } from '../../src/save';
import type { OrganizeContext } from './ClipView';
import type { Notice } from './Footer';
import { OrganizeFields } from './OrganizeFields';
import { DONE_HOLD_MS, SaveButton } from './SaveButton';
import { fromInboxCustomFields, PinToggleButton, sameInboxCustomFields, SheetFooter, SheetHeader, toInboxCustomFields, VaultCustomFields } from './Sheet';

function maxDigitsForNetwork(digits: string): number {
  const n2 = Number(digits.slice(0, 2));
  return n2 === 34 || n2 === 37 ? 15 : 19;
}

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
  const fieldsOmitted = !!edit?.fieldsOmitted;
  const notesOmitted = !!edit?.notesOmitted;
  const initialFields = useMemo(() => (edit && !edit.fieldsOmitted ? (edit.fields ?? []) : []), [edit]);
  const [billingZip, setBillingZip] = useState(initialDraft?.billingZip ?? edit?.billingZip ?? '');
  const [customFields, setCustomFields] = useState<LoginField[]>(
    () => initialDraft?.customFields ?? (edit && !edit.fieldsOmitted ? fromInboxCustomFields(edit.fields) : []),
  );
  const [notes, setNotes] = useState(initialDraft?.notes ?? (edit && !edit.notesOmitted ? (edit.notes ?? '') : ''));
  const [pinned, setPinned] = useState(initialDraft?.pinned ?? edit?.pinned ?? false);
  const [folderId, setFolderId] = useState<string | null>(initialDraft?.folderId ?? null);
  const [newFolder, setNewFolder] = useState<InboxNewFolder | null>(null);
  const [tags, setTags] = useState<string[]>(initialDraft?.tags ?? []);
  const [tagDraft, setTagDraft] = useState(initialDraft?.tagDraft ?? '');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (done || !persistDraft) return;
    const hasDraft = edit
      ? Boolean(
          name !== edit.name || cardholderName !== edit.holder || cardNumber !== edit.number.replace(/\D/g, '') ||
          expMonth !== initialMonthOpt || expYear !== initialYearOpt ||
          billingZip !== (edit.billingZip ?? '') || (!notesOmitted && notes !== (edit.notes ?? '')) ||
          pinned !== edit.pinned || customFields.length !== initialFields.length ||
          customFields.some((f, i) => f.label !== initialFields[i]?.label || f.value !== initialFields[i]?.value || f.type !== initialFields[i]?.type),
        )
      : Boolean(
          name.trim() || cardholderName.trim() || cardNumber || expMonth || expYear ||
          billingZip.trim() || notes.trim() || customFields.length || pinned ||
          folderId || tags.length || tagDraft.trim(),
        );
    if (!hasDraft) {
      void clearPopupDraft();
      return;
    }
    const data: CardFormDraft = {
      name, cardholderName, cardNumber, expMonth, expYear, billingZip,
      customFields, notes, pinned, folderId, tags, tagDraft,
    };
    void writePopupDraft(edit
      ? { kind: 'editCard', itemId: edit.item, baseHash: entryDraftHash(edit), ...(returnTo ? { returnTo } : {}), data }
      : { kind: 'addCard', data });
  }, [done, persistDraft, edit, returnTo, initialMonthOpt, initialYearOpt, notesOmitted, initialFields, name, cardholderName, cardNumber, expMonth, expYear, billingZip, customFields, notes, pinned, folderId, tags, tagDraft]);

  const cancel = () => {
    void clearPopupDraft();
    onDone(null);
  };

  const hydrated = organize?.hydrated ?? true;
  useEffect(() => {
    if (hydrated && (!organize?.canFolder || !organize.unlocked || !organize.pro) && folderId !== null) {
      setFolderId(null);
    }
  }, [hydrated, organize?.canFolder, organize?.unlocked, organize?.pro, folderId]);

  const parsedCustom = useMemo(() => toInboxCustomFields(customFields), [customFields]);
  const customError = parsedCustom.valid
    ? null
    : parsedCustom.reason === 'tooLong'
      ? t('vault.customFieldTooLong')
      : t('shell:vaultItem.fieldNeedsName');
  const customItems = parsedCustom.valid ? parsedCustom.items : [];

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
  const network = detectCardNetwork(digits);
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
  const fieldsChanged = !!edit && (fieldsOmitted ? customItems.length > 0 : !sameInboxCustomFields(customItems, initialFields));
  const pinnedChanged = !!edit && pinned !== edit.pinned;
  const unchanged = !!edit && Object.keys(changed).length === 0 && !pinnedChanged && !fieldsChanged;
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

  const saveEdit = async (card: CardCopyEntry) => {
    setBusy(true);
    setError(null);
    const request = {
      item: card.item,
      set: changed,
      ...(pinnedChanged ? { pinned } : {}),
      ...(fieldsChanged ? (fieldsOmitted ? { addFields: customItems } : { setFields: customItems }) : {}),
      pendingBase: cardEditBase(card),
    };
    const result = (await browser.runtime.sendMessage({ type: 'saveCardEdit', request }).catch(() => null)) as LoginEditResult | null;
    setBusy(false);
    if (result && (result.state === 'sent' || result.state === 'queued')) {
      setDone(true);
      void clearPopupDraft();
      const sent = result.state === 'sent';
      window.setTimeout(() => onDone(sent
        ? { title: t('logins.saved'), detail: t('notice.vaultNextSync') }
        : { tone: 'info', title: t('notice.savedHere'), detail: t('notice.goesOutOnline') }), DONE_HOLD_MS);
      return;
    }
    setError(result?.state === 'full' ? t('clip.queueFull') : t('clip.failed'));
  };

  const save = async () => {
    if (edit) return saveEdit(edit);
    setBusy(true);
    setError(null);
    const nextTags = mergeTags(tags, tagDraft);
    const canFolder = Boolean(organize && organize.canFolder && organize.unlocked && organize.pro);
    const folder = canFolder && !newFolder && folderId && organize!.folders.some((f) => f.id === folderId)
      ? folderId
      : undefined;
    const pendingNew = canFolder && newFolder ? newFolder : undefined;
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
      ...(nextTags.length ? { tags: nextTags } : {}),
      ...(folder ? { folder } : {}),
      ...(pendingNew ? { newFolder: pendingNew } : {}),
    };
    const result = (await browser.runtime.sendMessage({ type: 'saveCard', request }).catch(() => null)) as SaveResult | null;
    setBusy(false);
    if (result && (result.state === 'sent' || result.state === 'queued')) {
      setDone(true);
      void clearPopupDraft();
      const sent = result.state === 'sent';
      window.setTimeout(() => onDone(sent
        ? { title: t('notice.cardSaved'), detail: t('notice.vaultNextSync') }
        : { tone: 'info', title: t('notice.savedHere'), detail: t('notice.goesOutOnline') }), DONE_HOLD_MS);
      return;
    }
    setError(result?.state === 'full' ? t('clip.queueFull') : t('clip.failed'));
  };

  return (
    <form
      className="space-y-3 px-3 pt-0 pb-0 [&>header]:-mx-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) void save();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          if (e.metaKey || e.ctrlKey) {
            e.preventDefault();
            if (canSave) void save();
          } else if (e.target instanceof HTMLInputElement && !e.defaultPrevented) {
            // Never prematurely save a half-filled card on Enter inside a text input.
            e.preventDefault();
          }
        }
      }}
    >
      <SheetHeader
        title={edit ? t('cards.editTitle') : t('cards.addTitle')}
        onBack={cancel}
        end={<PinToggleButton pinned={pinned} onToggle={() => setPinned((p) => !p)} />}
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
            active={copiedNumber}
            title={t('common:cardForm.copyCardNumber')}
            onClick={() => {
              if (digits) void copyAndClear(digits).then((ok) => setCopiedNumber(ok));
            }}
          />
        </div>
        {digits && (
          <div className="mt-1 space-y-0.5">
            <div className="text-meta text-pn-muted">{network || t('common:cardForm.unknownNetwork')}</div>
            {tooShort && (
              <div className="text-meta text-warning">
                {t('common:cardForm.numberTooShort', { count: digits.length, expected: Math.min(16, maxDigitsForNetwork(digits)) })}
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
              onChange={(e) => setCvv(e.target.value.replace(/\D/g, '').slice(0, 4))}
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
      <VaultCustomFields fields={customFields} onChange={setCustomFields} appendOnly={fieldsOmitted} />
      {customError && <p className="text-small text-danger">{customError}</p>}
      {!notesOmitted && (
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
      {!edit && organize && (
        <OrganizeFields
          {...organize}
          folderId={folderId}
          onFolderChange={setFolderId}
          newFolder={newFolder}
          onNewFolderChange={setNewFolder}
          tags={tags}
          onTagsChange={setTags}
          tagDraft={tagDraft}
          onTagDraftChange={setTagDraft}
        />
      )}
      {error && <Callout look="card" tone="danger">{error}</Callout>}
      <SheetFooter>
        <div className="grid grid-cols-2 gap-2">
          <Button action="cancel" onClick={cancel} disabled={busy || done} className="bg-surface-2 shadow-xs" />
          <HoverLabel label={t('common:actions.save')} keys={bindingKeyText({ mod: true, key: 'Enter' })} position="above">
            <SaveButton
              type="submit"
              variant="primary"
              state={done ? 'done' : busy ? 'busy' : 'idle'}
              disabled={!canSave}
              icon={<FloppyDisk aria-hidden="true" />}
              label={t('common:actions.save')}
              busyLabel={t('common:state.saving')}
              doneLabel={t('shell:checkIn.saved')}
              className="w-full"
            />
          </HoverLabel>
        </div>
      </SheetFooter>
    </form>
  );
}
