import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSaveHotkey } from './useSaveHotkey';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import { LoginForm, parseLoginBody } from './LoginForm';
import { CardForm, parseCardBody } from './CardForm';
import { SshKeyForm } from './SshKeyForm';
import { proUnlocked } from './demo';
import { derivePersonaTitle, parsePersonaBody } from './personaBody';
import { VAULT_EMPTY_BODIES } from './notesViewUtils';
import { DETAIL_COLUMN } from './detailPane';
import { useCopyToClipboard } from './clipboard';
import { parseTotpInput } from '@notes/shared';
import { cardExtrasOf, hasLoginExtras, identityExtrasOf, loginExtrasOf, sshExtrasOf, wifiExtrasOf, withCardExtras, withIdentityExtras, withLoginExtras, withSshExtras, withWifiExtras, type LoginExtras, withPersonaExtras, personaExtrasOf } from './loginExtras';
import type { UpgradeTrigger } from './UpgradeModal';
import { mergeVaultDraft } from './vaultBody';
import { LargeSecretModal, type LargeSecretCharView } from './LargeSecretModal';
import { ConfirmModal } from './ConfirmModal';
import { setVaultLeaveGuard } from './editorMergeGuard';
import { useSingleKeys } from './singleKeys';
import { useIsTouchDevice } from './useIsMobile';
import { useDateFormatKey } from './intlFormat';
import { cardExpiryDay, storedVaultExpiryDay, vaultExpiryAlertsOf, withVaultExpiry, type VaultDayAlert } from './vaultExpiry';
import { Favicon } from './vaultItem/Favicon';
import { PEEK_KEY_CAP, useHoldPeek } from './vaultItem/viewKeys';
import { CardViewMode, IdentityViewMode, LoginViewMode, PersonaViewMode, SshKeyViewMode, WifiViewMode } from './vaultItem/ViewModes';

// Own chunk: it brings the editor's file chip, which only an item's Files section needs.
const VaultFiles = lazy(() => import('./VaultFiles'));
const IdentityForm = lazy(() => import('./vaultPeopleForms').then((m) => ({ default: m.IdentityForm })));
const PersonaForm = lazy(() => import('./vaultPeopleForms').then((m) => ({ default: m.PersonaForm })));
const WifiForm = lazy(() => import('./WifiForm').then((m) => ({ default: m.WifiForm })));

function isEmptyVaultBody(body: string, type: string): boolean {
  const empty = VAULT_EMPTY_BODIES[type];
  if (!empty) return false;
  return body === empty;
}

/* A new item opens in edit mode. Edits stay in a local draft until Save
 * commits them to the note store; Cancel drops the draft. */
export interface VaultItemProps {
  note: LocalNote;
  isTrash: boolean;
  onTitleChange: (id: string, title: string) => void;
  /** Commit the form: the body, and for a login the tracker map carrying its
   *  custom fields and extra websites. Resolves false when refused. */
  onSave: (id: string, body: string, trackers?: Record<string, unknown>) => Promise<boolean>;
  onPinProtectedChange: (id: string, value: boolean) => void;
  /** Pro gates read it through proUnlocked; a badge stays on plain !isPro so
   *  demo keeps advertising the feature it unlocks. */
  isPro: boolean | null;
  onOpenUpgrade: (trigger: UpgradeTrigger) => void;
  /** Settings › Calendar default Vault expiration alert, or null for none. */
  defaultVaultAlert?: VaultDayAlert | null;
  /** A persona's draft name, for the title bar's hint while the form is open ('' when not editing). */
  onDraftName?: (name: string) => void;
  /** Portal slot in the tag/folder row beside Folder for a login's Persona chip. */
  personaChipSlot?: HTMLElement | null;
  onViewingChange?: (id: string | null) => void; // The id in View mode (the pane locks the title), null while editing.
}

function vaultExtrasOf(type: LocalNote['type'], trackers: Record<string, unknown> | undefined): LoginExtras {
  if (type === 'login') return loginExtrasOf(trackers);
  if (type === 'card') return { extraUrls: [], fields: cardExtrasOf(trackers).fields };
  if (type === 'ssh-key') return { extraUrls: [], fields: sshExtrasOf(trackers).fields };
  if (type === 'identity') return { extraUrls: [], fields: identityExtrasOf(trackers).fields };
  if (type === 'wifi') return { extraUrls: [], fields: wifiExtrasOf(trackers).fields };
  if (type === 'persona') return { extraUrls: [], fields: personaExtrasOf(trackers).fields };
  return { extraUrls: [], fields: [] };
}

export function VaultItem({
  note,
  isTrash,
  onTitleChange,
  onSave,
  onPinProtectedChange,
  isPro,
  onOpenUpgrade,
  defaultVaultAlert = null,
  onDraftName,
  personaChipSlot = null,
  onViewingChange,
}: VaultItemProps) {
  const { t } = useTranslation('shell');
  useDateFormatKey();
  const isNew = isEmptyVaultBody(note.body, note.type)
    && !hasLoginExtras(vaultExtrasOf(note.type, note.trackers))
    && !storedVaultExpiryDay(note.trackers);
  const [editing, setEditing] = useState(isNew);
  // The title is not buffered: the note title bar writes note.title live, and
  // a buffered copy would overwrite the live title on Save.
  const [draftBody, setDraftBody] = useState(note.body);
  const [draftExtras, setDraftExtras] = useState<LoginExtras>(() => vaultExtrasOf(note.type, note.trackers));
  const [draftExpiryDay, setDraftExpiryDay] = useState<string | null>(() => storedVaultExpiryDay(note.trackers));
  const [draftExpiryAlerts, setDraftExpiryAlerts] = useState<VaultDayAlert[] | undefined>(() => vaultExpiryAlertsOf(note.trackers));
  const [saving, setSaving] = useState(false);
  // PIN-protect is a draft too: committing it at once locks the note, which
  // unmounts VaultItem and loses the unsaved draft outside the unlock window.
  const [draftPinProtected, setDraftPinProtected] = useState(note.pinProtected === 1);
  // A persona's name, the title Save gives it, shows in the empty title, in the
  // form and in the view, as a contact's draft name does (ContactItem).
  useEffect(() => {
    if (note.type !== 'persona' || !onDraftName) return;
    onDraftName(derivePersonaTitle(parsePersonaBody(editing ? draftBody : note.body)));
  }, [note.type, note.body, editing, draftBody, onDraftName]);
  useEffect(() => () => onDraftName?.(''), [onDraftName]);
  const { copy, copied } = useCopyToClipboard();
  const [saveError, setSaveError] = useState('');
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  // The forms write a title from the fields as you type (a site, a name), live,
  // so Discard on a new item drops that title too; else the item is kept as
  // a titled empty row instead of going with its draft.
  const openTitleRef = useRef(note.title);
  // The stored item the form opened on. Save merges the draft against it, so
  // a field another device changed meanwhile is not written back over.
  const baseBodyRef = useRef(note.body);
  // Where a new persona's draft starts once its first roll has filled it: nothing typed yet, so leaving loses
  // nothing (the leave guard reads it; Save still merges against baseBodyRef, so the roll is written).
  const cleanBodyRef = useRef<string | null>(null);
  const baseExtrasRef = useRef(JSON.stringify(vaultExtrasOf(note.type, note.trackers)));
  const baseExpiryRef = useRef(JSON.stringify({
    day: storedVaultExpiryDay(note.trackers),
    alerts: vaultExpiryAlertsOf(note.trackers) ?? null,
  }));

  // Sync draft when the note changes externally (e.g. sync from another device).
  useEffect(() => {
    if (!editing) {
      const nextExtras = vaultExtrasOf(note.type, note.trackers);
      const nextExpiryDay = storedVaultExpiryDay(note.trackers);
      const nextExpiryAlerts = vaultExpiryAlertsOf(note.trackers);
      baseBodyRef.current = note.body;
      cleanBodyRef.current = null;
      baseExtrasRef.current = JSON.stringify(nextExtras);
      baseExpiryRef.current = JSON.stringify({ day: nextExpiryDay, alerts: nextExpiryAlerts ?? null });
      setDraftBody(note.body);
      setDraftExtras(nextExtras);
      setDraftExpiryDay(nextExpiryDay);
      setDraftExpiryAlerts(nextExpiryAlerts);
      setDraftPinProtected(note.pinProtected === 1);
    }
  }, [note.type, note.body, note.trackers, note.pinProtected, editing]);

  // When selecting a new note, reset editing state.
  useEffect(() => {
    const nextExtras = vaultExtrasOf(note.type, note.trackers);
    const nextExpiryDay = storedVaultExpiryDay(note.trackers);
    const nextExpiryAlerts = vaultExpiryAlertsOf(note.trackers);
    const empty = isEmptyVaultBody(note.body, note.type) && !hasLoginExtras(nextExtras) && !nextExpiryDay;
    setEditing(empty);
    baseBodyRef.current = note.body;
    cleanBodyRef.current = null;
    baseExtrasRef.current = JSON.stringify(nextExtras);
    baseExpiryRef.current = JSON.stringify({ day: nextExpiryDay, alerts: nextExpiryAlerts ?? null });
    setDraftBody(note.body);
    setDraftExtras(nextExtras);
    setDraftExpiryDay(nextExpiryDay);
    setDraftExpiryAlerts(nextExpiryAlerts);
    setDraftPinProtected(note.pinProtected === 1);
    setSaveError('');
    setPendingLeave(null);
    openTitleRef.current = note.title;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  const isDirty = editing && (
    draftBody !== (cleanBodyRef.current ?? baseBodyRef.current)
    || JSON.stringify(draftExtras) !== baseExtrasRef.current
    || JSON.stringify({ day: draftExpiryDay, alerts: draftExpiryAlerts ?? null }) !== baseExpiryRef.current
    || draftPinProtected !== (note.pinProtected === 1)
  );

  useEffect(() => {
    if (!isDirty) return;
    const guard = (proceed: () => void) => {
      setPendingLeave(() => proceed);
      return true;
    };
    setVaultLeaveGuard(guard);
    return () => {
      setVaultLeaveGuard(null, guard);
    };
  }, [isDirty]);

  /** Check that at least one meaningful field has content. */
  const isBodyEmpty = useMemo(() => {
    const empty = VAULT_EMPTY_BODIES[note.type];
    const hasExtras = note.type === 'login' ? hasLoginExtras(draftExtras) : draftExtras.fields.length > 0;
    const hasExpiry = note.type !== 'card' && draftExpiryDay !== null;
    return empty ? draftBody === empty && !hasExtras && !hasExpiry : false;
  }, [draftBody, draftExtras, draftExpiryDay, note.type]);

  const handleSave = useCallback(async () => {
    if (saving) return;
    // Saving a new persona is Pro (spec decision 2): free users can open and roll
    // freely, then upgrade when they click Save or press Mod+Enter. Editing an
    // already-saved persona stays free.
    if (note.type === 'persona' && isNew && !proUnlocked(isPro)) {
      onOpenUpgrade('persona');
      return;
    }
    if (isBodyEmpty) {
      setSaveError(t('vaultItem.fillOneField'));
      return;
    }
    // Validate incomplete expiry: both month and year, or neither.
    if (note.type === 'card') {
      const cd = parseCardBody(draftBody);
      if ((cd.expMonth && !cd.expYear) || (!cd.expMonth && cd.expYear)) {
        setSaveError(t('vaultItem.expiryNeedsBoth'));
        return;
      }
    }
    if (draftExtras.fields.some((f) => f.value && !f.label.trim())) {
      setSaveError(t('vaultItem.fieldNeedsName'));
      return;
    }
    setSaveError('');
    // A persona takes its name as its title on save, while the title is empty
    // or still the name the stored body gave it; a typed title stays.
    if (note.type === 'persona') {
      const named = derivePersonaTitle(parsePersonaBody(draftBody));
      const cur = (note.title ?? '').trim();
      if (named && named !== cur && (!cur || cur === derivePersonaTitle(parsePersonaBody(baseBodyRef.current)))) onTitleChange(note.id, named);
    }
    // Vault extras go into the latest tracker map, so a key another
    // surface wrote while the form was open is kept.
    const extras = { extraUrls: draftExtras.extraUrls.map((u) => u.trim()).filter(Boolean), fields: draftExtras.fields };
    const extrasChanged = JSON.stringify(draftExtras) !== baseExtrasRef.current;
    const cardHasExpiry = note.type === 'card' && cardExpiryDay(draftBody) !== null;
    const effectiveDraftAlerts = note.type === 'card'
      ? (cardHasExpiry ? draftExpiryAlerts : undefined)
      : (draftExpiryDay ? draftExpiryAlerts : undefined);
    const expirySig = JSON.stringify({
      day: note.type === 'card' ? null : draftExpiryDay,
      alerts: effectiveDraftAlerts ?? null,
    });
    const expiryChanged = expirySig !== baseExpiryRef.current;
    let trackers: Record<string, unknown> | undefined;
    if (extrasChanged || expiryChanged) {
      let nextTrackers: Record<string, unknown> = note.trackers ?? {};
      if (extrasChanged) {
        nextTrackers = note.type === 'login'
          ? withLoginExtras(nextTrackers, extras)
          : note.type === 'card'
            ? withCardExtras(nextTrackers, { fields: draftExtras.fields })
            : note.type === 'ssh-key'
              ? withSshExtras(nextTrackers, { fields: draftExtras.fields })
              : note.type === 'identity'
                ? withIdentityExtras(nextTrackers, { fields: draftExtras.fields })
                : note.type === 'wifi'
                  ? withWifiExtras(nextTrackers, { fields: draftExtras.fields })
                  : note.type === 'persona'
                    ? withPersonaExtras(nextTrackers, { fields: draftExtras.fields })
                    : nextTrackers;
      }
      if (expiryChanged) {
        nextTrackers = withVaultExpiry(nextTrackers, {
          ...(note.type === 'card' ? {} : { day: draftExpiryDay }),
          alerts: effectiveDraftAlerts ?? null,
        });
      }
      trackers = nextTrackers;
    }
    const body = mergeVaultDraft(baseBodyRef.current, draftBody, note.body);
    setSaving(true);
    if (note.type === 'login') {
      const prevTotp = parseLoginBody(note.body).totp.trim();
      const nextTotp = parseLoginBody(body).totp.trim();
      if (prevTotp && prevTotp !== nextTotp && parseTotpInput(prevTotp)) {
        const { keepCurrentText } = await import('./replacedCopies');
        await keepCurrentText(note, undefined, { by: 'totp' }).catch(() => undefined);
      }
    }
    const ok = await onSave(note.id, body, trackers).catch(() => false);
    setSaving(false);
    if (!ok) {
      setSaveError(t('vaultItem.saveFailed'));
      return;
    }
    if (draftPinProtected !== (note.pinProtected === 1)) {
      onPinProtectedChange(note.id, draftPinProtected);
    }
    setEditing(false);
  }, [saving, note, isNew, isPro, onOpenUpgrade, draftBody, draftExtras, draftExpiryDay, draftExpiryAlerts, draftPinProtected, onSave, onPinProtectedChange, onTitleChange, isBodyEmpty, t]);

  const handleCancel = useCallback(() => {
    setDraftBody(note.body);
    setDraftExtras(vaultExtrasOf(note.type, note.trackers));
    setDraftExpiryDay(storedVaultExpiryDay(note.trackers));
    setDraftExpiryAlerts(vaultExpiryAlertsOf(note.trackers));
    setDraftPinProtected(note.pinProtected === 1);
    setEditing(false);
  }, [note.type, note.body, note.trackers, note.pinProtected]);

  const handleEdit = useCallback(() => {
    const nextExtras = vaultExtrasOf(note.type, note.trackers);
    const nextExpiryDay = storedVaultExpiryDay(note.trackers);
    const nextExpiryAlerts = vaultExpiryAlertsOf(note.trackers);
    baseBodyRef.current = note.body;
    cleanBodyRef.current = null;
    baseExtrasRef.current = JSON.stringify(nextExtras);
    baseExpiryRef.current = JSON.stringify({ day: nextExpiryDay, alerts: nextExpiryAlerts ?? null });
    setDraftBody(note.body);
    setDraftExtras(nextExtras);
    setDraftExpiryDay(nextExpiryDay);
    setDraftExpiryAlerts(nextExpiryAlerts);
    setDraftPinProtected(note.pinProtected === 1);
    setEditing(true);
  }, [note.type, note.body, note.trackers, note.pinProtected]);

  const locked = isTrash || note.locked === 1;
  const isViewMode = !editing && !isNew;
  useEffect(() => { onViewingChange?.(isViewMode ? note.id : null); }, [onViewingChange, isViewMode, note.id]);
  const isTouch = useIsTouchDevice();
  const singleKeys = useSingleKeys();
  const showKeyHints = !isTouch && singleKeys;
  const peekKeys = !isTouch ? (singleKeys ? `R / ${PEEK_KEY_CAP}` : PEEK_KEY_CAP) : undefined;
  const peek = useHoldPeek(isViewMode);
  const [largeSecret, setLargeSecret] = useState<{ title: string; value: string; view?: LargeSecretCharView } | null>(null);
  const openLargeView = useCallback((title: string, value: string, view?: LargeSecretCharView) => {
    setLargeSecret({ title, value, view });
  }, []);

  useEffect(() => {
    setLargeSecret(null);
  }, [note.id, editing]);

  // Mod+Enter saves the active Vault edit form (works from inside inputs too).
  useSaveHotkey(!isViewMode && !locked, () => void handleSave());

  // ── View mode ────────────────────────────────────────────────
  if (isViewMode) {
    // View mode stays strictly read-only for files: shows attached chips when
    // present, hides the dropzone and empty section; attaching lives in Edit mode.
    const files = (
      <Suspense fallback={null}>
        <VaultFiles key={note.id} note={note} readOnly canRename={!locked} isPro={isPro} onOpenUpgrade={onOpenUpgrade} onSave={(body) => onSave(note.id, body)} />
      </Suspense>
    );
    return (
      <>
        {note.type === 'login' ? (
          <LoginViewMode note={note} onEdit={handleEdit} onQuickSave={(id, nextBody) => { void onSave(id, nextBody); }} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} personaChipSlot={personaChipSlot} />
        ) : note.type === 'card' ? (
          <CardViewMode note={note} onEdit={handleEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : note.type === 'persona' ? (
          <PersonaViewMode note={note} onEdit={handleEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : note.type === 'identity' ? (
          <IdentityViewMode note={note} onEdit={handleEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : note.type === 'wifi' ? (
          <WifiViewMode note={note} onEdit={handleEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : (
          <SshKeyViewMode note={note} onEdit={handleEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        )}
        {largeSecret && (
          <LargeSecretModal
            title={largeSecret.title}
            value={largeSecret.value}
            view={largeSecret.view}
            onClose={() => setLargeSecret(null)}
          />
        )}
      </>
    );
  }

  // ── Edit mode ────────────────────────────────────────────────
  const editFiles = (
    <Suspense fallback={null}>
      <VaultFiles
        key={`${note.id}-edit`}
        note={note}
        body={draftBody}
        variant="form"
        readOnly={locked}
        isPro={isPro}
        onOpenUpgrade={onOpenUpgrade}
        onSave={(nextBody) => {
          setDraftBody(nextBody);
          return Promise.resolve(true);
        }}
      />
    </Suspense>
  );
  const formProps = {
    noteId: note.id,
    title: note.title,
    body: draftBody,
    locked,
    pinProtected: draftPinProtected,
    onTitleChange,
    onBodyChange: (_id: string, b: string) => setDraftBody(b),
    onPinProtectedChange: (_id: string, v: boolean) => setDraftPinProtected(v),
    onSave: () => void handleSave(),
    onCancel: handleCancel,
    isNew,
    saveError,
    files: editFiles,
  };
  const expiryProps = {
    expiryDay: draftExpiryDay,
    expiryAlerts: draftExpiryAlerts,
    defaultVaultAlert,
    isPro,
    onOpenUpgrade,
    onExpiryDayChange: setDraftExpiryDay,
    onExpiryAlertsChange: setDraftExpiryAlerts,
  };
  const loginFormProps = { ...formProps, ...expiryProps, extras: draftExtras, onExtrasChange: setDraftExtras, personaChipSlot };
  const fieldProps = {
    fields: draftExtras.fields,
    onFieldsChange: (fields: LoginExtras['fields']) => setDraftExtras((prev) => ({ ...prev, fields })),
  };

  return (
    <div className={`flex-1 flex flex-col min-h-0 ${DETAIL_COLUMN}`}>
      {note.type === 'login' ? (
        <LoginForm {...loginFormProps} />
      ) : note.type === 'card' ? (
        <CardForm
          {...formProps}
          {...fieldProps}
          expiryAlerts={draftExpiryAlerts}
          defaultVaultAlert={defaultVaultAlert}
          isPro={isPro}
          onOpenUpgrade={onOpenUpgrade}
          onExpiryAlertsChange={setDraftExpiryAlerts}
        />
      ) : note.type === 'identity' ? (
        <Suspense fallback={null}>
          <IdentityForm {...formProps} {...fieldProps} {...expiryProps} />
        </Suspense>
      ) : note.type === 'wifi' ? (
        <Suspense fallback={null}>
          <WifiForm {...formProps} {...fieldProps} {...expiryProps} />
        </Suspense>
      ) : note.type === 'persona' ? (
        <Suspense fallback={null}>
          <PersonaForm {...formProps} {...fieldProps} {...expiryProps} onBaseline={(rolled) => { cleanBodyRef.current = rolled; }} />
        </Suspense>
      ) : (
        <SshKeyForm {...formProps} {...fieldProps} {...expiryProps} />
      )}
      {pendingLeave && (
        <ConfirmModal
          title={t('markdown.unsaved')}
          confirmLabel={t('editor:formatBar.discard')}
          variant="danger"
          onClose={() => setPendingLeave(null)}
          onConfirm={() => {
            const run = pendingLeave;
            setPendingLeave(null);
            setVaultLeaveGuard(null);
            if (isNew && !openTitleRef.current.trim() && note.title.trim()) onTitleChange(note.id, '');
            run();
          }}
        >
          <p>{t('vaultItem.unsavedBody')}</p>
        </ConfirmModal>
      )}
    </div>
  );
}

/* Re-export Favicon for use in NoteRow */
export { Favicon };
