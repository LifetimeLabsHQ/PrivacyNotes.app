/**
 * Native Add/Edit sheet for Custom Vault items in the browser extension popup.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import {
  CUSTOM_ITEM_FIELD_TYPES,
  INBOX_CUSTOM_LIMITS,
  isIsoExpiryDay,
  type CustomCopyEntry,
  type InboxCustomEdit,
  type InboxCustomItemField,
  type InboxCustomItemFieldType,
} from '@notes/shared/extension';
import { vendorWebHref } from '@web/customBody';
import { customPresetById, savedCustomFields, type CustomPresetId } from '@web/customPresets';
import { CustomItemFields, PresetPickerButton } from '@web/CustomItemFields';
import { FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from '@web/formFields';
import { Calendar, Globe, NotePencil, Tag } from '@web/icons';
import { newLoginField, type LoginField } from '@web/loginExtras';
import { SETTINGS_HELP } from '@web/settingsUI';
import { VaultAddBar, type VaultAddChip } from '@web/VaultAddBar';
import { VaultExpiryDateField } from '@web/VaultExpiryDateField';
import { isValidExpiryDay } from '@web/vaultExpiry';
import { copyAndClear, copyPlain } from '../../src/copy';
import { clearPopupDraft, entryDraftHash, type CustomFormDraft } from '../../src/draft';
import { customEditBase } from '../../src/pendingCustom';
import { CUSTOM_COPY_MAX_UTF8, customCopyUtf8Bytes } from '../../src/saveCustom';
import type { OrganizeContext } from './ClipView';
import type { Notice } from './Footer';
import { holdSheetDone, ItemSheetFooter, ItemSheetForm, savedNotice, useSheetDraft, useSheetSave } from './ItemSheet';
import { OrganizeFields } from './OrganizeFields';
import { PinToggleButton, SheetHeader } from './Sheet';

const CUSTOM_POPUP_FIELD_TYPES = ['hidden', 'text', 'date'] as const;

function toCustomFields(fields?: readonly InboxCustomItemField[]): LoginField[] {
  return (fields ?? []).map((f) => ({
    id: f.id,
    label: f.label,
    value: f.value,
    type: f.type,
    ...(f.slot ? { slot: f.slot } : {}),
  }));
}

function asInboxItemField(f: LoginField): InboxCustomItemField {
  const type: InboxCustomItemFieldType = (CUSTOM_ITEM_FIELD_TYPES as readonly string[]).includes(f.type)
    ? (f.type as InboxCustomItemFieldType)
    : 'hidden';
  return {
    id: f.id,
    label: f.label.trim(),
    value: f.value,
    type,
    ...(f.slot ? { slot: f.slot } : {}),
  };
}

function fieldEqual(a: InboxCustomItemField, b: InboxCustomItemField): boolean {
  return (
    a.id === b.id &&
    a.label === b.label &&
    a.value === b.value &&
    a.type === b.type &&
    (a.slot ?? undefined) === (b.slot ?? undefined)
  );
}

export function AddCustomView({
  preset: initialPreset,
  organize,
  onDone,
  edit,
  persistDraft = true,
  initialDraft,
  returnTo,
}: {
  preset?: CustomPresetId;
  organize?: OrganizeContext;
  edit?: CustomCopyEntry;
  persistDraft?: boolean;
  initialDraft?: CustomFormDraft;
  returnTo?: string;
  onDone: (notice: Notice | null, untouched?: boolean) => void;
}) {
  const { t, i18n } = useTranslation('extension');
  const locale = i18n.resolvedLanguage || i18n.language || 'en';
  const [preset, setPreset] = useState<string>(() => initialDraft?.preset ?? edit?.preset ?? initialPreset ?? '');
  const [name, setName] = useState<string>(() => initialDraft?.name ?? edit?.name ?? '');
  const [website, setWebsite] = useState<string>(() => initialDraft?.website ?? edit?.website ?? '');
  const [expires, setExpires] = useState<string>(() => initialDraft?.expires ?? edit?.expires ?? '');
  const [notes, setNotes] = useState<string>(() => initialDraft?.notes ?? edit?.notes ?? '');
  const [fields, setFields] = useState<LoginField[]>(() => initialDraft?.fields ?? toCustomFields(edit?.fields));

  const sheet = useSheetSave({ edit, initialDraft, organize, t });
  const { pinned, setPinned, busy, done, error } = sheet;
  const { folderId, tags, tagDraft } = sheet.draftOrganize;
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const presetDef = customPresetById(preset);
  const [showWebsite, setShowWebsite] = useState(() => Boolean(website.trim()));
  const [showExpiry, setShowExpiry] = useState(() => Boolean(expires));
  const [showNotes, setShowNotes] = useState(() => Boolean(notes));

  const websiteVisible = showWebsite || Boolean(presetDef?.hasInitialWebsite);
  const expiryVisible = showExpiry || Boolean(presetDef?.expiryLabelKey);

  const effectiveFields = useMemo(() => savedCustomFields(fields, edit?.fields), [edit?.fields, fields]);

  const fieldsValidation = useMemo(() => {
    if (effectiveFields.some((f) => !f.label.trim() && f.value.length > 0)) {
      return { ok: false as const, message: t('shell:vaultItem.fieldNeedsName') };
    }
    if (effectiveFields.length > INBOX_CUSTOM_LIMITS.fieldCount) {
      return { ok: false as const, message: t('vault.customItemTooLarge') };
    }
    const items: InboxCustomItemField[] = [];
    for (const f of effectiveFields) {
      const label = f.label.trim();
      if (label.length > INBOX_CUSTOM_LIMITS.fieldLabel || f.value.length > INBOX_CUSTOM_LIMITS.fieldValue) {
        return { ok: false as const, message: t('vault.customItemTooLarge') };
      }
      if (f.type === 'date' && f.value !== '' && !isIsoExpiryDay(f.value)) {
        return { ok: false as const, message: t('shell:vaultItem.expiryNeedsBoth') };
      }
      items.push(asInboxItemField(f));
    }
    const bytes = customCopyUtf8Bytes({
      item: edit?.item,
      name: name.trim(),
      pinned,
      preset: preset || undefined,
      website: website.trim() || undefined,
      notes: notes || undefined,
      fields: items.length ? items : undefined,
      expires: expires || undefined,
    });
    if (bytes > CUSTOM_COPY_MAX_UTF8) {
      return { ok: false as const, message: t('vault.customItemTooLarge') };
    }
    return { ok: true as const, items };
  }, [effectiveFields, edit?.item, name, pinned, preset, website, notes, expires, t]);

  const editDelta = useMemo(() => {
    if (!edit || !fieldsValidation.ok) return null;
    const set: InboxCustomEdit['set'] = {};
    if (name.trim() !== edit.name) set.name = name.trim();
    if (website.trim() !== (edit.website ?? '')) set.website = website.trim();
    if (notes !== (edit.notes ?? '')) set.notes = notes;
    const presetChanged = preset !== (edit.preset ?? '');
    const setPresetVal = presetChanged ? (preset || null) : undefined;
    const expiresChanged = expires !== (edit.expires ?? '');
    const setExpiresVal = expiresChanged ? (expires || null) : undefined;
    const pinnedChanged = pinned !== edit.pinned;

    const orig = edit.fields ?? [];
    const origById = new Map(orig.map((f) => [f.id, f] as const));
    const next = fieldsValidation.items;
    const nextIds = new Set(next.map((f) => f.id));

    const removeFieldIds = orig.filter((f) => !nextIds.has(f.id)).map((f) => f.id);
    const upsertFields = next.filter((f) => {
      const prev = origById.get(f.id);
      return !prev || !fieldEqual(prev, f);
    });
    // Only send `fieldOrder` when the user actually reordered fields relative to
    // surviving original fields + appended new fields.
    const defaultOrder = [
      ...orig.filter((f) => nextIds.has(f.id)).map((f) => f.id),
      ...next.filter((f) => !origById.has(f.id)).map((f) => f.id),
    ];
    const nextOrder = next.map((f) => f.id);
    const reordered =
      defaultOrder.length === nextOrder.length &&
      defaultOrder.some((id, i) => id !== nextOrder[i]);

    const anyChange =
      Object.keys(set).length > 0 ||
      setPresetVal !== undefined ||
      upsertFields.length > 0 ||
      removeFieldIds.length > 0 ||
      reordered ||
      pinnedChanged ||
      setExpiresVal !== undefined;

    return {
      anyChange,
      set,
      ...(setPresetVal !== undefined ? { setPreset: setPresetVal } : {}),
      ...(upsertFields.length ? { upsertFields } : {}),
      ...(removeFieldIds.length ? { removeFieldIds } : {}),
      ...(reordered ? { fieldOrder: nextOrder } : {}),
      ...(pinnedChanged ? { pinned } : {}),
      ...(setExpiresVal !== undefined ? { setExpires: setExpiresVal } : {}),
    };
  }, [edit, fieldsValidation, name, website, notes, preset, expires, pinned]);

  const hasAddContent = useMemo(() => {
    if (website.trim() || notes.trim() || expires) return true;
    return effectiveFields.some((f) => f.value.length > 0);
  }, [website, notes, expires, effectiveFields]);

  const isDirty = useMemo(() => {
    if (edit) return Boolean(editDelta?.anyChange);
    return Boolean(
      name.trim() ||
      website.trim() ||
      notes.trim() ||
      expires ||
      pinned ||
      folderId ||
      tags.length ||
      tagDraft.trim() ||
      preset !== (initialPreset ?? '') ||
      effectiveFields.length > 0,
    );
  }, [edit, editDelta, name, website, notes, expires, pinned, folderId, tags, tagDraft, preset, initialPreset, effectiveFields]);

  useSheetDraft(!done && persistDraft, () => {
    if (!isDirty) return null;
    const data: CustomFormDraft = {
      name,
      preset,
      website,
      expires,
      fields,
      notes,
      pinned,
      folderId,
      tags,
      tagDraft,
    };
    return edit
      ? { kind: 'editCustom', itemId: edit.item, baseHash: entryDraftHash(edit), ...(returnTo ? { returnTo } : {}), data }
      : { kind: 'addCustom', data };
  }, [isDirty, edit, returnTo, name, preset, website, expires, fields, notes, pinned, folderId, tags, tagDraft]);

  const canSave = !busy && !done && fieldsValidation.ok && (edit ? Boolean(editDelta?.anyChange) : hasAddContent);

  const handleBack = () => {
    void clearPopupDraft();
    onDone(null, !isDirty);
  };

  const handleCancel = () => {
    void clearPopupDraft();
    onDone(null, false);
  };

  const save = () => {
    if (!canSave || !fieldsValidation.ok) return;
    return sheet.send(() => {
      if (edit && editDelta) {
        const { anyChange: _a, ...patch } = editDelta;
        return browser.runtime.sendMessage({
          type: 'saveCustomEdit',
          request: {
            item: edit.item,
            ...patch,
            pendingBase: customEditBase(edit),
          },
        });
      }
      const organized = sheet.organizeRequest();
      return browser.runtime.sendMessage({
        type: 'saveCustom',
        request: {
          name: name.trim(),
          ...(preset ? { preset } : {}),
          ...(website.trim() ? { website: website.trim() } : {}),
          ...(notes ? { notes } : {}),
          ...(fieldsValidation.items.length ? { fields: fieldsValidation.items } : {}),
          ...(expires ? { expires } : {}),
          ...(pinned ? { pinned: true } : {}),
          ...organized,
        },
      });
    }, (state) => {
      const notice = savedNotice(t, t(edit ? 'logins.saved' : 'notice.customSaved'))(state);
      holdSheetDone(() => onDone(notice, false));
    });
  };

  const addChips: VaultAddChip[] = [];
  if (!websiteVisible) {
    addChips.push({
      key: 'website',
      label: t('auth:loginForm.websiteLabel'),
      icon: <Globe />,
      onAdd: () => setShowWebsite(true),
    });
  }
  if (!expiryVisible) {
    addChips.push({
      key: 'expiry',
      label: t(presetDef?.expiryLabelKey ?? 'shell:vaultItem.fieldExpires'),
      icon: <Calendar />,
      onAdd: () => setShowExpiry(true),
    });
  }
  if (!showNotes) {
    addChips.push({
      key: 'notes',
      label: t('common:cardForm.notes'),
      icon: <NotePencil />,
      onAdd: () => setShowNotes(true),
    });
  }
  if (fields.length < INBOX_CUSTOM_LIMITS.fieldCount) {
    addChips.push({
      key: 'custom',
      label: t('shell:vaultItem.customField'),
      onAdd: () => setFields((prev) => [...prev, newLoginField('hidden', '', '')]),
    });
  }

  const websiteInvalid = Boolean(website.trim()) && !vendorWebHref(website);

  return (
    <ItemSheetForm canSave={canSave} onSave={() => void save()}>
      <SheetHeader
        title={<PresetPickerButton preset={preset} locked={busy || done} onSelect={(next) => setPreset(next ?? '')} />}
        onBack={handleBack}
        end={<PinToggleButton pinned={pinned} onToggle={() => setPinned((p) => !p)} />}
      />

      <div className="space-y-3 [&_input]:!bg-surface-2 [&_textarea]:!bg-surface-2 [&_input]:shadow-xs [&_textarea]:shadow-xs">
        <div>
          <FieldLabel icon={<Tag />} htmlFor="pn-custom-name">{t('shell:vaultItem.fieldName')}</FieldLabel>
          <input
            id="pn-custom-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t(presetDef?.titlePlaceholderKey ?? 'shell:listPrefs.title')}
            autoFocus={!edit}
            maxLength={INBOX_CUSTOM_LIMITS.text}
            className={FIELD_CLASS}
            dir="auto"
          />
        </div>

        <CustomItemFields
          preset={preset}
          fields={fields}
          types={CUSTOM_POPUP_FIELD_TYPES}
          locked={busy || done}
          noTextAssist
          nameMax={INBOX_CUSTOM_LIMITS.fieldLabel}
          valueMax={4000}
          keyMax={INBOX_CUSTOM_LIMITS.fieldValue}
          dateLocaleTag={locale}
          popoverClassName="z-[70]"
          onChange={(next) => { setFields(next); setCopiedId(null); }}
          copy={(value, id, opts) => {
            const secret = opts?.secret !== false;
            void (secret ? copyAndClear(value) : copyPlain(value)).then((ok) => {
              if (ok) setCopiedId(id);
            });
          }}
          copied={copiedId}
        >
          {websiteVisible && (
            <div>
              <FieldLabel icon={<Globe />} htmlFor="pn-custom-website">
                {t(presetDef?.websiteLabelKey ?? 'auth:loginForm.websiteLabel')}
              </FieldLabel>
              <input
                id="pn-custom-website"
                type="text"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="https://"
                autoComplete="off"
                {...NO_TEXT_ASSIST}
                maxLength={INBOX_CUSTOM_LIMITS.website}
                className={FIELD_CLASS}
                dir="ltr"
                inputMode="url"
              />
              {websiteInvalid && (
                <p className={`mt-1 ${SETTINGS_HELP}`}>{t('common:customForm.websiteHint')}</p>
              )}
            </div>
          )}

          {expiryVisible && (
            <VaultExpiryDateField
              day={isValidExpiryDay(expires) ? expires : null}
              onDayChange={(next) => setExpires(next ?? '')}
              label={t(presetDef?.expiryLabelKey ?? 'shell:vaultItem.fieldExpires')}
              locale={locale}
              triggerClassName="!bg-surface-2 shadow-xs"
              popoverClassName="z-[70]"
            />
          )}
        </CustomItemFields>

        {showNotes && (
          <div>
            <FieldLabel icon={<NotePencil />} htmlFor="pn-custom-notes">{t('common:cardForm.notes')}</FieldLabel>
            <textarea
              id="pn-custom-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t('common:cardForm.notesPlaceholder')}
              maxLength={INBOX_CUSTOM_LIMITS.notes}
              disabled={busy || done}
              className={`${FIELD_CLASS} resize-y`}
              dir="auto"
            />
          </div>
        )}

        {!fieldsValidation.ok && (
          <p className="text-small text-danger">{fieldsValidation.message}</p>
        )}

        <VaultAddBar chips={addChips} disabled={busy || done} />

        {!edit && organize && <OrganizeFields {...organize} {...sheet.organizeProps} />}
      </div>

      <ItemSheetFooter error={error} busy={busy} done={done} canSave={canSave} onCancel={handleCancel} />
    </ItemSheetForm>
  );
}
