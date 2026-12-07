/**
 * A persona's read view: its picture, "Made up" beside the badge, its rows under the form's four headings, the
 * logins that use it. Lazy-loaded with PersonaForm.
 * Spec: docs/contrib/personas.md (sections 6.3, 8, 15.1)
 */
import { usePersonaLinks } from './personaLinksContext';
import { EmptyState } from './ui/feedback';
import { Fragment, useState, type ReactNode } from 'react';
import { VaultExpiryBadge } from './VaultExpiryBadge';
import { vaultExpiryDay, vaultExpiryStatus } from './vaultExpiry';
import { HoverLabel } from './HoverLabel';
import { useTranslation } from 'react-i18next';
import { Briefcase, GenderIntersex, Heart, Key, Palette, Buildings, Calendar, Envelope, Globe, MapPin, Password, Phone, Quotes, User, UserCircle } from './icons';
import { type CopyFn } from './clipboard';
import type { LocalNote } from './db';
import { DETAIL_COLUMN, DetailCopyAction, DetailGroup, DetailHero, DetailNotes, DetailRow } from './detailPane';
import { CustomFieldRow, LargeViewAction, RevealAction } from './CustomFields';
import { MASKED_SECRET } from './PasswordText';
import { effectiveDateOrder, formatDay, toLocalIso } from './intlFormat';
import { formatOrderedIsoDay } from './localDate';
import { GroupHeading } from './formFields';
import { personaExtrasOf } from './loginExtras';
import { parsePersonaBody, personaAddressLines, personaAddressText, personaFullName } from './personaBody';
import { Button } from './ui/Button';
import { activeLocale } from './i18n';
import { PersonaAvatar } from './PersonaAvatar';
import { PersonaAvatarPicker } from './PersonaAvatarPicker';

/** Read-only view of a persona (lazy-loaded with PersonaForm). */
export function PersonaViewBody({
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
  /** The reminder line beside the expiry date, as an Identity's view shows it. */
  expiryAlertNote?: ReactNode;
  files: ReactNode;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  /** The PIN shown, held by the view mode so its R key toggles it (useVaultViewShortcuts), as the other kinds' views do. */
  revealed: boolean;
  onToggleReveal: () => void;
  onLargeView: (title: string, value: string) => void;
}) {
  const expiryDay = vaultExpiryDay(note);
  const expiryStatus = expiryDay ? vaultExpiryStatus(expiryDay, toLocalIso(new Date())) : null;
  const { t } = useTranslation('shell');
  const links = usePersonaLinks();
  const data = parsePersonaBody(note.body);
  const [pictureOpen, setPictureOpen] = useState(false);
  const pinVisible = revealed || peek;
  const tip = (id: string, label: string) => (copied === id ? t('vaultItem.copied') : t('vaultItem.copyField', { label }));
  const fullName = personaFullName(data);
  const addressLines = personaAddressLines(data, activeLocale());
  const addressText = personaAddressText(data, activeLocale());
  // A plain row: the value and its copy button, as every row of the other vault kinds has.
  const row = (id: string, label: string, icon: ReactNode, value: string, opts: { ltr?: boolean; noCopy?: boolean; keys?: string } = {}) =>
    value ? (
      <DetailRow
        key={id}
        label={label}
        icon={icon}
        actions={opts.noCopy ? undefined : <DetailCopyAction value={value} id={id} copied={copied} onCopy={copy} label={tip(id, label)} keys={opts.keys} />}
      >
        <span className="break-words" dir={opts.ltr ? 'ltr' : 'auto'}>{value}</span>
      </DetailRow>
    ) : null;
  // A section of the view under its heading, left out when none of its rows has a value.
  const group = (heading: string, rows: ReactNode[], className = '') =>
    rows.some(Boolean) ? <div className={className}><DetailGroup heading={heading}>{rows.map((r, i) => <Fragment key={i}>{r}</Fragment>)}</DetailGroup></div> : null;

  return (
    <div className={`flex-1 overflow-y-auto p-6 ${DETAIL_COLUMN}`}>
      <DetailHero
        tile={
          // The picture opens its window, to save or copy it.
          <HoverLabel label={t('common:personaForm.showPicture')} position="end">
            <button type="button" aria-label={t('common:personaForm.showPicture')} onClick={() => setPictureOpen(true)} className="shrink-0 rounded-xl hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent transition">
              <PersonaAvatar style={data.avatar.style} n={data.avatar.n} name={fullName || data.displayName} size={48} decorative />
            </button>
          </HoverLabel>
        }
        title={note.title || fullName || t('vaultItem.untitledPersona')}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {badge}
            <span className="text-meta text-pn-muted">{t('common:personaForm.madeUp')}</span>
            <VaultExpiryBadge status={expiryStatus} />
          </span>
        }
        onEdit={onEdit}
        editLabel={t('common:actions.edit')}
        editKeys={showKeyHints && !locked ? 'E' : undefined}
      />

      {pictureOpen && (
        <PersonaAvatarPicker style={data.avatar.style} n={data.avatar.n} name={fullName || data.displayName} onClose={() => setPictureOpen(false)} />
      )}

      <div className="mt-1 flex flex-col">
        {group(t('common:personaForm.sectionBasics'), [
        row('name', t('vaultItem.fieldName'), <User />, fullName),
        row('displayName', t('common:personaForm.displayName'), <UserCircle />, data.displayName),
        data.birthDate && (
          <DetailRow label={t('common:identityForm.birthDate')} icon={<Calendar />}
            // Copied as the form copies it: numeric, in Settings > Calendar's order, for a site's date field.
            actions={<DetailCopyAction value={/^\d{4}-\d{2}-\d{2}$/.test(data.birthDate) ? formatOrderedIsoDay(data.birthDate, effectiveDateOrder()) : data.birthDate} id="birthDate" copied={copied} onCopy={copy} label={tip('birthDate', t('common:identityForm.birthDate'))} />}>
            <span dir="ltr">{/^\d{4}-\d{2}-\d{2}$/.test(data.birthDate) ? formatDay(data.birthDate, 'date') : data.birthDate}</span>
          </DetailRow>
        ),
        row('gender', t('common:personaForm.gender'), <GenderIntersex />, data.gender),
        ])}
        {group(t('common:personaForm.sectionAccount'), [
        row('username', t('auth:loginForm.modeUsername'), <User />, data.username, { ltr: true, keys: showKeyHints && !data.email ? 'U' : undefined }),
        row('email', t('contacts.groupEmail'), <Envelope />, data.email, { ltr: true, keys: showKeyHints ? 'U' : undefined }),
        data.pin && (
          <DetailRow
            label={t('security:modal.tabPin')}
            icon={<Password />}
            actions={
              <>
                <RevealAction shown={pinVisible} keys={peekKeys} onToggle={onToggleReveal} />
                <LargeViewAction keys={showKeyHints ? 'V' : undefined} onClick={() => onLargeView(t('security:modal.tabPin'), data.pin)} />
                <DetailCopyAction value={data.pin} id="pin" copied={copied} onCopy={copy} secret label={tip('pin', t('security:modal.tabPin'))} keys={showKeyHints ? 'P' : undefined} />
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider">{pinVisible ? data.pin : MASKED_SECRET}</span>
          </DetailRow>
        ),
        row('phone', t('contacts.groupPhone'), <Phone />, data.phone, { ltr: true }),
        ], 'order-first sm:order-none')}
        {group(t('contacts.groupAddress'), [
        addressLines.length > 0 && (
          <DetailRow
            label={t('contacts.groupAddress')}
            icon={<MapPin />}
            actions={<DetailCopyAction value={addressText} id="address" copied={copied} onCopy={copy}
              label={copied === 'address' ? t('vaultItem.copied') : t('common:identityForm.copyFullAddress')} keys={showKeyHints ? 'L' : undefined} />}
          >
            <div className="space-y-0.5" dir="auto">{addressLines.map((line, i) => <div key={i}>{line}</div>)}</div>
          </DetailRow>
        ),
        ])}
        {group(t('common:personaForm.sectionProfile'), [
        row('occupation', t('contacts.jobTitle'), <Briefcase />, data.occupation),
        row('company', t('contacts.company'), <Buildings />, data.company),
        row('language', t('notes:settings.languageLabel'), <Globe />, data.language),
        row('favoriteColor', t('common:personaForm.favoriteColor'), <Palette />, data.favoriteColor),
        row('hobby', t('common:personaForm.hobby'), <Heart />, data.hobby),
        row('bio', t('common:personaForm.bio'), <Quotes />, data.bio),
        ])}
      </div>

      <div className="mt-3">
        {expiryDay && (
          <DetailRow label={t('vaultItem.fieldExpires')} icon={<Calendar />}>
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>{formatDay(expiryDay, 'date')}</span>
              <VaultExpiryBadge status={expiryStatus} />
              {expiryAlertNote}
            </span>
          </DetailRow>
        )}

        {personaExtrasOf(note.trackers).fields.map((f) => (
          <CustomFieldRow key={f.id} field={f} copy={copy} copied={copied} peek={peek} peekKeys={peekKeys} onLargeView={onLargeView} />
        ))}
      </div>

      {/* The logins made with this persona, and a new one. Spec: docs/contrib/personas.md (section 6.3) */}
      {links && note.trashed !== 1 && (
        <section className="mt-6 space-y-2">
          <GroupHeading>{t('common:personaForm.loginsUsing')}</GroupHeading>
          {links.index.loginsOf(note.id).map((l) => (
            <button key={l.id} type="button" aria-label={l.title || t('vaultItem.untitledLogin')} onClick={() => links.openNote(l.id)} className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-start hover:bg-pn/5">
              <Key aria-hidden="true" className="text-accent" />
              <span className="min-w-0 flex-1">
                <span className="block text-body text-pn truncate">{l.title || t('vaultItem.untitledLogin')}</span>
                {l.username && <span className="block text-small text-pn-muted truncate">{l.username}</span>}
              </span>
            </button>
          ))}
          {links.index.loginsOf(note.id).length === 0 && links.index.gatedLogins === 0 && (
            <EmptyState compact flush>{t('common:personaForm.loginsNone')}</EmptyState>
          )}
          {links.index.gatedLogins > 0 && <p className="text-small text-pn-muted">{t('common:personaForm.gatedLogins')}</p>}
          {!locked && (
            <Button action="create" onClick={() => links.newLoginFor(note.id)} className="w-full justify-center">{t('common:personaForm.useForNewLogin')}</Button>
          )}
        </section>
      )}

      {data.notes && <DetailNotes heading={t('common:cardForm.notes')} markdown>{data.notes}</DetailNotes>}
      {files}
    </div>
  );
}
