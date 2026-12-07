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
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { INBOX_SSH_LIMITS, type InboxSshKeyEdit, type SshKeyCopyEntry } from '@notes/shared/extension';
import { extractKeyComment, sshKeyFingerprint } from '@web/sshKeyBody';
import { Fingerprint, Key, Lock, NotePencil, Shield, Tag, Terminal } from '@web/icons';
import { Button } from '@web/ui/Button';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';
import { FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from '@web/formFields';
import { PasswordField } from '@web/PasswordText';
import { SETTINGS_HELP } from '@web/settingsUI';
import { copyAndClear, copyPlain } from '../../src/copy';
import type { SshFormDraft } from '../../src/draft';
import { sshEditBase } from '../../src/pending';
import type { OrganizeContext } from './ClipView';
import type { Notice } from './Footer';
import { ItemSheetFooter, ItemSheetForm, savedNotice, sheetDraft, useItemSheet, useSheetDraft } from './ItemSheet';
import { OrganizeFields } from './OrganizeFields';
import { PinToggleButton, SheetHeader, VaultCustomFields, VaultExpiryField } from './Sheet';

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
  const [notes, setNotes] = useState(initialDraft?.notes ?? (edit && !edit.notesOmitted ? (edit.notes ?? '') : ''));
  const sheet = useItemSheet({ edit, initialDraft, organize, onDone });
  const { fieldsOmitted, notesOmitted, customFields, customItems, customError, pinned, busy, done } = sheet;

  // The private key and passphrase never go into the draft.
  useSheetDraft(!done && persistDraft, () => {
    const hasDraft = edit
      ? Boolean(
          sheet.draftCommonDirty ||
          name !== edit.name || label !== (edit.label ?? '') || host !== (edit.host ?? '') || publicKey !== edit.publicKey ||
          expires !== (edit.expires ?? '') ||
          (!notesOmitted && notes !== (edit.notes ?? '')),
        )
      : Boolean(
          sheet.draftCommonDirty ||
          name.trim() || label.trim() || host.trim() || publicKey.trim() || expires ||
          notes.trim(),
        );
    if (!hasDraft) return null;
    const data: SshFormDraft = {
      name, label, host, publicKey, expires,
      customFields, notes, ...sheet.draftOrganize,
    };
    return sheetDraft('Ssh', edit, returnTo, data);
  }, [edit, returnTo, notesOmitted, sheet.draftCommonDirty, sheet.draftOrganize, name, label, host, publicKey, expires, customFields, notes]);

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
  const expiresChanged = !!edit && expires !== (edit.expires ?? '');
  const unchanged = !!edit && Object.keys(changed).length === 0 && !sheet.pinnedChanged && !sheet.fieldsChanged && !expiresChanged;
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

  const saveEdit = (ssh: SshKeyCopyEntry) => sheet.send(() => {
    const request = {
      item: ssh.item,
      set: changed,
      ...sheet.editExtras(),
      ...(expiresChanged ? { setExpires: expires || null } : {}),
      pendingBase: sshEditBase(ssh),
    };
    return browser.runtime.sendMessage({ type: 'saveSshEdit', request });
  }, savedNotice(t, t('logins.saved')));

  const save = async () => {
    if (edit) return saveEdit(edit);
    return sheet.send(() => {
      const organized = sheet.organizeRequest();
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
        ...organized,
      };
      return browser.runtime.sendMessage({ type: 'saveSsh', request });
    }, savedNotice(t, t('notice.sshSaved')));
  };

  return (
    <ItemSheetForm canSave={canSave} onSave={() => void save()}>
      <SheetHeader
        title={edit ? t('ssh.editTitle') : t('ssh.addTitle')}
        onBack={sheet.cancel}
        end={<PinToggleButton pinned={pinned} onToggle={() => sheet.setPinned((p) => !p)} />}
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
      <VaultCustomFields fields={customFields} onChange={sheet.setCustomFields} appendOnly={fieldsOmitted} />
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
      {!edit && organize && <OrganizeFields {...organize} {...sheet.organizeProps} />}
      <VaultExpiryField value={expires} onChange={setExpires} />
      <ItemSheetFooter error={sheet.error} busy={busy} done={done} canSave={canSave} onCancel={sheet.cancel} />
    </ItemSheetForm>
  );
}
