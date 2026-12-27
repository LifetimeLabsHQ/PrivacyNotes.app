import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import {
  buildContactBody,
  contactDisplayName,
  contactFullName,
  contactInitialsFor,
  contactSecondLine,
  formatAddressLines,
  formatContactDate,
  isAddressEmpty,
  normalizeContactName,
  parseContactBody,
  smsHref,
  telHref,
  type Contact,
  BIRTHDAY_LABEL,
} from './contactBody';
import { getNote } from './notesRepo';
import { TITLE_MAX_LENGTH, type ContactEdit } from './useNoteEditing';
import type { PreparedImage } from './imageStore';
import { ContactExtras, ContactForm, withTrailingBlank, type RelatedContact } from './ContactForm';
import { mergeVaultDraft } from './vaultBody';
import { ContactChip } from './NoteRow';
import { useCopyToClipboard } from './clipboard';
import { openExternal } from './openExternal';
import { dateOrderSetting, useDateFormatKey, writtenDateLocale } from './intlFormat';
import { HoverLabel } from './HoverLabel';
import { ArrowSquareOut, At, Cake, Calendar, ChatCircle, EnvelopeSimple, Globe, MapPin, Phone, User, Users } from './icons';
import { DETAIL_COLUMN, DETAIL_TILE_PX, DetailAction, DetailCopyAction, DetailGroup, DetailHero, DetailLink, DetailNotes, DetailRow } from './detailPane';
import { openMediaViewer } from './mediaRefs';
import { readLocation } from './noteLocation';
import { CustomFieldRow } from './CustomFields';


/** A stored contact with nothing in it: the New state. */
function isContactEmpty(c: Contact): boolean {
  return (
    !contactFullName(c) &&
    !c.nickname.trim() &&
    !c.org.trim() &&
    !c.jobTitle.trim() &&
    c.phones.length === 0 &&
    c.emails.length === 0 &&
    c.addresses.length === 0 &&
    c.urls.length === 0 &&
    c.profiles.length === 0 &&
    c.dates.length === 0 &&
    c.related.length === 0 &&
    !c.notes.trim() &&
    c.sections.length === 0 &&
    c.extras.length === 0
  );
}

/** The form's draft: the stored contact plus the blank row each repeating group keeps. */
function toDraft(c: Contact): Contact {
  return {
    ...c,
    phones: withTrailingBlank(c.phones, 'mobile'),
    emails: withTrailingBlank(c.emails, 'home'),
    urls: c.urls.length ? withTrailingBlank(c.urls, 'homepage') : [],
    profiles: c.profiles.length ? withTrailingBlank(c.profiles, '') : [],
    dates: c.dates.length ? withTrailingBlank(c.dates, 'other') : [],
    related: c.related.length ? withTrailingBlank(c.related, 'other') : [],
  };
}

/**
 * Contact body. Edit guards the dialer tap; edits wait in a draft for Done,
 * Cancel drops them. The header's title field writes live; Done fills it from
 * the name fields only while it is empty or still the last derived name.
 */
export function ContactItem({
  note,
  notes,
  onRevealNote,
  isTrash,
  onDraftName,
  onBodyChange,
  onPinProtectedChange,
  onShowOnMap,
  placesPro = false,
  readNote,
  shared = false,
}: {
  note: LocalNote;
  notes?: readonly LocalNote[];
  onRevealNote?: (note: LocalNote) => void;
  isTrash: boolean;
  /** The name the draft spells, reported on every keystroke so the header can
   *  show it while it is typed. '' whenever the form is not open. */
  onDraftName: (name: string) => void;
  onBodyChange: (id: string, build: ContactEdit, image?: PreparedImage) => void | Promise<boolean | void>;
  onPinProtectedChange: (id: string, value: boolean) => void;
  onShowOnMap?: () => void;
  placesPro?: boolean;
  /** Optional isolated reader (Shared Spaces) so validation never reads private `notesRepo`. */
  readNote?: (id: string) => LocalNote | undefined;
  /** True inside a Shared Space: omits unsupported PIN locks and private-vault photo storage. */
  shared?: boolean;
}) {
  const { t } = useTranslation('shell');
  const saved = useMemo(() => parseContactBody(note.body), [note.body]);
  const isNew = isContactEmpty(saved);
  const [editing, setEditing] = useState(isNew);
  const [draft, setDraft] = useState<Contact>(() => toDraft(saved));
  const [draftPinProtected, setDraftPinProtected] = useState(note.pinProtected === 1);
  const [saveError, setSaveError] = useState('');
  // The stored contact the form opened on, as the form itself would write it,
  // so Save changes only the fields that were edited here.
  const baseBodyRef = useRef(buildContactBody(toDraft(saved)));

  // A remote edit lands in the draft only while nobody is typing into it.
  useEffect(() => {
    if (!editing) {
      baseBodyRef.current = buildContactBody(toDraft(saved));
      setDraft(toDraft(saved));
      setDraftPinProtected(note.pinProtected === 1);
    }
  }, [saved, note.pinProtected, editing]);

  // Hand the header the name being typed, so it appears at the top as the name
  // fields are filled in. A REPORT, never a write: the draft is buffered and
  // Cancel drops it, so a title stored from a keystroke would outlive the edit
  // that spelled it. The header shows it in grey, and Done makes it the title.
  useEffect(() => {
    onDraftName(editing ? contactDisplayName('', draft) : '');
  }, [draft, editing, onDraftName]);

  // Leaving the contact takes the reported name with it, so the next note in
  // the pane cannot inherit a name that was typed into this one.
  useEffect(() => () => onDraftName(''), [onDraftName]);

  // A note switch resets everything: the component is keyed by note id in
  // NoteEditorPane, so this covers a same-id refresh too.
  useEffect(() => {
    const c = parseContactBody(note.body);
    setEditing(isContactEmpty(c));
    baseBodyRef.current = buildContactBody(toDraft(c));
    setDraft(toDraft(c));
    setDraftPinProtected(note.pinProtected === 1);
    setSaveError('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  const locked = isTrash || note.locked === 1;

  // The pane's notes already exclude closed sections. Never copy a PIN contact's
  // name into another card, even during its unlock window.
  const picking = editing && draft.related.length > 0;
  const canLink = !shared && !!onRevealNote;
  const contacts = useMemo(() => {
    const choices = new Map<string, RelatedContact>();
    if (!canLink || !notes) return choices;
    const linked = new Set(saved.related.map((r) => r.contactId).filter(Boolean));
    if (!picking && !linked.size) return choices;
    for (const n of notes) {
      if (n.type !== 'contact' || n.id === note.id || n.deleted || n.trashed || n.pinProtected) continue;
      if (!linked.has(n.id) && (!picking || n.archived)) continue;
      const c = parseContactBody(n.body);
      const name = contactDisplayName(n.title, c);
      if (name) choices.set(n.id, { note: n, name, hint: contactSecondLine(c), search: normalizeContactName(name) });
    }
    return choices;
  }, [notes, note.id, canLink, picking, saved.related]);

  const saving = useRef(false);
  const latest = useRef({ draft, draftPinProtected });
  latest.current = { draft, draftPinProtected };
  const merge = useCallback((current: LocalNote, edited: Contact) => {
    const stored = parseContactBody(current.body);
    const body = mergeVaultDraft(baseBodyRef.current, buildContactBody(edited), buildContactBody(toDraft(stored)));
    const next = parseContactBody(body);
    if (isContactEmpty(next)) return null;
    const title = current.title.trim();
    const automatic = !title || title === contactDisplayName('', stored);
    const name = contactDisplayName('', next).slice(0, TITLE_MAX_LENGTH);
    return automatic && name && name !== title ? { body, title: name } : { body };
  }, []);
  const validate = useCallback(async () => {
    // Avoid preparing a photo-only draft. The write checks again after the photo is ready.
    if (merge(note, draft)) return true;
    const stored = readNote ? readNote(note.id) : await getNote(note.id).catch(() => undefined);
    if (stored && merge(stored, draft)) return true;
    setSaveError(t('contacts.fillOne'));
    return false;
  }, [draft, merge, note, readNote, t]);
  const handleSave = useCallback(async (picture?: { image: PreparedImage; bytes: number }) => {
    if (saving.current || locked) return;
    const effPicture = shared ? undefined : picture;
    const edited = effPicture ? { ...draft, photo: 'pn:img/' + effPicture.image.uuid, photoBytes: effPicture.bytes } : draft;
    setSaveError('');
    saving.current = true;
    let empty = false;
    try {
      const written = await onBodyChange(note.id, (current) => {
        const patch = merge(current, edited);
        empty = !patch;
        return patch;
      }, effPicture?.image);
      if (empty) setSaveError(t('contacts.fillOne'));
      if (written === false || empty) return;
    } catch {
      // The editing hook reports the error. Keep this draft available to retry.
      return;
    } finally {
      saving.current = false;
    }
    // Typing while the write runs belongs to the next save.
    if (latest.current.draft !== draft || (!shared && latest.current.draftPinProtected !== draftPinProtected)) return;
    if (!shared && draftPinProtected !== (note.pinProtected === 1)) {
      onPinProtectedChange(note.id, draftPinProtected);
    }
    setEditing(false);
  }, [locked, shared, draft, draftPinProtected, note.id, note.pinProtected, onBodyChange, onPinProtectedChange, merge, t]);

  const handleCancel = useCallback(() => {
    setDraft(toDraft(saved));
    setDraftPinProtected(note.pinProtected === 1);
    setSaveError('');
    setEditing(false);
  }, [saved, note.pinProtected]);

  const handleEdit = useCallback(() => {
    setDraft(toDraft(saved));
    setDraftPinProtected(note.pinProtected === 1);
    setEditing(true);
  }, [saved, note.pinProtected]);

  if (!editing && !isNew) {
    return (
      <div className={`flex-1 overflow-y-auto p-6 ${DETAIL_COLUMN}`}>
        <ContactView note={note} contact={saved} contacts={contacts} onRevealNote={onRevealNote}
          locked={locked} shared={shared} onEdit={handleEdit} onShowOnMap={onShowOnMap} placesPro={placesPro} />
      </div>
    );
  }

  return (
    <div className={`flex-1 flex flex-col min-h-0 ${DETAIL_COLUMN}`}>
      <ContactForm
        noteId={note.id}
        title={contactDisplayName(note.title, draft)}
        draft={draft}
        contacts={contacts}
        dirty={buildContactBody(draft) !== baseBodyRef.current || (!shared && draftPinProtected !== (note.pinProtected === 1))}
        onDraftChange={setDraft}
        locked={locked}
        shared={shared}
        pinProtected={draftPinProtected}
        onPinProtectedChange={setDraftPinProtected}
        validate={validate}
        onSave={handleSave}
        onCancel={handleCancel}
        isNew={isNew}
        saveError={saveError}
      />
    </div>
  );
}

/** The address a website or profile value opens, or null when it is not a web address. */
function webHref(value: string): string | null {
  const v = value.trim();
  if (/^https?:\/\//i.test(v)) return v;
  if (/^www\./i.test(v)) return `https://${v}`;
  return null;
}

function ContactView({ note, contact, contacts, onRevealNote, locked, shared = false, onEdit, onShowOnMap, placesPro = false }: {
  note: LocalNote;
  contact: Contact;
  contacts: ReadonlyMap<string, RelatedContact>;
  onRevealNote?: (note: LocalNote) => void;
  locked: boolean;
  shared?: boolean;
  onEdit: () => void;
  onShowOnMap?: () => void;
  placesPro?: boolean;
}) {
  const { t } = useTranslation('shell');
  useDateFormatKey();
  const { copy, copied } = useCopyToClipboard();
  const locale = writtenDateLocale();
  const dateOrder = dateOrderSetting();
  const name = contactDisplayName(note.title, contact) || t('contacts.unnamed');
  const subtitle = [contact.jobTitle.trim(), contact.org.trim()].filter(Boolean).join(', ');
  const labelText = (label: string) => (label ? t(`contacts.labels.${label}`, { defaultValue: label }) : '');

  const copyAction = (value: string, key: string) => (
    <DetailCopyAction value={value} id={key} copied={copied} onCopy={copy} label={t('common:actions.copy')} />
  );

  const group = (heading: string, rows: React.ReactNode) => <DetailGroup heading={heading}>{rows}</DetailGroup>;

  const nameRows: React.ReactNode[] = [];
  if (contact.nickname.trim()) nameRows.push(<DetailRow key="nick" icon={<User />} label={t('contacts.nickname')}>{contact.nickname}</DetailRow>);
  const phonetic = [contact.phonetic.first, contact.phonetic.middle, contact.phonetic.last].map((s) => s.trim()).filter(Boolean).join(' ');
  if (phonetic) nameRows.push(<DetailRow key="phon" icon={<User />} label={t('contacts.itemPhonetic')}>{phonetic}</DetailRow>);
  const full = contactFullName(contact);
  if (full && full !== name) nameRows.push(<DetailRow key="full" icon={<User />} label={t('shell:contacts.menuName')}>{full}</DetailRow>);
  if (contact.department.trim()) nameRows.push(<DetailRow key="dept" icon={<User />} label={t('contacts.department')}>{contact.department}</DetailRow>);

  return (
    <div>
      {/* Hero: the chip the row draws, the name, the job and the company. */}
      <DetailHero
        tile={!shared && contact.photo ? (
          <HoverLabel label={t('contacts.showPhoto')} position="end">
            <button
              type="button"
              // The shared viewer, as a list of one: the photo at its stored
              // size, never scaled up. ui-patterns.md section 98.
              onClick={() => openMediaViewer({ items: [{ src: contact.photo, noteId: note.id, name, mime: '' }], index: 0 })}
              aria-label={t('contacts.showPhoto')}
              className="shrink-0 rounded-full hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent transition"
            >
              <ContactChip name={name} initials={contactInitialsFor(note.title, contact)} photo={contact.photo} size={DETAIL_TILE_PX} />
            </button>
          </HoverLabel>
        ) : (
          <ContactChip name={name} initials={contactInitialsFor(note.title, contact)} photo={shared ? '' : contact.photo} size={DETAIL_TILE_PX} />
        )}
        title={name}
        subtitle={subtitle ? <div className="text-body text-pn-muted truncate" dir="auto">{subtitle}</div> : undefined}
        onEdit={locked ? undefined : onEdit}
        editLabel={t('common:actions.edit')}
      />

      {contact.phones.length > 0 && group(t('contacts.groupPhone'), contact.phones.map((p, i) => (
        <DetailRow
          key={`ph${i}`}
          icon={<Phone />}
          label={labelText(p.label)}
          actions={
            <>
              <DetailAction label={t('contacts.call')} href={telHref(p.value)}><Phone /></DetailAction>
              <DetailAction label={t('contacts.message')} href={smsHref(p.value)}><ChatCircle /></DetailAction>
              {copyAction(p.value, `ph${i}`)}
            </>
          }
        >
          {/* The number itself dials: tapping it must call, never edit. */}
          <a href={telHref(p.value)} className="text-accent hover:underline" dir="ltr">{p.value}</a>
        </DetailRow>
      )))}

      {contact.emails.length > 0 && group(t('contacts.groupEmail'), contact.emails.map((e, i) => (
        <DetailRow
          key={`em${i}`}
          icon={<EnvelopeSimple />}
          label={labelText(e.label)}
          actions={
            <>
              <DetailAction label={t('contacts.sendEmail')} href={`mailto:${e.value}`}><EnvelopeSimple /></DetailAction>
              {copyAction(e.value, `em${i}`)}
            </>
          }
        >
          <a href={`mailto:${e.value}`} className="text-accent hover:underline break-all" dir="ltr">{e.value}</a>
        </DetailRow>
      )))}

      {contact.addresses.length > 0 && group(t('contacts.groupAddress'), contact.addresses.map((a, i) => {
        const lines = formatAddressLines(a);
        const canShowOnMap = Boolean(
          onShowOnMap && (!isAddressEmpty(a) || readLocation(note.trackers)),
        );
        return (
          <DetailRow
            key={`ad${i}`}
            icon={<MapPin />}
            label={labelText(a.label)}
            multiline
            actions={
              <>
                {canShowOnMap && (
                  <DetailAction label={t('notes:location.showOnMap')} pro={placesPro} onClick={onShowOnMap}>
                    <MapPin />
                  </DetailAction>
                )}
                {copyAction(lines.join('\n'), `ad${i}`)}
              </>
            }
          >
            <span className="whitespace-pre-line">{lines.join('\n')}</span>
          </DetailRow>
        );
      }))}

      {contact.urls.length > 0 && group(t('contacts.groupWebsite'), contact.urls.map((u, i) => {
        const href = webHref(u.value) ?? `https://${u.value.trim()}`;
        return (
          <DetailRow
            key={`url${i}`}
            icon={<Globe />}
            label={labelText(u.label)}
            actions={
              <>
                <DetailAction label={t('contacts.open')} onClick={() => openExternal(href, { browser: true })}><ArrowSquareOut /></DetailAction>
                {copyAction(u.value, `url${i}`)}
              </>
            }
          >
            <DetailLink href={href}>{u.value}</DetailLink>
          </DetailRow>
        );
      }))}

      {contact.profiles.length > 0 && group(t('shell:contacts.labels.profile'), contact.profiles.map((p, i) => {
        const href = webHref(p.value);
        return (
          <DetailRow
            key={`pr${i}`}
            icon={<At />}
            label={labelText(p.label)}
            actions={
              <>
                {href && <DetailAction label={t('contacts.open')} onClick={() => openExternal(href, { browser: true })}><ArrowSquareOut /></DetailAction>}
                {copyAction(p.value, `pr${i}`)}
              </>
            }
          >
            {href ? <DetailLink href={href}>{p.value}</DetailLink> : <span className="break-all" dir="ltr">{p.value}</span>}
          </DetailRow>
        );
      }))}

      {contact.dates.length > 0 && group(t('contacts.groupDates'), contact.dates.map((d, i) => (
        <DetailRow key={`dt${i}`} icon={d.label === BIRTHDAY_LABEL ? <Cake /> : <Calendar />} label={labelText(d.label)}>{formatContactDate(d.value, locale, dateOrder)}</DetailRow>
      )))}

      {contact.related.length > 0 && group(t('contacts.groupRelated'), contact.related.map((row, i) => {
        const target = row.contactId ? contacts.get(row.contactId) : undefined;
        const value = target?.name ?? row.value;
        return (
          <DetailRow key={i} icon={<Users />} label={labelText(row.label)} actions={copyAction(value, `rel${i}`)}>
            {target && onRevealNote ? (
              <button type="button" className="max-w-full break-words text-start text-accent hover:underline" onClick={() => onRevealNote(target.note)}>
                {value}
              </button>
            ) : value}
          </DetailRow>
        );
      }))}

      {nameRows.length > 0 && group(t('shell:contacts.menuName'), nameRows)}

      {contact.notes.trim() && <DetailNotes heading={t('shell:contacts.itemNote')}>{contact.notes}</DetailNotes>}

      {/* The owner's own sections (#757), in the order the form keeps them. */}
      {contact.sections.map((sec) => (
        <DetailGroup key={sec.id} heading={sec.title || t('auth:loginForm.customFieldsLabel')}>
          {sec.fields.map((f) => <CustomFieldRow key={f.id} field={f} copy={copy} copied={copied} />)}
        </DetailGroup>
      ))}

      <ContactExtras extras={contact.extras} />
    </div>
  );
}
