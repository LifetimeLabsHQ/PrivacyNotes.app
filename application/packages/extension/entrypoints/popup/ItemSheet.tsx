/**
 * The flow every Add/Edit vault item sheet in the popup shares (Login, Card,
 * Identity, SSH key): the pin toggle, custom fields and their check, folder and
 * tags, the session draft write, the send to the background with its
 * sent / queued / full outcome and the done hold, and the form and footer
 * chrome. Each sheet keeps only its own fields, its own draft rule (what may be
 * stored: never a CVV, SSN, passport number, SSH private key or passphrase)
 * and its own request.
 *
 * The background is reached only through the `deliver` function a sheet hands
 * to `send`, so a test can pass a fake one.
 */
import { useEffect, useMemo, useState, type DependencyList, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { CopyEntry, InboxCustomField, InboxNewFolder } from '@notes/shared/extension';
import { FloppyDisk } from '@web/icons';
import { Button } from '@web/ui/Button';
import { Callout } from '@web/ui/feedback';
import { HoverLabel } from '@web/HoverLabel';
import { bindingKeyText } from '@web/shortcutMatch';
import type { LoginField } from '@web/loginExtras';
import {
  clearPopupDraft,
  entryDraftHash,
  writePopupDraft,
  type CardFormDraft,
  type IdentityFormDraft,
  type LoginFormDraft,
  type PopupDraft,
  type SshFormDraft,
} from '../../src/draft';
import { mergeTags } from '../../src/organize';
import type { LoginEditResult, SaveResult } from '../../src/save';
import type { OrganizeContext } from './ClipView';
import type { Notice } from './Footer';
import type { OrganizeFieldsProps } from './OrganizeFields';
import { DONE_HOLD_MS, SaveButton } from './SaveButton';
import { fromInboxCustomFields, sameInboxCustomFields, SheetFooter, toInboxCustomFields } from './Sheet';

/** What the background answers a save or an edit with. */
type SheetResult = SaveResult | LoginEditResult;

/** The part of a draft every sheet stores the same way. */
interface SheetDraftCommon {
  customFields: LoginField[];
  pinned: boolean;
  folderId: string | null;
  tags: string[];
  tagDraft: string;
}

type SheetEntry = Extract<CopyEntry, { kind: 'login' | 'card' | 'identity' | 'ssh' }>;

interface SheetDraftKinds {
  Login: LoginFormDraft;
  Card: CardFormDraft;
  Identity: IdentityFormDraft;
  Ssh: SshFormDraft;
}

/** The session draft of a sheet: `add<Kind>`, or `edit<Kind>` tied to the entry it edits. */
export function sheetDraft<K extends keyof SheetDraftKinds>(
  kind: K,
  edit: SheetEntry | undefined,
  returnTo: string | undefined,
  data: SheetDraftKinds[K],
): PopupDraft {
  return (edit
    ? { kind: `edit${kind}`, itemId: edit.item, baseHash: entryDraftHash(edit), ...(returnTo ? { returnTo } : {}), data }
    : { kind: `add${kind}`, data }) as PopupDraft;
}

/**
 * Keeps the session draft in step with the form: writes what `build` returns,
 * clears it when `build` returns null, and does nothing while `enabled` is
 * false (draft off, or the sheet already saved). `deps` are what `build` reads;
 * each sheet keeps that list by hand, as it did before.
 */
export function useSheetDraft(enabled: boolean, build: () => PopupDraft | null, deps: DependencyList): void {
  useEffect(() => {
    if (!enabled) return;
    const draft = build();
    if (!draft) {
      void clearPopupDraft();
      return;
    }
    void writePopupDraft(draft);
    // `build` is a fresh closure each render; `deps` lists what it reads.
  }, [enabled, ...deps]);
}

/** The standard footer message after a save: saved title when sent, "saved here" when queued. */
export function savedNotice(t: (key: string) => string, savedTitle: string): (state: 'sent' | 'queued') => Notice {
  return (state) => (state === 'sent'
    ? { title: savedTitle, detail: t('notice.vaultNextSync') }
    : { tone: 'info', title: t('notice.savedHere'), detail: t('notice.goesOutOnline') });
}

export function organizeRequest(
  organize: OrganizeContext | undefined,
  { tags, tagDraft, folderId, newFolder }: Pick<OrganizeFieldsProps, 'tags' | 'tagDraft' | 'folderId' | 'newFolder'>,
) {
  const nextTags = mergeTags(tags, tagDraft);
  const canFolder = organize?.canFolder && organize.unlocked && organize.pro;
  const folder = canFolder && !newFolder && folderId && organize.folders.some((f) => f.id === folderId)
    ? folderId
    : undefined;
  return {
    ...(nextTags.length ? { tags: nextTags } : {}),
    ...(folder ? { folder } : {}),
    ...(canFolder && newFolder ? { newFolder } : {}),
  };
}

export function useSheetSave({ edit, initialDraft, organize, t }: {
  edit?: Pick<SheetEntry, 'pinned'>;
  initialDraft?: Omit<SheetDraftCommon, 'customFields'>;
  organize?: OrganizeContext;
  t: (key: string) => string;
}) {
  const [pinned, setPinned] = useState(initialDraft?.pinned ?? edit?.pinned ?? false);
  const [folderId, setFolderId] = useState<string | null>(initialDraft?.folderId ?? null);
  const [newFolder, setNewFolder] = useState<InboxNewFolder | null>(null);
  const [tags, setTags] = useState<string[]>(initialDraft?.tags ?? []);
  const [tagDraft, setTagDraft] = useState(initialDraft?.tagDraft ?? '');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hydrated = organize?.hydrated ?? true;
  useEffect(() => {
    if (hydrated && (!organize?.canFolder || !organize.unlocked || !organize.pro) && folderId !== null) {
      setFolderId(null);
    }
  }, [hydrated, organize?.canFolder, organize?.unlocked, organize?.pro, folderId]);

  /** The organize part of the draft, after `customFields` and `notes` in every draft. */
  const draftOrganize = useMemo(() => ({ pinned, folderId, tags, tagDraft }), [pinned, folderId, tags, tagDraft]);

  const organizeProps = {
    folderId,
    onFolderChange: setFolderId,
    newFolder,
    onNewFolderChange: setNewFolder,
    tags,
    onTagsChange: setTags,
    tagDraft,
    onTagDraftChange: setTagDraft,
  };

  const send = async (deliver: () => Promise<SheetResult | null>, onSaved: (state: 'sent' | 'queued') => void) => {
    setBusy(true);
    setError(null);
    let result: SheetResult | null = null;
    try {
      result = await deliver();
    } catch {
      // A rejected send (no background answer) reads as failed.
    }
    setBusy(false);
    if (result && (result.state === 'sent' || result.state === 'queued')) {
      setDone(true);
      void clearPopupDraft();
      onSaved(result.state);
      return;
    }
    setError(
      result?.state === 'tooLong'
        ? t('vault.customItemTooLarge')
        : result?.state === 'full'
          ? t('clip.queueFull')
          : t('clip.failed'),
    );
  };

  return {
    pinned,
    setPinned,
    organizeProps,
    draftOrganize,
    organizeRequest: () => organizeRequest(organize, organizeProps),
    busy,
    done,
    error,
    send,
  };
}

export function useItemSheet({ edit, initialDraft, organize, onDone }: {
  edit?: SheetEntry;
  initialDraft?: SheetDraftCommon;
  organize?: OrganizeContext;
  onDone: (notice: Notice | null) => void;
}) {
  const { t } = useTranslation('extension');
  const fieldsOmitted = !!edit?.fieldsOmitted;
  const notesOmitted = !!edit?.notesOmitted;
  const initialFields = useMemo<InboxCustomField[]>(() => (edit && !edit.fieldsOmitted ? (edit.fields ?? []) : []), [edit]);
  const [customFields, setCustomFields] = useState<LoginField[]>(
    () => initialDraft?.customFields ?? (edit && !edit.fieldsOmitted ? fromInboxCustomFields(edit.fields) : []),
  );
  const { send: save, ...sheet } = useSheetSave({ edit, initialDraft, organize, t });
  const { pinned, folderId, tags, tagDraft } = sheet.draftOrganize;

  const parsedCustom = useMemo(() => toInboxCustomFields(customFields), [customFields]);
  const customError = parsedCustom.valid
    ? null
    : parsedCustom.reason === 'tooLong'
      ? t('vault.customFieldTooLong')
      : t('shell:vaultItem.fieldNeedsName');
  const customItems = parsedCustom.valid ? parsedCustom.items : [];
  const fieldsChanged = !!edit && (fieldsOmitted ? customItems.length > 0 : !sameInboxCustomFields(customItems, initialFields));
  const pinnedChanged = !!edit && pinned !== edit.pinned;

  /** Draft rule for the shared parts: edit differs from the entry, or add holds anything. */
  const draftCommonDirty = edit
    ? pinned !== edit.pinned || customFields.length !== initialFields.length ||
      customFields.some((f, i) => f.label !== initialFields[i]?.label || f.value !== initialFields[i]?.value || f.type !== initialFields[i]?.type)
    : Boolean(customFields.length || pinned || folderId || tags.length || tagDraft.trim());

  const cancel = () => {
    void clearPopupDraft();
    onDone(null);
  };

  /** Pin and custom-field changes of an edit request, in the order every edit request carries them. */
  const editExtras = () => ({
    ...(pinnedChanged ? { pinned } : {}),
    ...(fieldsChanged ? (fieldsOmitted ? { addFields: customItems } : { setFields: customItems }) : {}),
  });

  /**
   * Sends through `deliver`, then on sent or queued shows Saved for a moment,
   * clears the draft and closes with `notice`; on anything else, a throw or a
   * rejected send included, shows the error and leaves the sheet usable.
   */
  const send = (deliver: () => Promise<SheetResult | null>, notice: (state: 'sent' | 'queued') => Notice) =>
    save(deliver, (state) => holdSheetDone(() => onDone(notice(state))));

  return {
    ...sheet,
    fieldsOmitted,
    notesOmitted,
    customFields,
    setCustomFields,
    customItems,
    customError,
    fieldsChanged,
    pinnedChanged,
    draftCommonDirty,
    cancel,
    editExtras,
    send,
  };
}

/** The sheet's form: Enter in a text input never saves; Cmd/Ctrl+Enter and submit save when allowed. */
export function ItemSheetForm({ canSave, onSave, children }: { canSave: boolean; onSave: () => void; children: ReactNode }) {
  return (
    <form
      className="space-y-3 px-3 pt-0 pb-0 [&>header]:-mx-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) onSave();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          if (e.metaKey || e.ctrlKey) {
            e.preventDefault();
            if (canSave) onSave();
          } else if (e.target instanceof HTMLInputElement && !e.defaultPrevented) {
            // Never prematurely save a half-filled item on Enter inside a text input.
            e.preventDefault();
          }
        }
      }}
    >
      {children}
    </form>
  );
}

/** Hold the saved state briefly before closing a popup sheet. */
export function holdSheetDone(fn: () => void): void {
  window.setTimeout(fn, DONE_HOLD_MS);
}

/** The send error, then the sticky Cancel and Save footer. */
export function ItemSheetFooter({ error, busy, done, doneLabel, canSave, onCancel }: {
  error: string | null;
  busy: boolean;
  done: boolean;
  doneLabel?: string;
  canSave: boolean;
  onCancel: () => void;
}) {
  const { t } = useTranslation('extension');
  return (
    <>
      {error && <Callout look="card" tone="danger">{error}</Callout>}
      <SheetFooter>
        <div className="grid grid-cols-2 gap-2">
          <Button action="cancel" onClick={onCancel} disabled={busy || done} className="bg-surface-2 shadow-xs" />
          <HoverLabel label={t('common:actions.save')} keys={bindingKeyText({ mod: true, key: 'Enter' })} position="above">
            <SaveButton
              type="submit"
              variant="primary"
              state={done ? 'done' : busy ? 'busy' : 'idle'}
              disabled={!canSave}
              icon={<FloppyDisk aria-hidden="true" />}
              label={t('common:actions.save')}
              busyLabel={t('common:state.saving')}
              doneLabel={doneLabel ?? t('shell:checkIn.saved')}
              className="w-full"
            />
          </HoverLabel>
        </div>
      </SheetFooter>
    </>
  );
}
