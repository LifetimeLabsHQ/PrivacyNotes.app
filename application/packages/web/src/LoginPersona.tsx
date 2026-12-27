/**
 * A login's persona in the login form: Use (link and fill), Link (link only),
 * the picker and the linked pill. Every change goes into the login's draft,
 * so nothing is written until Save. A persona behind the PIN waits for the gate.
 */
import { textMatcher } from './textMatch';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { BIP39_WORDS } from '@notes/shared';
import { Button } from './ui/Button';
import { Callout, EmptyState } from './ui/feedback';
import { PickerModal, RowChip } from './ui';
import { HoverLabel } from './HoverLabel';
import { ArrowUUpLeft, CaretDown, Lock, UserCircleDashed } from './icons';
import { PersonaAvatarLazy as PersonaAvatar } from './PersonaAvatarLazy';
import { PERSONAS_OFFERED } from './personaLaunch';
import { usePersonaLinks, type PersonaLinks } from './personaLinksContext';
import { fillLogin, personasByRecentUse, typedInLogin, type PersonaSummary } from './personaLinks';
import { loginPersonaId, withLoginPersona } from './loginBody';
import { parsePersonaBody } from './personaBody';
import { loadLocalSettings } from './userSettings';
import { useSharedSpacesContext } from './collab/SharedSpacesContext';
import { neutralSharedPwGen } from './passwordGen';
import type { LoginField } from './loginExtras';

/** A search field shows once there are more personas than this. */
const SEARCH_FROM = 5;

export function LoginPersona({ noteId, body, fields, isNew, locked, onBodyChange, onFieldsChange, chipSlot, questionSlot, compact = false, openSignal = 0 }: {
  noteId: string;
  body: string;
  fields: LoginField[];
  isNew: boolean;
  locked: boolean;
  onBodyChange: (id: string, body: string) => void;
  onFieldsChange: (fields: LoginField[]) => void;
  /** Portal slot in the tag/folder row beside Folder; renders inline when absent (standalone tests). */
  chipSlot?: HTMLElement | null;
  /** Where Replace what you typed? goes: a full-width row at the top of the login form. */
  questionSlot?: HTMLElement | null;
  /** On phones (< sm), keep the unlinked trigger in VaultAddBar instead of crowding the top tag row. */
  compact?: boolean;
  /** Incrementing this opens the persona picker from an external chip (e.g. VaultAddBar on phones). */
  openSignal?: number;
}) {
  const { t } = useTranslation('common');
  const links = usePersonaLinks();
  const { activeSpace } = useSharedSpacesContext();
  const inSharedSpace = activeSpace !== null;
  // The latest links and draft for callbacks that run after a PIN gate or a
  // new persona's save, when the values captured at the click are old.
  const linksRef = useRef<PersonaLinks | null>(links);
  linksRef.current = links;
  const draft = useRef({ body, fields });
  draft.current = { body, fields };
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [asking, setAsking] = useState<string | null>(null);

  useEffect(() => {
    if (openSignal > 0 && !locked && PERSONAS_OFFERED) setOpen(true);
  }, [openSignal, locked]);

  /** Link the draft to a persona, and fill it on a new login. */
  const apply = (personaId: string, replaceTyped: boolean, retried = false) => {
    const pBody = linksRef.current?.personaBody(personaId);
    if (pBody === null || pBody === undefined) {
      // Behind the PIN again (the window closed, before the index knew, or
      // Lock shut it): ask once more rather than do nothing. A persona the
      // index no longer holds went to Trash: nothing to fill.
      if (!retried && linksRef.current?.index.personas.has(personaId)) {
        linksRef.current.unlockThen(() => setTimeout(() => apply(personaId, replaceTyped, true), 0), personaId);
      }
      return;
    }
    const rawPwGen = loadLocalSettings().pwGen;
    const pwGen = inSharedSpace ? neutralSharedPwGen(rawPwGen) : rawPwGen;
    const r = fillLogin(draft.current.body, draft.current.fields, parsePersonaBody(pBody), personaId, pwGen, BIP39_WORDS, { replaceTyped, fill: isNew });
    onBodyChange(noteId, r.body);
    if (isNew) onFieldsChange(r.fields);
  };
  const close = () => { setOpen(false); setQuery(''); };
  const choose = (p: PersonaSummary) => {
    close();
    const go = () => {
      if (isNew && typedInLogin(draft.current.body, draft.current.fields)) setAsking(p.id);
      else apply(p.id, true);
    };
    if (p.gated) linksRef.current?.unlockThen(() => setTimeout(go, 0), p.id);
    else go();
  };
  const createAndUse = async () => {
    close();
    const id = await linksRef.current?.createPersona();
    if (!id) return;
    // The new persona reaches the index on the next render.
    setTimeout(() => {
      if (isNew && typedInLogin(draft.current.body, draft.current.fields)) setAsking(id);
      else apply(id, true);
    }, 0);
  };

  // A login Use for a new login made: fill once when it opens, after
  // VaultItem has reset its draft for the newly selected note.
  const pending = links?.pendingFill;
  useEffect(() => {
    if (!pending || pending.loginId !== noteId || locked) return;
    const timer = setTimeout(() => {
      linksRef.current?.clearPendingFill();
      apply(pending.personaId, true);
    }, 0);
    return () => clearTimeout(timer);
    // Once per pending fill for this login.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.loginId, pending?.personaId, noteId]);

  if (!links) return null;
  const linkedId = loginPersonaId(body);
  const linked = linkedId ? links.index.personas.get(linkedId) ?? null : null;
  const all = personasByRecentUse(links.index);
  // The one text matcher every list search uses: it folds accents, case and scripts.
  const match = query.trim() ? textMatcher(query.trim()) : null;
  const shown = match ? all.filter((p) => match(p.title) || match(p.email)) : all;

  // The persona chip matches the Folder chip in the tag row (RowChip, no Pro rocket so
  // Folder + Persona never double up rockets; New persona inside the picker carries it).
  const actionLabel = isNew ? t('personaForm.usePersona') : t('personaForm.linkPersona');
  const chip = linked ? (
    <RowChip
      icon={linked.gated
        ? <Lock aria-hidden="true" className="shrink-0" />
        : <PersonaAvatar style={linked.avatar.style} n={linked.avatar.n} icon={linked.avatar.icon} name={linked.name} size={16} decorative />}
      onClick={!locked && PERSONAS_OFFERED ? () => setOpen(true) : undefined}
      label={t('shell:vaultItem.badgePersona')}
      onRemove={!locked ? () => onBodyChange(noteId, withLoginPersona(body, null)) : undefined}
      removeLabel={t('personaForm.unlinkPersona')}
    >
      {linked.title}
    </RowChip>
  ) : !compact && !locked && PERSONAS_OFFERED ? (
    <HoverLabel label={actionLabel} position="below" className="inline-flex shrink-0">
      <RowChip
        icon={<UserCircleDashed className="shrink-0" />}
        empty
        onClick={() => setOpen(true)}
        label={actionLabel}
        trailing={<CaretDown size={9} className="shrink-0 opacity-70" />}
      >
        {t('shell:vaultItem.badgePersona')}
      </RowChip>
    </HoverLabel>
  ) : null;

  return (
    <>
      {chip && (chipSlot ? createPortal(chip, chipSlot) : chip)}
      {asking && ((callout) => (questionSlot ? createPortal(callout, questionSlot) : callout))(
        <Callout
          tone="info"
          title={t('personaForm.replaceTyped')}
          className="basis-full"
          action={
            <div className="flex flex-wrap gap-2">
              <Button action="confirm" onClick={() => { const id = asking; setAsking(null); apply(id, true); }}>{t('editor:find.replace')}</Button>
              <Button icon={<ArrowUUpLeft aria-hidden="true" />} variant="secondary" onClick={() => { const id = asking; setAsking(null); apply(id, false); }}>{t('personaForm.keep')}</Button>
            </div>
          }
        >
          {t('personaForm.replaceTypedBody')}
        </Callout>,
      )}
      {open && createPortal(
        <PickerModal
          title={isNew ? t('personaForm.usePersona') : t('personaForm.linkPersona')}
          icon={<UserCircleDashed />}
          onClose={close}
          search={all.length > SEARCH_FROM ? { value: query, onChange: setQuery, placeholder: t('personaForm.findPersona') } : undefined}
          footer={<Button action="create" pro={!!links.proLocked} onClick={() => { void createAndUse(); }}>{t('shell:contextMenu.newPersona')}</Button>}
        >
          <div className="flex flex-col py-1">
            {shown.length === 0 && (
              <EmptyState compact>{all.length === 0 ? t('personaForm.noPersonas') : t('personaForm.noPersonaMatch')}</EmptyState>
            )}
            {shown.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-label={p.title}
                onClick={() => choose(p)}
                className="flex items-center gap-3 rounded-md px-2 py-2 text-start hover:bg-pn/5"
              >
                {p.gated ? <Lock aria-hidden="true" /> : <PersonaAvatar style={p.avatar.style} n={p.avatar.n} icon={p.avatar.icon} name={p.name} size={32} decorative />}
                <span className="min-w-0 flex-1">
                  <span className="block text-body text-pn truncate">{p.title}</span>
                  {!p.gated && (
                    <span className="block text-small text-pn-muted truncate">
                      {[p.email, t('personaForm.loginCount', { count: p.logins })].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
        </PickerModal>,
        document.body,
      )}
    </>
  );
}
