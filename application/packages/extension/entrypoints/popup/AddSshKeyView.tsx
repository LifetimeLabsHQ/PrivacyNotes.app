/**
 * Add or edit an SSH key in the browser extension popup: Name, Label,
 * Ed25519 key pair generator, Public key with live SHA256 fingerprint preview,
 * Private key, Passphrase, Custom fields, Notes (Add mode), Folder & tags
 * (Add mode), Pin toggle, and Require PIN to view.
 *
 * Security boundary: the browser copy NEVER holds private keys or passphrases.
 * In Edit mode, Private key and Passphrase start empty with replace-only
 * placeholders and are ONLY included in `sshedit` if the user explicitly
 * enters or generates a replacement, so existing Vault key material is never
 * overwritten.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { INBOX_SSH_LIMITS, type InboxNewFolder, type InboxSshKeyEdit, type SshKeyCopyEntry } from '@notes/shared/extension';
import { extractKeyComment, sshKeyFingerprint } from '@web/sshKeyBody';
import { Fingerprint, FloppyDisk, Key, Lock, NotePencil, Shield, Tag, Terminal } from '@web/icons';
import { Button } from '@web/ui/Button';
import { Callout } from '@web/ui/feedback';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';
import { HoverLabel } from '@web/HoverLabel';
import { bindingKeyText } from '@web/shortcutMatch';
import { FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from '@web/formFields';
import type { LoginField } from '@web/loginExtras';
import { PasswordField } from '@web/PasswordText';
import { SETTINGS_HELP } from '@web/settingsUI';
import { copyAndClear, copyPlain } from '../../src/copy';
import { clearPopupDraft, entryDraftHash, writePopupDraft, type SshFormDraft } from '../../src/draft';
import { mergeTags } from '../../src/organize';
import { sshEditBase } from '../../src/pending';
import type { LoginEditResult, SaveResult } from '../../src/save';
import type { OrganizeContext } from './ClipView';
import type { Notice } from './Footer';
import { OrganizeFields } from './OrganizeFields';
import { DONE_HOLD_MS, SaveButton } from './SaveButton';
import { fromInboxCustomFields, PinToggleButton, sameInboxCustomFields, SheetFooter, SheetHeader, toInboxCustomFields, VaultCustomFields, VaultExpiryField } from './Sheet';

export function AddSshKeyView({ organize, onDone, edit, persistDraft = true, initialDraft, returnTo }: {
  organize?: OrganizeContext;
  /** The SSH key to edit; omit to add a new SSH key. */
  edit?: SshKeyCopyEntry;
  /** Persist unsaved draft in RAM-only storage.session (only while unlocked). */
  persistDraft?: boolean;
  /** Restored session draft when reopening a closed popup. */
  initialDraft?: SshFormDraft;
  returnTo?: string;
  onDone: (notice: Notice | null) => void;
}) {
  const { t } = useTranslation('extension');
  const [name, setName] = useState(initialDraft?.name ?? edit?.name ?? '');
  const [label, setLabel] = useState(initialDraft?.label ?? edit?.label ?? '');
  const [host, setHost] = useState(initialDraft?.host ?? edit?.host ?? '');
  const [publicKey, setPublicKey] = useState(initialDraft?.publicKey ?? edit?.publicKey ?? '');
  const [expires, setExpires] = useState(initialDraft?.expires ?? edit?.expires ?? '');
  const [fingerprint, setFingerprint] = useState(edit?.fingerprint ?? '');
  // SSH private keys and passphrases are never persisted in popup session drafts.
  const [privateKey, setPrivateKey] = useState('');
  const [showPrivate, setShowPrivate] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const fieldsOmitted = !!edit?.fieldsOmitted;
  const notesOmitted = !!edit?.notesOmitted;
  const initialFields = useMemo(() => (edit && !edit.fieldsOmitted ? (edit.fields ?? []) : []), [edit]);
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
          name !== edit.name || label !== (edit.label ?? '') || host !== (edit.host ?? '') || publicKey !== edit.publicKey ||
          expires !== (edit.expires ?? '') ||
          (!notesOmitted && notes !== (edit.notes ?? '')) ||
          pinned !== edit.pinned || customFields.length !== initialFields.length ||
          customFields.some((f, i) => f.label !== initialFields[i]?.label || f.value !== initialFields[i]?.value || f.type !== initialFields[i]?.type),
        )
      : Boolean(
          name.trim() || label.trim() || host.trim() || publicKey.trim() || expires ||
          notes.trim() || customFields.length || pinned || folderId || tags.length || tagDraft.trim(),
        );
    if (!hasDraft) {
      void clearPopupDraft();
      return;
    }
    const data: SshFormDraft = {
      name, label, host, publicKey, expires,
      customFields, notes, pinned, folderId, tags, tagDraft,
    };
    void writePopupDraft(edit
      ? { kind: 'editSsh', itemId: edit.item, baseHash: entryDraftHash(edit), ...(returnTo ? { returnTo } : {}), data }
      : { kind: 'addSsh', data });
  }, [done, persistDraft, edit, returnTo, notesOmitted, initialFields, name, label, host, publicKey, expires, customFields, notes, pinned, folderId, tags, tagDraft]);

  const cancel = () => {
    void clearPopupDraft();
    onDone(null);
  };

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    let cancelled = false;
    void sshKeyFingerprint(publicKey).then((fp) => {
      if (!cancelled) setFingerprint(fp);
    });
    return () => { cancelled = true; };
  }, [publicKey]);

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

  const changed: InboxSshKeyEdit['set'] = {};
  if (edit) {
    if (name !== edit.name) changed.name = name.trim();
    if (label !== (edit.label ?? '')) changed.label = label.trim();
    if (host !== (edit.host ?? '')) changed.host = host.trim();
    if (publicKey !== edit.publicKey) changed.publicKey = publicKey.trim();
    // Replace-only semantics: never overwrite Vault privateKey/passphrase with empty strings.
    if (privateKey.trim() !== '') changed.privateKey = privateKey;
    if (passphrase !== '') changed.passphrase = passphrase;
    if (!notesOmitted && notes !== (edit.notes ?? '')) changed.notes = notes;
  }
  const fieldsChanged = !!edit && (fieldsOmitted ? customItems.length > 0 : !sameInboxCustomFields(customItems, initialFields));
  const expiresChanged = !!edit && expires !== (edit.expires ?? '');
  const pinnedChanged = !!edit && pinned !== edit.pinned;
  const unchanged = !!edit && Object.keys(changed).length === 0 && !pinnedChanged && !fieldsChanged && !expiresChanged;
  const hasAnyContent = Boolean(
    name.trim() || label.trim() || host.trim() || publicKey.trim() || privateKey.trim() || passphrase || notes.trim() || customItems.length > 0 || expires,
  );
  const canSave = !busy && !done && !customError && (edit ? !unchanged : hasAnyContent);

  const handleGenerate = async () => {
    setGenerating(true);
    setGenError(null);
    try {
      const { generateEd25519Pair } = await import('@web/sshKeyGen');
      const result = await generateEd25519Pair(label);
      if (result) {
        setPublicKey(result.publicKey);
        setPrivateKey(result.privateKey);
        setShowPrivate(true);
        if (!name.trim()) {
          const comment = extractKeyComment(result.publicKey);
          if (comment) setName(comment);
        }
      } else {
        setGenError(t('ssh.generateUnsupported'));
      }
    } catch {
      setGenError(t('ssh.generateUnsupported'));
    } finally {
      setGenerating(false);
    }
  };

  const saveEdit = async (ssh: SshKeyCopyEntry) => {
    setBusy(true);
    setError(null);
    const request = {
      item: ssh.item,
      set: changed,
      ...(pinnedChanged ? { pinned } : {}),
      ...(fieldsChanged ? (fieldsOmitted ? { addFields: customItems } : { setFields: customItems }) : {}),
      ...(expiresChanged ? { setExpires: expires || null } : {}),
      pendingBase: sshEditBase(ssh),
    };
    const result = (await browser.runtime.sendMessage({ type: 'saveSshEdit', request }).catch(() => null)) as LoginEditResult | null;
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
    const finalName = name.trim() || label.trim() || host.trim() || extractKeyComment(publicKey);
    const request = {
      name: finalName,
      label: label.trim(),
      ...(host.trim() ? { host: host.trim() } : {}),
      publicKey: publicKey.trim(),
      privateKey,
      passphrase,
      notes,
      ...(customItems.length ? { fields: customItems } : {}),
      ...(expires ? { expires } : {}),
      ...(pinned ? { pinned: true } : {}),
      ...(nextTags.length ? { tags: nextTags } : {}),
      ...(folder ? { folder } : {}),
      ...(pendingNew ? { newFolder: pendingNew } : {}),
    };
    const result = (await browser.runtime.sendMessage({ type: 'saveSsh', request }).catch(() => null)) as SaveResult | null;
    setBusy(false);
    if (result && (result.state === 'sent' || result.state === 'queued')) {
      setDone(true);
      void clearPopupDraft();
      const sent = result.state === 'sent';
      window.setTimeout(() => onDone(sent
        ? { title: t('notice.sshSaved'), detail: t('notice.vaultNextSync') }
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
            e.preventDefault();
          }
        }
      }}
    >
      <SheetHeader
        title={edit ? t('ssh.editTitle') : t('ssh.addTitle')}
        onBack={cancel}
        end={<PinToggleButton pinned={pinned} onToggle={() => setPinned((p) => !p)} />}
      />
      <div>
        <FieldLabel icon={<Tag />} htmlFor="pn-ssh-name">{t('shell:vaultItem.fieldName')}</FieldLabel>
        <input id="pn-ssh-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`} dir="auto" />
      </div>
      <div>
        <FieldLabel icon={<Tag />} htmlFor="pn-ssh-label">{t('common:sshKeyForm.label')}</FieldLabel>
        <input
          id="pn-ssh-label"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={() => {
            if (!name.trim() && label.trim()) setName(label.trim());
          }}
          placeholder={t('common:sshKeyForm.labelPlaceholder')}
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`}
          dir="auto"
        />
      </div>
      <div>
        <Button action="generate" onClick={() => void handleGenerate()} disabled={generating || busy || done} className="bg-surface-2 shadow-xs">
          {generating ? t('ssh.generating') : t('ssh.generateEd25519')}
        </Button>
        {genError && <p className="mt-1 text-small text-warning">{genError}</p>}
      </div>
      <div>
        <FieldLabel icon={<Key />} htmlFor="pn-ssh-public">{t('common:sshKeyForm.publicKey')}</FieldLabel>
        <div className="flex gap-1.5 items-start">
          <textarea
            id="pn-ssh-public"
            value={publicKey}
            onChange={(e) => setPublicKey(e.target.value)}
            onBlur={() => {
              if (!name.trim() && publicKey.trim()) {
                const comment = extractKeyComment(publicKey);
                if (comment) setName(comment);
              }
            }}
            placeholder="ssh-ed25519 AAAA..."
            rows={3}
            {...NO_TEXT_ASSIST}
            dir="ltr"
            className={`${FIELD_CLASS} !bg-surface-2 shadow-xs font-mono text-small resize-y`}
          />
          <VaultFieldAction
            kind="copy"
            active={copied === 'publicKey'}
            title={t('common:sshKeyForm.copyPublicKey')}
            onClick={() => {
              if (publicKey) void copyPlain(publicKey).then((ok) => { if (ok) setCopied('publicKey'); });
            }}
          />
        </div>
      </div>
      {fingerprint && (
        <div>
          <FieldLabel icon={<Fingerprint />}>{t('common:sshKeyForm.fingerprint')}</FieldLabel>
          <div className="flex gap-1.5">
            <div dir="ltr" className={`${FIELD_CLASS} !bg-surface-1 font-mono text-small text-pn-muted truncate`}>
              {fingerprint}
            </div>
            <VaultFieldAction
              kind="copy"
              active={copied === 'fingerprint'}
              title={t('common:sshKeyForm.copyFingerprint')}
              onClick={() => void copyPlain(fingerprint).then((ok) => { if (ok) setCopied('fingerprint'); })}
            />
          </div>
        </div>
      )}
      <div>
        <FieldLabel icon={<Lock />} htmlFor="pn-ssh-private">{t('common:sshKeyForm.privateKey')}</FieldLabel>
        <div className="flex gap-1.5 items-start">
          <div className="flex-1 min-w-0">
            {showPrivate || edit ? (
              <textarea
                id="pn-ssh-private"
                value={privateKey}
                onChange={(e) => setPrivateKey(e.target.value)}
                placeholder={edit ? t('ssh.privateKeyReplacePlaceholder') : '-----BEGIN OPENSSH PRIVATE KEY-----'}
                rows={edit && !privateKey ? 2 : 5}
                {...NO_TEXT_ASSIST}
                dir="ltr"
                className={`${FIELD_CLASS} !bg-surface-2 shadow-xs font-mono text-small resize-y`}
              />
            ) : (
              <button
                type="button"
                id="pn-ssh-private"
                onClick={() => setShowPrivate(true)}
                className={`${FIELD_CLASS} !bg-surface-2 shadow-xs font-mono text-small text-pn-muted text-start min-h-[3.5rem] flex items-center cursor-pointer`}
              >
                {privateKey ? t('ssh.showPrivateKey') : t('ssh.privateKeyRevealHint')}
              </button>
            )}
          </div>
          {!edit && (
            <VaultFieldAction
              kind="reveal"
              active={showPrivate}
              title={showPrivate ? t('ssh.hidePrivateKey') : t('ssh.showPrivateKey')}
              onClick={() => setShowPrivate((v) => !v)}
            />
          )}
          {privateKey && (
            <VaultFieldAction
              kind="copy"
              active={copied === 'privateKey'}
              title={t('common:sshKeyForm.copyPrivateKey')}
              onClick={() => void copyAndClear(privateKey).then((ok) => { if (ok) setCopied('privateKey'); })}
            />
          )}
        </div>
        {edit && <p className={`mt-1 ${SETTINGS_HELP}`}>{t('ssh.privateKeyEditHelp')}</p>}
      </div>
      <div>
        <FieldLabel icon={<Shield />} htmlFor="pn-ssh-passphrase">{t('common:sshKeyForm.passphrase')}</FieldLabel>
        <div className="flex gap-1.5">
          <PasswordField
            id="pn-ssh-passphrase"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            revealed={showPassphrase}
            placeholder={edit ? t('ssh.passphraseReplacePlaceholder') : t('common:sshKeyForm.passphrasePlaceholder')}
            fieldClass={`${FIELD_CLASS} !bg-surface-2 shadow-xs`}
          />
          <VaultFieldAction
            kind="reveal"
            active={showPassphrase}
            title={showPassphrase ? t('common:sshKeyForm.hide') : t('common:sshKeyForm.show')}
            onClick={() => setShowPassphrase((v) => !v)}
          />
          {passphrase && (
            <VaultFieldAction
              kind="copy"
              active={copied === 'passphrase'}
              title={t('common:sshKeyForm.copyPassphrase')}
              onClick={() => void copyAndClear(passphrase).then((ok) => { if (ok) setCopied('passphrase'); })}
            />
          )}
        </div>
      </div>
      <div>
        <FieldLabel icon={<Terminal />} htmlFor="pn-ssh-host">{t('common:sshKeyForm.host')}</FieldLabel>
        <div className="flex gap-1.5">
          <input
            id="pn-ssh-host"
            type="text"
            dir="ltr"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            onBlur={() => {
              if (!name.trim() && host.trim()) setName(host.trim());
            }}
            placeholder={t('common:sshKeyForm.hostPlaceholder')}
            autoComplete="off"
            {...NO_TEXT_ASSIST}
            className={`${FIELD_CLASS} !bg-surface-2 shadow-xs font-mono`} /* rtl-ok: user@host target, never reordered */
          />
          <VaultFieldAction
            kind="copy"
            active={copied === 'host'}
            title={t('common:sshKeyForm.copyHost')}
            onClick={() => {
              if (host) void copyPlain(host).then((ok) => { if (ok) setCopied('host'); });
            }}
          />
        </div>
      </div>
      <VaultCustomFields fields={customFields} onChange={setCustomFields} appendOnly={fieldsOmitted} />
      {customError && <p className="text-small text-danger">{customError}</p>}
      {!notesOmitted && (
        <div>
          <FieldLabel icon={<NotePencil />} htmlFor="pn-ssh-notes">{t('common:cardForm.notes')}</FieldLabel>
          <textarea
            id="pn-ssh-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t('common:cardForm.notesPlaceholder')}
            maxLength={INBOX_SSH_LIMITS.notes}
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
      <VaultExpiryField value={expires} onChange={setExpires} />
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
