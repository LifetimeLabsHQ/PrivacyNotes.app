import { Button, ButtonRow, Callout, DeleteButton, Disclosure, PinProtectToggle, Spinner, SuggestionItem, SuggestionPopup, TextField } from './ui';
import { DraftLeaveGuard } from './DraftLeaveGuard';
import { useSaveHotkey } from './useSaveHotkey';
import { useId, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { LocalNote } from './db';
import { useTranslation } from 'react-i18next';
import { ContextMenu, type ContextMenuItem, type ContextMenuState } from './ContextMenu';
import { hasPin } from './pin';
import {
  BIRTHDAY_LABEL,
  CONTACT_FIELD_TYPES,
  CONTACT_LABELS,
  contactInitialsFor,
  isAddressEmpty,
  newContactField,
  newContactSection,
  normalizeContactName,
  type Contact,
  type ContactAddress,
  type ContactLabelled,
  type ContactSection,
} from './contactBody';
import { CustomFieldList } from './CustomFields';
import { isPublicField } from './loginExtras';
import { ContactChip } from './NoteRow';
import type { PreparedImage } from './imageStore';
import { storePicture } from './EncryptedImage';
import { contactPhotoOptions } from './imageProcessing';
import { Camera, CaretDown, iconTrash, Minus, NotePencil, Plus, Rows, User } from './icons';
import { FIELD_CLASS, FieldLabel, GroupHeading, NO_TEXT_ASSIST } from './formFields';
import { isImeComposing } from './imeComposing';
import { clipGraphemes } from './clipText';

/**
 * The contact form, the edit state of ContactItem. Fields the app does not
 * model are shown read-only and written back on export. Each repeating group
 * keeps a blank row at the end, so a second number needs no Add; save drops it.
 */

type RowKind = 'phones' | 'emails' | 'urls' | 'profiles' | 'dates' | 'related';

/** The label a new row of each kind starts with. */
const DEFAULT_LABEL: Record<RowKind, string> = {
  phones: 'mobile',
  emails: 'home',
  urls: 'homepage',
  profiles: '',
  dates: 'other',
  related: 'other',
};

/** The vocabulary the picker offers per row kind. Labels are stored as
 *  these lower-case words; the interface translates them for display and
 *  shows a custom label as typed. */
const VOCABULARY: Record<RowKind | 'addresses', readonly string[]> = {
  phones: CONTACT_LABELS,
  emails: ['home', 'work', 'other'],
  urls: ['homepage', 'work', 'blog', 'profile', 'other'],
  profiles: ['skype', 'whatsapp', 'signal', 'telegram', 'twitter', 'linkedin', 'instagram', 'facebook', 'github', 'mastodon', 'other'],
  dates: [BIRTHDAY_LABEL, 'anniversary', 'other'],
  related: ['mother', 'father', 'parent', 'spouse', 'partner', 'child', 'sibling', 'friend', 'assistant', 'manager', 'other'],
  addresses: ['home', 'work', 'other'],
};

/**
 * A length cap only: phone numbers, postcodes and names differ by country and
 * language, so a format rule refuses real data. The cap stops a runaway paste:
 * the server will not take a note over 1 MB, and it then sits unsynced.
 */
const VALUE_MAX = 200;
const LABEL_MAX = 40;
const STREET_MAX = 500;
const NOTE_MAX = 10_000;

const fieldClass = FIELD_CLASS;

/** Clearing a field must not move the next row under the cursor. Save drops blank values. */
export function withTrailingBlank(rows: ContactLabelled[], defaultLabel: string): ContactLabelled[] {
  const out = rows.slice();
  const last = out[out.length - 1];
  if (!last || last.value.trim() !== '') out.push({ label: defaultLabel, value: '' });
  return out;
}

function withTrailingBlankAddress(rows: ContactAddress[]): ContactAddress[] {
  const out = rows.slice();
  const last = out[out.length - 1];
  if (!last || !isAddressEmpty(last)) {
    out.push({ label: 'home', street: '', city: '', region: '', postal: '', country: '' });
  }
  return out;
}

export type RelatedContact = { note: LocalNote; name: string; hint: string; search: string };

function RelatedField({ row, contacts, placeholder, disabled, onChange }: {
  row: ContactLabelled;
  contacts?: ReadonlyMap<string, RelatedContact>;
  placeholder: string;
  disabled: boolean;
  onChange: (patch: Partial<ContactLabelled>) => void;
}) {
  const listId = useId();
  const [active, setActive] = useState<number | null>(null);
  const target = row.contactId ? contacts?.get(row.contactId) : undefined;
  const query = active === null || disabled ? '' : normalizeContactName(row.value);
  const matches: RelatedContact[] = [];
  if (query && contacts) {
    for (const contact of contacts.values()) {
      if (!contact.note.archived && contact.search.includes(query)) matches.push(contact);
      if (matches.length === 8) break;
    }
  }
  const selected = Math.min(active ?? 0, matches.length - 1);
  const optionId = (i: number) => `${listId}-${i}`;
  useLayoutEffect(() => {
    if (selected >= 0) document.getElementById(`${listId}-${selected}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [listId, selected]);
  function pick(contact: RelatedContact) {
    setActive(null);
    onChange({ value: clipGraphemes(contact.name, VALUE_MAX), contactId: contact.note.id });
  }
  return (
    <>
      <TextField
        value={target?.name ?? row.value}
        className={target ? 'text-accent' : ''}
        placeholder={placeholder}
        aria-label={placeholder}
        disabled={disabled}
        maxLength={VALUE_MAX}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={selected >= 0}
        aria-controls={selected >= 0 ? listId : undefined}
        aria-activedescendant={selected >= 0 ? optionId(selected) : undefined}
        onChange={(e) => { setActive(0); onChange({ value: e.target.value, contactId: undefined }); }}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          if (isImeComposing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
          if (selected < 0) {
            if (e.key === 'ArrowDown' && !target) setActive(0);
            return;
          }
          if (e.key === 'ArrowDown') setActive((selected + 1) % matches.length);
          else if (e.key === 'ArrowUp') setActive((selected + matches.length - 1) % matches.length);
          else if (e.key === 'Enter') pick(matches[selected]!);
          else if (e.key === 'Escape') setActive(null);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      {selected >= 0 && (
        <SuggestionPopup id={listId} role="listbox" aria-label={placeholder} className="absolute inset-x-0 top-full z-10 mt-1">
          {matches.map((contact, i) => (
            <SuggestionItem key={contact.note.id} optionId={optionId(i)} active={selected === i}
              label={contact.name} hint={contact.hint} onMouseEnter={() => setActive(i)} onSelect={() => pick(contact)} />
          ))}
        </SuggestionPopup>
      )}
    </>
  );
}

export function ContactExtras({ extras, editing = false }: { extras: Contact['extras']; editing?: boolean }) {
  const { t } = useTranslation('shell');
  const [extrasOpen, setExtrasOpen] = useState(false);
  if (!extras.length) return null;
  return (
    <div className={`${editing ? '' : 'mt-5 '}rounded-md border border-divider px-3 py-2`}>
      <Disclosure
        open={extrasOpen}
        onOpenChange={setExtrasOpen}
        label={t('contacts.alsoInFile')}
        meta={t('contacts.extrasCount', { count: extras.length })}
        panelClassName={`${editing ? 'pt-2 pb-1' : 'mt-2'} flex flex-col gap-1`}
      >
        {extras.map((x, i) => (
          <div key={i} className="flex gap-3 text-small">
            <span className="shrink-0 w-36 truncate font-mono text-pn-muted" dir="ltr">{x.name}</span>
            <span className="min-w-0 break-all text-pn-soft" dir="auto">{x.value}</span>
          </div>
        ))}
        <p className="mt-1 text-meta text-pn-muted">{t('contacts.extrasNote')}</p>
      </Disclosure>
    </div>
  );
}

type ContactFormProps = {
  noteId: string;
  title: string;
  draft: Contact;
  contacts?: ReadonlyMap<string, RelatedContact>;
  dirty?: boolean;
  onDraftChange: Dispatch<SetStateAction<Contact>>;
  locked: boolean;
  shared?: boolean;
  pinProtected: boolean;
  onPinProtectedChange: (value: boolean) => void;
  validate?: () => Promise<boolean>;
  onSave: (picture?: { image: PreparedImage; bytes: number }) => void | Promise<void>;
  onCancel: () => void;
  isNew: boolean;
  saveError: string;
};

export function ContactForm({
  noteId,
  validate,
  title,
  draft,
  contacts,
  dirty = false,
  onDraftChange,
  locked,
  shared = false,
  pinProtected,
  onPinProtectedChange,
  onSave,
  onCancel,
  isNew,
  saveError,
}: ContactFormProps) {
  const { t } = useTranslation('shell');
  // Never memoize this. Settings opens over a mounted form, so a PIN
  // can appear or vanish while the toggle below is on screen, and
  // localStorage fires nothing that would refresh a frozen value.
  const pinConfigured = hasPin();
  const [menu, setMenu] = useState<ContextMenuState>(null);
  /** Singles the user added this session, so an empty field stays on screen. */
  const [added, setAdded] = useState<Set<string>>(() => new Set());
  // Appends keep their positions. Only an explicit removal shifts the keys.
  type Group = RowKind | 'addresses';
  const [keys, setKeys] = useState<Partial<Record<Group, number[]>>>({});
  function rowKey(kind: Group, index: number) {
    const ids = keys[kind];
    return ids?.[index] ?? (ids?.at(-1) ?? -1) + 1 + index;
  }
  function forgetRow(kind: Group, index: number) {
    const ids = draft[kind].map((_, i) => rowKey(kind, i));
    ids.splice(index, 1);
    setKeys({ ...keys, [kind]: ids });
  }
  const [customLabel, setCustomLabel] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const photoButtonRef = useRef<HTMLButtonElement | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);

  const labelText = (label: string) =>
    label ? t(`contacts.labels.${label}`, { defaultValue: label }) : t('contacts.labelNone');

  function update(patch: Partial<Contact>) {
    onDraftChange((prev) => ({ ...prev, ...patch }));
  }

  const [picture, setPicture] = useState<{ file: File; url: string } | null>(null);
  const storing = useRef<File | null>(null);
  const latest = useRef({ locked, onSave });
  latest.current = { locked, onSave };
  useLayoutEffect(() => () => {
    storing.current = null;
    if (picture) URL.revokeObjectURL(picture.url);
  }, [picture]);

  function choosePhoto(file: File | undefined) {
    if (photoInputRef.current) photoInputRef.current.value = '';
    if (file) setPicture({ file, url: URL.createObjectURL(file) });
  }

  function cancel() {
    storing.current = null;
    setPicture(null);
    setPhotoBusy(false);
    onCancel();
  }

  async function save() {
    if (locked || storing.current) return;
    if (shared || !picture) return onSave();
    storing.current = picture.file;
    setPhotoBusy(true);
    try {
      if (validate && !(await validate())) return;
      if (storing.current !== picture.file || latest.current.locked) return;
      const stored = await storePicture(picture.file, contactPhotoOptions(), undefined, true);
      if (!stored?.prepared || storing.current !== picture.file || latest.current.locked) return;
      await latest.current.onSave({ image: stored.prepared, bytes: stored.bytes });
    } finally {
      if (storing.current === picture.file) {
        storing.current = null;
        setPhotoBusy(false);
      }
    }
  }

  const formRef = useRef<HTMLDivElement>(null);
  const saveKeys = useSaveHotkey(!locked, save, false, formRef);

  /** The chip: a picker while the contact has no photo, a two-entry menu once
   *  it has one. */
  function openPhotoMenu() {
    if (!draft.photo && !picture) {
      photoInputRef.current?.click();
      return;
    }
    const rect = photoButtonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setMenu({
      x: rect.left,
      y: rect.bottom + 4,
      items: [
        { label: t('contacts.changePhoto'), icon: <Camera />, onSelect: () => photoInputRef.current?.click() },
        { label: t('contacts.removePhoto'), icon: iconTrash(), destructive: true, onSelect: () => { setPicture(null); update({ photo: '', photoBytes: 0 }); } },
      ],
    });
  }

  function setRows(kind: RowKind, rows: ContactLabelled[]) {
    update({ [kind]: withTrailingBlank(rows, DEFAULT_LABEL[kind]) } as Partial<Contact>);
  }

  function setRow(kind: RowKind, index: number, patch: Partial<ContactLabelled>) {
    const rows = draft[kind].map((r, i) => (i === index ? { ...r, ...patch } : r));
    setRows(kind, rows);
  }

  function removeRow(kind: RowKind, index: number) {
    forgetRow(kind, index);
    setRows(kind, draft[kind].filter((_, i) => i !== index));
  }

  function addRow(kind: RowKind, label = DEFAULT_LABEL[kind]) {
    // Make the blank row the one for this label, so "Birthday" from the
    // menu lands on a row already labelled birthday.
    const rows = draft[kind].slice();
    const last = rows[rows.length - 1];
    if (last && last.value.trim() === '') rows[rows.length - 1] = { ...last, label };
    else rows.push({ label, value: '' });
    update({ [kind]: rows } as Partial<Contact>);
  }

  function setSections(sections: ContactSection[]) {
    update({ sections });
  }

  function patchSection(id: string, patch: Partial<ContactSection>) {
    setSections(draft.sections.map((sec) => (sec.id === id ? { ...sec, ...patch } : sec)));
  }

  function setAddress(index: number, patch: Partial<ContactAddress>) {
    const rows = draft.addresses.map((a, i) => (i === index ? { ...a, ...patch } : a));
    update({ addresses: withTrailingBlankAddress(rows) });
  }

  function removeAddress(index: number) {
    forgetRow('addresses', index);
    update({ addresses: withTrailingBlankAddress(draft.addresses.filter((_, i) => i !== index)) });
  }

  /** Open the label picker for one row, anchored to its button. */
  function openLabelMenu(e: React.MouseEvent<HTMLButtonElement>, kind: RowKind | 'addresses', index: number) {
    const rect = e.currentTarget.getBoundingClientRect();
    const choose = (label: string) => {
      if (kind === 'addresses') setAddress(index, { label });
      else setRow(kind, index, { label });
    };
    const items: ContextMenuItem[] = VOCABULARY[kind].map((label) => ({
      label: labelText(label),
      onSelect: () => choose(label),
    }));
    items.push({ type: 'separator' });
    items.push({ label: t('contacts.labelCustom'), onSelect: () => setCustomLabel(`${kind}:${rowKey(kind, index)}`) });
    setMenu({ x: rect.left, y: rect.bottom + 4, items });
  }

  const hasBirthday = draft.dates.some((d) => d.label === BIRTHDAY_LABEL && d.value.trim() !== '');
  const showCompany = !!draft.org.trim() || !!draft.department.trim() || added.has('company');
  const showJobTitle = !!draft.jobTitle.trim() || added.has('jobTitle');
  const showNickname = !!draft.nickname.trim() || added.has('nickname');
  const showNameParts = !!(draft.middle.trim() || draft.prefix.trim() || draft.suffix.trim()) || added.has('nameParts');
  const showPhonetic = !!(draft.phonetic.first.trim() || draft.phonetic.middle.trim() || draft.phonetic.last.trim()) || added.has('phonetic');
  const showNotes = !!draft.notes.trim() || added.has('notes');
  const showAddresses = draft.addresses.length > 0;
  const showUrls = draft.urls.length > 0;
  const showProfiles = draft.profiles.length > 0;
  const showDates = draft.dates.length > 0;
  const showRelated = draft.related.length > 0;

  function openAddField(anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    const show = (key: string) => setAdded((prev) => new Set(prev).add(key));
    const items: ContextMenuItem[] = [
      { type: 'header', label: t('contacts.menuContact') },
      { label: t('shell:contacts.groupAddress'), onSelect: () => update({ addresses: withTrailingBlankAddress(draft.addresses) }) },
      { label: t('shell:contacts.groupWebsite'), onSelect: () => addRow('urls') },
      { label: t('shell:contacts.labels.profile'), onSelect: () => addRow('profiles') },
    ];
    if (!showCompany || !showJobTitle) {
      items.push({ type: 'header', label: t('contacts.menuWork') });
      if (!showCompany) items.push({ label: t('shell:contacts.company'), onSelect: () => show('company') });
      if (!showJobTitle) items.push({ label: t('shell:contacts.jobTitle'), onSelect: () => show('jobTitle') });
    }
    items.push({ type: 'header', label: t('contacts.menuPersonal') });
    if (!hasBirthday) items.push({ label: t('shell:contacts.labels.birthday'), onSelect: () => addRow('dates', BIRTHDAY_LABEL) });
    items.push({ label: t('contacts.itemDate'), onSelect: () => addRow('dates', 'anniversary') });
    items.push({ label: t('contacts.itemRelated'), onSelect: () => addRow('related') });
    if (!showNickname || !showNameParts || !showPhonetic) {
      items.push({ type: 'header', label: t('contacts.menuName') });
      if (!showNickname) items.push({ label: t('shell:contacts.nickname'), onSelect: () => show('nickname') });
      if (!showNameParts) items.push({ label: t('contacts.itemNameParts'), onSelect: () => show('nameParts') });
      if (!showPhonetic) items.push({ label: t('contacts.itemPhonetic'), onSelect: () => show('phonetic') });
    }
    if (!showNotes) {
      items.push({ type: 'header', label: t('contacts.menuText') });
      items.push({ label: t('contacts.itemNote'), onSelect: () => show('notes') });
    }
    setMenu({ x: rect.left, y: rect.bottom + 4, items });
  }

  /** The label control: a button into the picker, or a text field while a
   *  custom label is typed. A render helper rather than a component, so the
   *  inputs around it are not remounted (and unfocused) on every keystroke. */
  function labelControl(kind: RowKind | 'addresses', index: number, label: string) {
    const key = `${kind}:${rowKey(kind, index)}`;
    if (customLabel === key) {
      return (
        <input
          autoFocus
          value={label}
          onChange={(e) => (kind === 'addresses' ? setAddress(index, { label: e.target.value }) : setRow(kind, index, { label: e.target.value }))}
          onBlur={() => setCustomLabel(null)}
          onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === 'Escape') && !isImeComposing(e)) { e.preventDefault(); setCustomLabel(null); } }}
          placeholder={t('contacts.labelNone')}
          maxLength={LABEL_MAX}
          className={`${FIELD_CLASS} !w-28 shrink-0 !border-accent !bg-surface-1 !px-2 !py-2 !text-small`}
        />
      );
    }
    return (
      <button
        type="button"
        disabled={locked}
        onClick={(e) => openLabelMenu(e, kind, index)}
        className="w-28 shrink-0 inline-flex items-center justify-between gap-1 rounded-md border border-divider bg-surface-2 px-2 py-2 text-small text-pn-soft hover:border-accent transition disabled:opacity-60"
      >
        <span className="truncate">{labelText(label)}</span>
        <CaretDown className="shrink-0 text-pn-muted" aria-hidden="true" />
      </button>
    );
  }

  function removeButton(onClick: () => void, blank: boolean) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={locked || blank}
        aria-label={t('common:actions.remove')}
        className={`shrink-0 w-8 h-8 rounded-md inline-flex items-center justify-center text-accent/70 hover:text-red-600 dark:hover:text-red-400 transition ${blank ? 'opacity-35' : ''}`}
      >
        <Minus />
      </button>
    );
  }

  function labelledRows(kind: RowKind, heading: string, placeholder: string, inputMode?: 'tel' | 'email' | 'url' | 'text') {
    return (
      <div>
        <GroupHeading>{heading}</GroupHeading>
        <div className="flex flex-col gap-1.5">
          {draft[kind].map((row, i) => (
            <div key={rowKey(kind, i)} className="relative flex items-center gap-1.5">
              {labelControl(kind, i, row.label)}
              {kind === 'related' ? (
                <RelatedField row={row} contacts={contacts} placeholder={placeholder} disabled={locked}
                  onChange={(patch) => setRow(kind, i, patch)} />
              ) : (
                <TextField
                  value={row.value}
                  onChange={(e) => setRow(kind, i, { value: e.target.value })}
                  placeholder={placeholder}
                  disabled={locked}
                  maxLength={VALUE_MAX}
                  inputMode={inputMode}
                  autoComplete="off"
                  {...NO_TEXT_ASSIST}
                />
              )}
              {removeButton(() => removeRow(kind, i), i === draft[kind].length - 1 && row.value.trim() === '')}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div ref={formRef} data-structured-form="" className="flex-1 overflow-y-auto p-6">
      <div className="flex flex-col gap-5">
        {/* Hero: the chip the row draws, beside the two name fields. */}
        <div className="flex items-center gap-4">
          {/* The chip is the picture control: a camera badge over the avatar,
              which is where a person looks for one. ui-patterns.md section 120.
              Shared Spaces omit private-vault photo storage. */}
          {shared ? (
            <ContactChip name={title} initials={contactInitialsFor(title, draft)} photo="" size={56} />
          ) : (
            <>
              <button
                ref={photoButtonRef}
                type="button"
                onClick={openPhotoMenu}
                disabled={locked || photoBusy}
                aria-label={picture || draft.photo ? t('contacts.changePhoto') : t('contacts.addPhoto')}
                className="relative shrink-0 rounded-full group focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
              >
                <ContactChip name={title} initials={contactInitialsFor(title, draft)} photo={draft.photo} preview={picture?.url} size={56} />
                <span className="absolute -bottom-0.5 -end-0.5 w-5 h-5 rounded-full bg-surface-1 border border-divider inline-flex items-center justify-center text-pn-soft group-hover:border-accent group-hover:text-accent transition">
                  {photoBusy ? <Spinner size={12} /> : <Camera />}
                </span>
              </button>
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void choosePhoto(e.target.files?.[0])}
              />
            </>
          )}
          <div className="flex-1 flex flex-col gap-1.5 min-w-0">
            <input
              value={draft.first}
              onChange={(e) => update({ first: e.target.value })}
              placeholder={t('contacts.firstName')}
              disabled={locked}
              maxLength={VALUE_MAX}
              autoFocus={isNew}
              autoComplete="off"
              dir="auto"
              className={fieldClass}
            />
            <input
              value={draft.last}
              onChange={(e) => update({ last: e.target.value })}
              placeholder={t('contacts.lastName')}
              disabled={locked}
              maxLength={VALUE_MAX}
              autoComplete="off"
              dir="auto"
              className={fieldClass}
            />
          </div>
        </div>

        {showNameParts && (
          <div>
            <GroupHeading>{t('shell:contacts.menuName')}</GroupHeading>
            <div className="grid grid-cols-3 gap-1.5">
              <input value={draft.prefix} onChange={(e) => update({ prefix: e.target.value })} placeholder={t('contacts.prefix')} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
              <input value={draft.middle} onChange={(e) => update({ middle: e.target.value })} placeholder={t('contacts.middleName')} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
              <input value={draft.suffix} onChange={(e) => update({ suffix: e.target.value })} placeholder={t('contacts.suffix')} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
            </div>
          </div>
        )}

        {showNickname && (
          <div>
            <FieldLabel icon={<User />}>{t('contacts.nickname')}</FieldLabel>
            <input value={draft.nickname} onChange={(e) => update({ nickname: e.target.value })} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
          </div>
        )}

        {showPhonetic && (
          <div>
            <GroupHeading>{t('contacts.itemPhonetic')}</GroupHeading>
            <div className="grid grid-cols-2 gap-1.5">
              <input value={draft.phonetic.first} onChange={(e) => update({ phonetic: { ...draft.phonetic, first: e.target.value } })} placeholder={t('contacts.phoneticFirst')} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
              <input value={draft.phonetic.last} onChange={(e) => update({ phonetic: { ...draft.phonetic, last: e.target.value } })} placeholder={t('contacts.phoneticLast')} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
            </div>
          </div>
        )}

        {labelledRows('phones', t('contacts.groupPhone'), t('contacts.addPhone'), 'tel')}
        {labelledRows('emails', t('contacts.groupEmail'), t('contacts.addEmail'), 'email')}

        {(showCompany || showJobTitle) && (
          <div>
            <GroupHeading>{t('contacts.menuWork')}</GroupHeading>
            <div className="flex flex-col gap-1.5">
              {showCompany && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <input value={draft.org} onChange={(e) => update({ org: e.target.value })} placeholder={t('contacts.company')} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
                  <input value={draft.department} onChange={(e) => update({ department: e.target.value })} placeholder={t('contacts.department')} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
                </div>
              )}
              {showJobTitle && (
                <input value={draft.jobTitle} onChange={(e) => update({ jobTitle: e.target.value })} placeholder={t('contacts.jobTitle')} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
              )}
            </div>
          </div>
        )}

        {showAddresses && (
          <div>
            <GroupHeading>{t('contacts.groupAddress')}</GroupHeading>
            <div className="flex flex-col gap-3">
              {draft.addresses.map((a, i) => (
                <div key={rowKey('addresses', i)} className="flex flex-col sm:flex-row sm:items-start gap-1.5">
                  <div className="flex items-center justify-between gap-1.5 sm:contents">
                    {labelControl('addresses', i, a.label)}
                    <span className="sm:order-last">{removeButton(() => removeAddress(i), i === draft.addresses.length - 1 && isAddressEmpty(a))}</span>
                  </div>
                  <div className="flex-1 flex flex-col gap-1.5 min-w-0">
                    {/* One field for the street on purpose: an address that
                        arrived as a single blob stays a blob here. */}
                    <textarea value={a.street} onChange={(e) => setAddress(i, { street: e.target.value })} placeholder={t('contacts.street')} disabled={locked} maxLength={STREET_MAX} rows={2} dir="auto" className={`${fieldClass} resize-y`} />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      <input value={a.city} onChange={(e) => setAddress(i, { city: e.target.value })} placeholder={t('contacts.city')} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
                      <input value={a.region} onChange={(e) => setAddress(i, { region: e.target.value })} placeholder={t('contacts.region')} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
                      <input value={a.postal} onChange={(e) => setAddress(i, { postal: e.target.value })} placeholder={t('contacts.postal')} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
                      <input value={a.country} onChange={(e) => setAddress(i, { country: e.target.value })} placeholder={t('contacts.country')} disabled={locked} maxLength={VALUE_MAX} dir="auto" className={fieldClass} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {showUrls && labelledRows('urls', t('contacts.groupWebsite'), t('contacts.addWebsite'), 'url')}
        {showProfiles && labelledRows('profiles', t('shell:contacts.labels.profile'), t('contacts.addProfile'))}
        {showDates && labelledRows('dates', t('contacts.groupDates'), t('contacts.addDate'))}
        {showRelated && labelledRows('related', t('contacts.groupRelated'), t('contacts.addRelated'))}

        {showNotes && (
          <div>
            <FieldLabel icon={<NotePencil />}>{t('shell:contacts.itemNote')}</FieldLabel>
            <textarea value={draft.notes} onChange={(e) => update({ notes: e.target.value })} placeholder={t('contacts.notePlaceholder')} disabled={locked} maxLength={NOTE_MAX} rows={3} dir="auto" className={`${fieldClass} resize-y`} />
          </div>
        )}

        {/* The owner's own sections: each one a card, so its name, its fields
            and its own add link read as one thing apart from the contact's
            Add field and Add section below. ui-patterns.md section 187. */}
        {draft.sections.map((sec) => {
          const name = sec.title.trim();
          return (
            <div key={sec.id} className="rounded-lg border border-divider p-3">
              <div className="flex items-center gap-1.5">
                <Rows className="shrink-0 text-pn-muted" aria-hidden="true" />
                <input
                  value={sec.title}
                  onChange={(e) => patchSection(sec.id, { title: e.target.value })}
                  placeholder={t('contacts.sectionName')}
                  aria-label={t('contacts.sectionName')}
                  disabled={locked}
                  maxLength={VALUE_MAX}
                  autoComplete="off"
                  dir="auto"
                  className={`${fieldClass} font-medium`}
                />
                {!locked && (
                  <DeleteButton
                    kind="remove"
                    label={name ? t('contacts.removeSectionNamed', { name }) : t('contacts.removeSection')}
                    onConfirm={() => setSections(draft.sections.filter((x) => x.id !== sec.id))}
                  />
                )}
              </div>
              <CustomFieldList
                fields={sec.fields}
                types={CONTACT_FIELD_TYPES}
                locked={locked}
                plain
                nameMax={LABEL_MAX}
                valueMax={VALUE_MAX}
                onChange={(fields) => patchSection(sec.id, { fields })}
              />
              {sec.fields.some((f) => !isPublicField(f)) && (
                <p className="mt-1 text-meta text-pn-muted">{t('contacts.hiddenFieldsNote')}</p>
              )}
              {!locked && (
                <div className="mt-2 pt-2 border-t border-divider">
                  <button
                    type="button"
                    onClick={() => patchSection(sec.id, { fields: [...sec.fields, newContactField('text')] })}
                    className="inline-flex items-center gap-1.5 text-compact text-accent hover:underline"
                  >
                    <Plus />
                    {/* The link names its section, so it never reads as the
                        contact's own Add field; an unnamed section says so. */}
                    <span dir="auto">{name ? t('contacts.addFieldTo', { name }) : t('contacts.addFieldToSection')}</span>
                  </button>
                </div>
              )}
            </div>
          );
        })}

        <ButtonRow className="mt-1">
          <Button variant="secondary" icon={<Plus aria-hidden="true" />} onClick={(e) => openAddField(e.currentTarget)} disabled={locked}>
            {t('contacts.addField')}
          </Button>
          <Button variant="secondary" icon={<Rows aria-hidden="true" />} onClick={() => setSections([...draft.sections, newContactSection()])} disabled={locked}>
            {t('contacts.addSection')}
          </Button>
        </ButtonRow>

        <ContactExtras extras={draft.extras} editing />

        {/* PIN-protect toggle - the vault form's exact block. Omitted in Shared Spaces. */}
        {!shared && (
          <PinProtectToggle
            checked={pinProtected}
            pinConfigured={pinConfigured}
            onChange={onPinProtectedChange}
          />
        )}

        {saveError && <Callout tone="danger">{saveError}</Callout>}
        <ButtonRow>
          {!isNew && (
            <Button action="cancel" onClick={cancel} />
          )}
          <Button action="save" onClick={() => void save()} disabled={locked} keys={saveKeys} />
        </ButtonRow>
      </div>
      <DraftLeaveGuard id={noteId} dirty={dirty || !!picture} onDiscard={cancel} />
      <ContextMenu state={menu} onClose={() => setMenu(null)} />
    </div>
  );
}
