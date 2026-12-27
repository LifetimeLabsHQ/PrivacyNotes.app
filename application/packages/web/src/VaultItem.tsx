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
import { PinProtectToggle, Snackbar, useProGate } from './ui';
import { hasPin } from './pin';
import { useCopyToClipboard, useSecretCopyFailure } from './clipboard';
import { parseTotpInput } from '@notes/shared';
import { hasLoginExtras, vaultExtrasOf, withCardExtras, withCustomExtras, withIdentityExtras, withLoginExtras, withSshExtras, withWifiExtras, type LoginExtras, withPersonaExtras } from './loginExtras';
import { savedCustomFields } from './customPresets';
import { parseCustomBody } from './customBody';
import { parseVaultObject } from './vaultBody';
import type { UpgradeTrigger } from './UpgradeModal';
import { TITLE_MAX_LENGTH, type UseNoteEditingReturn } from './useNoteEditing';
import { LargeSecretModal, type LargeSecretCharView } from './LargeSecretModal';
import { ConfirmModal } from './ConfirmModal';
import { DraftLeaveGuard } from './DraftLeaveGuard';
import { useSingleKeys } from './singleKeys';
import { useIsTouchDevice } from './useIsMobile';
import { useDateFormatKey } from './intlFormat';
import { cardExpiryDay, storedVaultExpiryDay, vaultExpiryAlertsOf, withVaultExpiry, type VaultDayAlert } from './vaultExpiry';
import { PEEK_KEY_CAP, useHoldPeek } from './vaultItem/viewKeys';
import { CardViewMode, CustomViewMode, IdentityViewMode, LoginViewMode, PersonaViewMode, SshKeyViewMode, WifiViewMode } from './vaultItem/ViewModes';

// Own chunk: it brings the editor's file chip, which only an item's Files section needs.
const VaultFiles = lazy(() => import('./VaultFiles'));
const IdentityForm = lazy(() => import('./vaultPeopleForms').then((m) => ({ default: m.IdentityForm })));
const PersonaForm = lazy(() => import('./vaultPeopleForms').then((m) => ({ default: m.PersonaForm })));
const WifiForm = lazy(() => import('./WifiForm').then((m) => ({ default: m.WifiForm })));
const CustomForm = lazy(() => import('./CustomForm').then((m) => ({ default: m.CustomForm })));

function isEmptyVaultBody(body: string, type: string): boolean {
  if (type === 'custom') {
    const trimmed = body.trim();
    if (!trimmed || trimmed === '{}') return true;
    const parsed = parseVaultObject(trimmed);
    return parsed !== null && Object.keys(parsed).every((k) => k === 'preset');
  }
  const empty = VAULT_EMPTY_BODIES[type];
  if (!empty) return false;
  return body === empty;
}

/* A new item opens in edit mode. Edits stay in a local draft until Save
 * commits them to the note store; Cancel drops the draft. */
export interface VaultItemProps {
  note: LocalNote;
  isTrash: boolean;
  onTitleChange: (id: string, title: string, expectedTitle?: string) => void;
  /** Commit the form: the body, and for a login the tracker map carrying its
   *  custom fields and extra websites. Resolves false when refused. */
  onSave: UseNoteEditingReturn['handleVaultSave'];
  onPinProtectedChange: (id: string, value: boolean) => void;
  onSetPin?: () => void;
  /** Pro gates read it through proUnlocked; a badge stays on plain !isPro so
   *  demo keeps advertising the feature it unlocks. */
  isPro: boolean | null;
  onOpenUpgrade: (trigger: UpgradeTrigger) => void;
  /** Settings › Calendar default Vault expiration alert, or null for none. */
  defaultVaultAlert?: VaultDayAlert | null;
  /** A persona's draft name, for the title bar's hint while the form is open ('' when not editing). */
  onDraftName?: (name: string) => void;
  /** A custom item's draft preset, for the title bar's placeholder while editing. */
  onDraftPreset?: (preset: string | undefined) => void;
  /** Beside Folder, before the tag divider, for Persona, sign-in or a Custom preset. */
  tagRowSlot?: HTMLElement | null;
  /** True inside a Shared Space: keeps private-vault files and replaced-copy history isolated. */
  shared?: boolean;
}

export function VaultItem({
  note,
  isTrash,
  onTitleChange,
  onSave,
  onPinProtectedChange,
  onSetPin,
  isPro,
  onOpenUpgrade,
  defaultVaultAlert = null,
  onDraftName,
  onDraftPreset,
  tagRowSlot = null,
  shared = false,
}: VaultItemProps) {
  const { t } = useTranslation(['shell', 'common', 'auth', 'security', 'notes']);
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
  const protect = useProGate(proUnlocked(isPro), () => onOpenUpgrade('protect'));
  // A persona's name, the title Save gives it, shows in the empty title, in the
  // form and in the view, as a contact's draft name does (ContactItem).
  useEffect(() => {
    if (note.type !== 'persona' || !onDraftName) return;
    onDraftName(derivePersonaTitle(parsePersonaBody(editing ? draftBody : note.body)));
  }, [note.type, note.body, editing, draftBody, onDraftName]);
  useEffect(() => () => onDraftName?.(''), [onDraftName]);
  useEffect(() => {
    onDraftPreset?.(note.type === 'custom' && editing ? parseCustomBody(draftBody).preset : undefined);
  }, [note.type, editing, draftBody, onDraftPreset]);
  useEffect(() => () => onDraftPreset?.(undefined), [onDraftPreset]);
  const { copy, copied } = useCopyToClipboard();
  const [conflict, setConflict] = useState<string | null>(null);
  const copyWarning = useSecretCopyFailure() && <Snackbar tone="danger">{t('common:ninja.lorem.copyFailed')}</Snackbar>;
  const [saveError, setSaveError] = useState('');
  // The forms write a title from the fields as you type (a site, a name), live,
  // so Discard on a new item drops that title too; else the item is kept as
  // a titled empty row instead of going with its draft.
  const openTitleRef = useRef(note.title);
  const identityTitle = useRef<{ previous: string; generated: string } | null>(null);
  const revertIdentityTitle = useCallback(() => {
    const change = identityTitle.current;
    identityTitle.current = null;
    if (change && note.title === change.generated) onTitleChange(note.id, change.previous, change.generated);
  }, [note.id, note.title, onTitleChange]);
  // The stored item the form opened on. Save merges the draft against it, so
  // a field another device changed meanwhile is not written back over.
  const opening = useRef(note);
  // Where a new persona's draft starts once its first roll has filled it: nothing typed yet, so leaving loses
  // nothing (the leave guard reads it; Save still merges against the opening body, so the roll is written).
  const cleanBodyRef = useRef<string | null>(null);
  const baseExtrasRef = useRef(JSON.stringify(vaultExtrasOf(note.type, note.trackers)));
  const baseExpiryRef = useRef(JSON.stringify({
    day: storedVaultExpiryDay(note.trackers),
    alerts: vaultExpiryAlertsOf(note.trackers) ?? null,
  }));

  const resetDraft = useCallback((selecting = false) => {
    const nextExtras = vaultExtrasOf(note.type, note.trackers);
    const nextExpiryDay = storedVaultExpiryDay(note.trackers);
    const nextExpiryAlerts = vaultExpiryAlertsOf(note.trackers);
    if (selecting) {
      setEditing(isEmptyVaultBody(note.body, note.type) && !hasLoginExtras(nextExtras) && !nextExpiryDay);
    }
    opening.current = note;
    cleanBodyRef.current = null;
    baseExtrasRef.current = JSON.stringify(nextExtras);
    baseExpiryRef.current = JSON.stringify({ day: nextExpiryDay, alerts: nextExpiryAlerts ?? null });
    setDraftBody(note.body);
    setDraftExtras(nextExtras);
    setDraftExpiryDay(nextExpiryDay);
    setDraftExpiryAlerts(nextExpiryAlerts);
    setDraftPinProtected(note.pinProtected === 1);
  }, [note]);

  // An external update must not overwrite edits in progress.
  useEffect(() => {
    if (!editing) resetDraft();
  }, [resetDraft, editing]);

  useEffect(() => {
    resetDraft(true);
    setSaveError('');
    openTitleRef.current = note.title;
    identityTitle.current = null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  const savedExtras = useMemo(() => note.type === 'custom'
    ? { ...draftExtras, fields: savedCustomFields(draftExtras.fields, vaultExtrasOf(note.type, note.trackers).fields) }
    : draftExtras, [note.type, note.trackers, draftExtras]);

  const isDirty = editing && (
    draftBody !== (cleanBodyRef.current ?? opening.current.body)
    || JSON.stringify(savedExtras) !== baseExtrasRef.current
    || JSON.stringify({ day: draftExpiryDay, alerts: draftExpiryAlerts ?? null }) !== baseExpiryRef.current
    || (!shared && draftPinProtected !== (opening.current.pinProtected === 1))
  );

  /** Check that at least one meaningful field has content. */
  const isBodyEmpty = useMemo(() => {
    if (note.type === 'custom') {
      const bodyEmpty = isEmptyVaultBody(draftBody, 'custom');
      const hasExpiry = draftExpiryDay !== null;
      const hasFieldValue = savedExtras.fields.some((f) => f.value !== '');
      const hadSavedFields = !isNew && savedExtras.fields.length > 0;
      return bodyEmpty && !hasFieldValue && !hadSavedFields && !hasExpiry;
    }
    const empty = VAULT_EMPTY_BODIES[note.type];
    const hasExtras = note.type === 'login' ? hasLoginExtras(savedExtras) : savedExtras.fields.length > 0;
    const hasExpiry = note.type !== 'card' && draftExpiryDay !== null;
    return empty ? draftBody === empty && !hasExtras && !hasExpiry : false;
  }, [draftBody, savedExtras, draftExpiryDay, note.type, isNew]);

  const handleSave = useCallback(async (confirmed?: string) => {
    if (saving || (conflict && !confirmed)) return;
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
    if (savedExtras.fields.some((f) => f.value && !f.label.trim())) {
      setSaveError(t('vaultItem.fieldNeedsName'));
      return;
    }
    setSaveError('');
    // Compare the form with its opening map so a live refresh cannot count as a local edit.
    const extras = {
      extraUsernames: (savedExtras.extraUsernames ?? []).map((u) => u.trim()).filter(Boolean),
      extraUrls: savedExtras.extraUrls.map((u) => u.trim()).filter(Boolean),
      fields: savedExtras.fields,
      signIn: savedExtras.signIn ?? null,
    };
    const extrasChanged = JSON.stringify(savedExtras) !== baseExtrasRef.current;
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
      let nextTrackers: Record<string, unknown> = opening.current.trackers ?? {};
      if (extrasChanged) {
        nextTrackers = note.type === 'login'
          ? withLoginExtras(nextTrackers, extras)
          : note.type === 'card'
            ? withCardExtras(nextTrackers, { fields: savedExtras.fields })
            : note.type === 'ssh-key'
              ? withSshExtras(nextTrackers, { fields: savedExtras.fields })
              : note.type === 'identity'
                ? withIdentityExtras(nextTrackers, { fields: savedExtras.fields })
                : note.type === 'wifi'
                  ? withWifiExtras(nextTrackers, { fields: savedExtras.fields })
                  : note.type === 'persona'
                    ? withPersonaExtras(nextTrackers, { fields: savedExtras.fields })
                    : note.type === 'custom'
                      ? withCustomExtras(nextTrackers, { fields: savedExtras.fields })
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
    const base = opening.current;
    setSaving(true);
    if (note.type === 'login' && !shared) {
      const prevTotp = parseLoginBody(note.body).totp.trim();
      const nextTotp = parseLoginBody(draftBody).totp.trim();
      if (prevTotp && prevTotp !== nextTotp && nextTotp !== parseLoginBody(base.body).totp.trim() && parseTotpInput(prevTotp)) {
        const { keepCurrentText } = await import('./replacedCopies');
        await keepCurrentText(note, undefined, { by: 'totp' }).catch(() => undefined);
      }
    }
    let question: string | undefined;
    const ok = await onSave(note.id, draftBody, trackers, base, {
      confirmed, ask: (revision) => { question = revision; },
    }).catch(() => false);
    setSaving(false);
    if (question) {
      setConflict(question);
      return;
    }
    if (!ok) {
      setSaveError(t('vaultItem.saveFailed'));
      return;
    }
    if (!shared && draftPinProtected !== (opening.current.pinProtected === 1)) {
      onPinProtectedChange(note.id, draftPinProtected);
    }
    identityTitle.current = null;
    setEditing(false);
  }, [saving, conflict, note, isNew, isPro, shared, onOpenUpgrade, draftBody, savedExtras, draftExpiryDay, draftExpiryAlerts, draftPinProtected, onSave, onPinProtectedChange, isBodyEmpty, t]);

  const handleCancel = useCallback(() => {
    revertIdentityTitle();
    setDraftBody(note.body);
    setDraftExtras(vaultExtrasOf(note.type, note.trackers));
    setDraftExpiryDay(storedVaultExpiryDay(note.trackers));
    setDraftExpiryAlerts(vaultExpiryAlertsOf(note.trackers));
    setDraftPinProtected(note.pinProtected === 1);
    setEditing(false);
  }, [note.type, note.body, note.trackers, note.pinProtected, revertIdentityTitle]);

  const handleEdit = useCallback(() => {
    resetDraft();
    setEditing(true);
  }, [resetDraft]);

  const locked = isTrash || note.locked === 1;
  const isViewMode = !editing && !isNew;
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
  const formRef = useRef<HTMLDivElement>(null);
  useSaveHotkey(!isViewMode && !locked, () => void handleSave(), false, formRef);

  // ── View mode ────────────────────────────────────────────────
  if (isViewMode) {
    // View mode stays strictly read-only for files: shows attached chips when
    // present, hides the dropzone and empty section; attaching lives in Edit mode.
    const files = shared ? null : (
      <Suspense fallback={null}>
        <VaultFiles key={note.id} note={note} readOnly canRename={!locked} isPro={isPro} onOpenUpgrade={onOpenUpgrade} onSave={(body) => onSave(note.id, body, undefined, note)} />
      </Suspense>
    );
    const viewEdit = shared && locked ? undefined : handleEdit;
    return (
      <>
        {note.type === 'login' ? (
          <LoginViewMode historyEnabled={!shared && proUnlocked(isPro)} note={note} onEdit={viewEdit} onQuickSave={(id, nextBody) => { void onSave(id, nextBody, undefined, note); }} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} personaChipSlot={tagRowSlot} />
        ) : note.type === 'card' ? (
          <CardViewMode note={note} onEdit={viewEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : note.type === 'persona' ? (
          <PersonaViewMode note={note} onEdit={viewEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : note.type === 'identity' ? (
          <IdentityViewMode note={note} onEdit={viewEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : note.type === 'wifi' ? (
          <WifiViewMode note={note} onEdit={viewEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : note.type === 'custom' ? (
          <CustomViewMode note={note} onEdit={viewEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        ) : (
          <SshKeyViewMode note={note} onEdit={viewEdit} locked={locked} copy={copy} copied={copied} defaultVaultAlert={defaultVaultAlert} files={files} peek={peek} peekKeys={peekKeys} showKeyHints={showKeyHints} onLargeView={openLargeView} />
        )}
        {copyWarning}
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
  const editFiles = shared ? null : (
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
    // Settings can add or remove a PIN while this draft stays mounted.
    // Shared Spaces do not support per-item PIN locks.
    pinControl: shared ? null : (
      <PinProtectToggle
        checked={draftPinProtected}
        pinConfigured={hasPin()}
        pro={!isPro}
        onSetPin={onSetPin && protect(onSetPin)}
        onChange={(next) => {
          if (next) protect(setDraftPinProtected)(true);
          else setDraftPinProtected(false);
        }}
      />
    ),
    onTitleChange,
    onBodyChange: (_id: string, b: string) => setDraftBody(b),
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
  const loginFormProps = { ...formProps, ...expiryProps, extras: draftExtras, onExtrasChange: setDraftExtras, personaChipSlot: tagRowSlot };
  const fieldProps = {
    fields: draftExtras.fields,
    onFieldsChange: (fields: LoginExtras['fields']) => setDraftExtras((prev) => ({ ...prev, fields })),
  };

  return (
    <div ref={formRef} data-structured-form="" className={`flex-1 flex flex-col min-h-0 ${DETAIL_COLUMN}`}>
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
          <IdentityForm {...formProps} {...fieldProps} {...expiryProps} onTitleChange={(id, generated) => {
            const last = identityTitle.current;
            const previous = last && note.title === last.generated ? last.previous : note.title;
            identityTitle.current = { previous, generated: generated.slice(0, TITLE_MAX_LENGTH) };
            onTitleChange(id, generated);
          }} />
        </Suspense>
      ) : note.type === 'wifi' ? (
        <Suspense fallback={null}>
          <WifiForm {...formProps} {...fieldProps} {...expiryProps} />
        </Suspense>
      ) : note.type === 'persona' ? (
        <Suspense fallback={null}>
          <PersonaForm {...formProps} {...fieldProps} {...expiryProps} shared={shared} onBaseline={(rolled) => { cleanBodyRef.current = rolled; }} />
        </Suspense>
      ) : note.type === 'custom' ? (
        <Suspense fallback={null}>
          <CustomForm presetSlot={tagRowSlot} {...formProps} {...fieldProps} {...expiryProps} />
        </Suspense>
      ) : (
        <SshKeyForm {...formProps} {...fieldProps} {...expiryProps} />
      )}
      {conflict && (
        <ConfirmModal
          title={t('vaultItem.changedTitle')}
          variant="warning"
          confirmLabel={t('clipper.saveAnyway')}
          onClose={() => setConflict(null)}
          onConfirm={() => void handleSave(conflict)}
        >
          <p>{t('vaultItem.changedBody')}</p>
        </ConfirmModal>
      )}
      {copyWarning}
      <DraftLeaveGuard id={note.id} dirty={isDirty} onDiscard={() => {
        if (isNew && !openTitleRef.current.trim() && note.title.trim()) {
          identityTitle.current = null;
          onTitleChange(note.id, '', note.title);
        } else if (note.type === 'identity') revertIdentityTitle();
      }} />
    </div>
  );
}
