/**
 * Add or edit an Identity in the extension popup, with the shared
 * `@web/IdentityFields`.
 * Security boundary: SSN and passport number are NEVER persisted in popup
 * session drafts.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import {
  IDENTITY_BODY_FIELDS,
  INBOX_IDENTITY_LIMITS,
  type IdentityCopyEntry,
  type InboxIdentityEdit,
} from '@notes/shared/extension';
import { deriveIdentityTitle, emptyIdentityData, identityHasContent, type IdentityData } from '@web/identityBody';
import { IdentityFields } from '@web/IdentityFields';
import { Calendar, NotePencil, Tag } from '@web/icons';
import { newLoginField } from '@web/loginExtras';
import { VaultAddBar, type VaultAddChip } from '@web/VaultAddBar';
import { GENERATOR_TAB_ICONS, GENERATOR_TAB_TITLES } from '@web/PasswordGeneratorPanel';
import type { GeneratorTab } from '@web/passwordGen';
import { FIELD_CLASS, FieldLabel } from '@web/formFields';
import type { IdentityFormDraft } from '../../src/draft';
import { identityEditBase } from '../../src/pending';
import type { OrganizeContext } from './ClipView';
import type { Notice } from './Footer';
import { GeneratorView } from './GeneratorView';
import { ItemSheetFooter, ItemSheetForm, savedNotice, sheetDraft, useItemSheet, useSheetDraft } from './ItemSheet';
import { OrganizeFields } from './OrganizeFields';
import { PinToggleButton, SheetHeader, VaultCustomFields, VaultExpiryField } from './Sheet';

function initialIdentity(edit?: IdentityCopyEntry, draft?: IdentityFormDraft): IdentityData {
  const base = emptyIdentityData();
  if (edit) {
    for (const f of IDENTITY_BODY_FIELDS) base[f] = edit[f];
    base.notes = !edit.notesOmitted ? (edit.notes ?? '') : '';
  }
  if (draft) {
    base.title = draft.title;
    base.firstName = draft.firstName;
    base.middleName = draft.middleName;
    base.lastName = draft.lastName;
    base.suffix = draft.suffix ?? '';
    base.birthDate = draft.birthDate;
    base.username = draft.username;
    base.company = draft.company;
    base.jobTitle = draft.jobTitle ?? '';
    base.licenseNumber = draft.licenseNumber;
    base.email = draft.email;
    base.phone = draft.phone;
    base.address1 = draft.address1;
    base.address2 = draft.address2;
    base.address3 = draft.address3;
    base.city = draft.city;
    base.state = draft.state;
    base.postalCode = draft.postalCode;
    base.country = draft.country;
    base.notes = draft.notes;
  }
  return base;
}

export function AddIdentityView({ organize, pro = false, syncedAlias, onDone, edit, persistDraft = true, initialDraft, returnTo }: {
  organize?: OrganizeContext;
  pro?: boolean;
  /** Alias email/domain synced from the app's encrypted settings. */
  syncedAlias?: { email?: string; domain?: string };
  /** The identity to edit; omit to add a new identity. */
  edit?: IdentityCopyEntry;
  /** Persist unsaved draft in RAM-only storage.session (only while unlocked). */
  persistDraft?: boolean;
  /** Restored session draft when reopening a closed popup. */
  initialDraft?: IdentityFormDraft;
  returnTo?: string;
  onDone: (notice: Notice | null) => void;
}) {
  const { t, i18n } = useTranslation('extension');
  const [name, setName] = useState(initialDraft?.name ?? edit?.name ?? '');
  const [data, setData] = useState<IdentityData>(() => initialIdentity(edit, initialDraft));
  const [expires, setExpires] = useState(initialDraft?.expires ?? edit?.expires ?? '');
  const [generatingUsername, setGeneratingUsername] = useState(false);
  const [genTab, setGenTab] = useState<GeneratorTab>('username');
  const sheet = useItemSheet({ edit, initialDraft, organize, onDone });
  const { fieldsOmitted, notesOmitted, customFields, customItems, customError, pinned, busy, done } = sheet;
  const [showExpiry, setShowExpiry] = useState(() => Boolean(expires));
  const [showNotes, setShowNotes] = useState(() => Boolean(data.notes));

  useEffect(() => { if (expires) setShowExpiry(true); }, [expires]);

  const patchData = (patch: Partial<IdentityData>) => setData((prev) => ({ ...prev, ...patch }));

  useSheetDraft(!done && persistDraft, () => {
    const hasDraft = edit
      ? Boolean(
          sheet.draftCommonDirty ||
          name !== edit.name ||
          IDENTITY_BODY_FIELDS.some((f) => f !== 'ssn' && f !== 'passportNumber' && data[f] !== edit[f]) ||
          expires !== (edit.expires ?? '') ||
          (!notesOmitted && data.notes !== (edit.notes ?? '')),
        )
      : Boolean(
          sheet.draftCommonDirty ||
          name.trim() ||
          IDENTITY_BODY_FIELDS.some((f) => f !== 'ssn' && f !== 'passportNumber' && data[f].trim()) ||
          expires ||
          data.notes.trim(),
        );
    if (!hasDraft) return null;
    // SSN and passportNumber are deliberately omitted from session drafts.
    const draft: IdentityFormDraft = {
      name,
      title: data.title,
      firstName: data.firstName,
      middleName: data.middleName,
      lastName: data.lastName,
      suffix: data.suffix,
      birthDate: data.birthDate,
      username: data.username,
      company: data.company,
      jobTitle: data.jobTitle,
      licenseNumber: data.licenseNumber,
      email: data.email,
      phone: data.phone,
      address1: data.address1,
      address2: data.address2,
      address3: data.address3,
      city: data.city,
      state: data.state,
      postalCode: data.postalCode,
      country: data.country,
      expires,
      customFields,
      notes: data.notes,
      ...sheet.draftOrganize,
    };
    return sheetDraft('Identity', edit, returnTo, draft);
  }, [edit, returnTo, notesOmitted, sheet.draftCommonDirty, sheet.draftOrganize, name, data, expires, customFields]);

  const changed: InboxIdentityEdit['set'] = {};
  if (edit) {
    if (name !== edit.name) changed.name = name.trim().slice(0, INBOX_IDENTITY_LIMITS.text);
    for (const f of IDENTITY_BODY_FIELDS) {
      if (data[f] !== edit[f]) changed[f] = data[f].trim().slice(0, INBOX_IDENTITY_LIMITS.text);
    }
    if (!notesOmitted && data.notes !== (edit.notes ?? '')) {
      changed.notes = data.notes.slice(0, INBOX_IDENTITY_LIMITS.notes);
    }
  }
  const expiresChanged = !!edit && expires !== (edit.expires ?? '');
  const unchanged = !!edit && Object.keys(changed).length === 0 && !sheet.pinnedChanged && !sheet.fieldsChanged && !expiresChanged;
  const hasAnyContent = Boolean(name.trim() || identityHasContent(data) || customItems.length > 0 || expires);
  const canSave = !busy && !done && !customError && (edit ? !unchanged : hasAnyContent);

  const save = async () => {
    if (!canSave) return;

    if (edit) {
      return sheet.send(() => {
        const request = {
          item: edit.item,
          set: changed,
          ...sheet.editExtras(),
          ...(expiresChanged ? { setExpires: expires || null } : {}),
          pendingBase: identityEditBase(edit),
        };
        return browser.runtime.sendMessage({ type: 'saveIdentityEdit', request });
      }, savedNotice(t, t('logins.saved')));
    }

    return sheet.send(() => {
      const organized = sheet.organizeRequest();
      const derivedName = (name.trim() || deriveIdentityTitle(data)).slice(0, INBOX_IDENTITY_LIMITS.text);
      const bodyFields: Partial<Record<(typeof IDENTITY_BODY_FIELDS)[number], string>> = {};
      for (const f of IDENTITY_BODY_FIELDS) {
        const val = data[f].trim().slice(0, INBOX_IDENTITY_LIMITS.text);
        if (val) bodyFields[f] = val;
      }
      const request = {
        name: derivedName,
        ...bodyFields,
        ...(data.notes.trim() ? { notes: data.notes.slice(0, INBOX_IDENTITY_LIMITS.notes) } : {}),
        ...(customItems.length ? { fields: customItems } : {}),
        ...(expires ? { expires } : {}),
        ...(pinned ? { pinned: true } : {}),
        ...organized,
      };
      return browser.runtime.sendMessage({ type: 'saveIdentity', request });
    }, savedNotice(t, t('notice.identitySaved')));
  };

  if (generatingUsername) {
    const GenIcon = GENERATOR_TAB_ICONS[genTab];
    return (
      <>
        <SheetHeader
          icon={<GenIcon />}
          title={t(GENERATOR_TAB_TITLES[genTab])}
          onBack={() => setGeneratingUsername(false)}
        />
        <GeneratorView
          initialMode="username"
          tabs="name"
          syncedAlias={syncedAlias}
          pro={pro}
          onTabChange={setGenTab}
          onGenerate={(value) => {
            patchData({ username: value });
            setGeneratingUsername(false);
          }}
        />
      </>
    );
  }

  const expiryVisible = showExpiry || Boolean(expires);
  const notesVisible = !notesOmitted && (showNotes || Boolean(data.notes));
  const addChips: VaultAddChip[] = [];
  if (customFields.length === 0 && !customError) {
    addChips.push({
      key: 'field',
      label: t('shell:repeat.custom'),
      icon: <Tag />,
      onAdd: () => sheet.setCustomFields([...customFields, newLoginField('text')]),
    });
  }
  if (!expiryVisible) {
    addChips.push({
      key: 'expiry',
      label: t('shell:vaultItem.fieldExpires'),
      icon: <Calendar />,
      onAdd: () => setShowExpiry(true),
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
        title={edit ? t('identities.editTitle') : t('identities.addTitle')}
        onBack={sheet.cancel}
        end={<PinToggleButton pinned={pinned} onToggle={() => sheet.setPinned((p) => !p)} />}
      />
      <div>
        <FieldLabel icon={<Tag />} htmlFor="pn-id-name">{t('shell:vaultItem.fieldName')}</FieldLabel>
        <input
          id="pn-id-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('notes:editor.titlePlaceholderIdentity')}
          autoFocus={!edit}
          maxLength={INBOX_IDENTITY_LIMITS.text}
          className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`}
          dir="auto"
        />
      </div>

      <IdentityFields
        data={data}
        onChange={patchData}
        disabled={busy || done}
        compact
        dateLocaleTag={i18n.resolvedLanguage || i18n.language || 'en'}
        popoverClassName="z-[70]"
        onGenerateUsername={() => {
          setGenTab('username');
          setGeneratingUsername(true);
        }}
      />

      {expiryVisible && (
        <VaultExpiryField
          value={expires}
          onChange={setExpires}
        />
      )}

      {notesVisible && (
        <div>
          <FieldLabel icon={<NotePencil />} htmlFor="pn-id-notes">{t('common:cardForm.notes')}</FieldLabel>
          <textarea
            id="pn-id-notes"
            rows={2}
            value={data.notes}
            onChange={(e) => patchData({ notes: e.target.value })}
            placeholder={t('common:cardForm.notesPlaceholder')}
            maxLength={INBOX_IDENTITY_LIMITS.notes}
            disabled={busy || done}
            className={`${FIELD_CLASS} !bg-surface-2 shadow-xs resize-y`}
            dir="auto"
          />
        </div>
      )}

      {(customFields.length > 0 || Boolean(customError)) && (
        <>
          <VaultCustomFields
            fields={customFields}
            onChange={sheet.setCustomFields}
            appendOnly={fieldsOmitted}
          />
          {customError && <p className="text-small text-danger">{customError}</p>}
        </>
      )}

      <VaultAddBar chips={addChips} disabled={busy || done} />

      {!edit && organize && <OrganizeFields {...organize} {...sheet.organizeProps} />}

      <ItemSheetFooter error={sheet.error} busy={busy} done={done} canSave={canSave} onCancel={sheet.cancel} />
    </ItemSheetForm>
  );
}
