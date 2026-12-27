/**
 * Add or edit an SSH key in the extension popup. Security boundary: the
 * browser copy NEVER holds private keys or passphrases. In Edit mode they
 * start empty and go into `sshedit` ONLY when the user enters or generates a
 * replacement, so existing Vault key material is never overwritten.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { INBOX_SSH_LIMITS, type InboxSshKeyEdit, type SshKeyCopyEntry } from '@notes/shared/extension';
import { extractKeyComment, sshKeyFingerprint } from '@web/sshKeyBody';
import { OPENSSH_BEGIN } from '@web/sshKeyFormat';
import { Calendar, Fingerprint, Key, Lock, NotePencil, Shield, Tag, Terminal } from '@web/icons';
import { newLoginField } from '@web/loginExtras';
import { SshKeyGenerator } from '@web/SshKeyGenerator';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';
import { VaultAddBar, type VaultAddChip } from '@web/VaultAddBar';
import { FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from '@web/formFields';
import { PasswordField, usePasswordReveal } from '@web/PasswordText';
import { SETTINGS_HELP } from '@web/settingsUI';
import { copyAndClear, copyPlain } from '../../src/copy';
import type { SshFormDraft } from '../../src/draft';
import { isPendingItem, sshEditBase } from '../../src/pending';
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
  const pendingEdit = Boolean(edit && isPendingItem(edit.item));
  const [name, setName] = useState(initialDraft?.name ?? edit?.name ?? '');
  const [label, setLabel] = useState(initialDraft?.label ?? edit?.label ?? '');
  const [host, setHost] = useState(initialDraft?.host ?? edit?.host ?? '');
  // Drafts cannot retain the private half. Restore the previous public key
  // too, so closing an unsaved replacement never splits the pair.
  const [draftPublicKey, setDraftPublicKey] = useState(initialDraft?.publicKey ?? edit?.publicKey ?? '');
  const [generatedPublicKey, setGeneratedPublicKey] = useState<string | null>(null);
  const publicKey = generatedPublicKey ?? draftPublicKey;
  const [expires, setExpires] = useState(initialDraft?.expires ?? edit?.expires ?? '');
  const [fingerprint, setFingerprint] = useState(edit?.fingerprint ?? '');
  // SSH private keys and passphrases are never persisted in popup session drafts.
  const [privateKey, setPrivateKey] = useState('');
  const [showPrivate, setShowPrivate] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase, passphraseRef] = usePasswordReveal();
  const [copied, setCopied] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [notes, setNotes] = useState(initialDraft?.notes ?? (edit && !edit.notesOmitted ? (edit.notes ?? '') : ''));
  const sheet = useItemSheet({ edit, initialDraft, organize, onDone });
  const { fieldsOmitted, notesOmitted, customFields, customItems, customError, pinned, busy, done } = sheet;
  const [showPassphraseField, setShowPassphraseField] = useState(false);
  const [showExpiry, setShowExpiry] = useState(() => Boolean(expires));
  const [showNotes, setShowNotes] = useState(() => Boolean(notes));

  useEffect(() => { if (expires) setShowExpiry(true); }, [expires]);

  // The private key and passphrase never go into the draft.
  useSheetDraft(!done && persistDraft, () => {
    const hasDraft = edit
      ? Boolean(
          sheet.draftCommonDirty ||
          name !== edit.name || label !== (edit.label ?? '') || host !== (edit.host ?? '') || draftPublicKey !== edit.publicKey ||
          expires !== (edit.expires ?? '') ||
          (!notesOmitted && notes !== (edit.notes ?? '')),
        )
      : Boolean(
          sheet.draftCommonDirty ||
          name.trim() || label.trim() || host.trim() || draftPublicKey.trim() || expires ||
          notes.trim(),
        );
    if (!hasDraft) return null;
    const data: SshFormDraft = {
      name, label, host, publicKey: draftPublicKey, expires,
      customFields, notes, ...sheet.draftOrganize,
    };
    return sheetDraft('Ssh', edit, returnTo, data);
  }, [edit, returnTo, notesOmitted, sheet.draftCommonDirty, sheet.draftOrganize, name, label, host, draftPublicKey, expires, customFields, notes]);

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
  const canSave = !generating && !busy && !done && !customError && (edit ? !unchanged : hasAnyContent);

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

  const passphraseVisible = !pendingEdit && (showPassphraseField || Boolean(passphrase));
  const expiryVisible = showExpiry || Boolean(expires);
  const notesVisible = !notesOmitted && (showNotes || Boolean(notes));
  const addChips: VaultAddChip[] = [];
  if (customFields.length === 0 && !customError) {
    addChips.push({
      key: 'field',
      label: t('shell:repeat.custom'),
      icon: <Tag />,
      onAdd: () => sheet.setCustomFields([...customFields, newLoginField('text')]),
    });
  }
  if (!pendingEdit && !passphraseVisible) {
    addChips.push({
      key: 'passphrase',
      label: t('common:sshKeyForm.passphrase'),
      icon: <Shield />,
      onAdd: () => setShowPassphraseField(true),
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
      {!pendingEdit && (
        <SshKeyGenerator label={label} generating={generating} setGenerating={setGenerating} disabled={busy || done}
          onGenerated={pair => {
            setGeneratedPublicKey(pair.publicKey);
            setPrivateKey(pair.privateKey);
            setShowPrivate(true);
            const comment = extractKeyComment(pair.publicKey);
            if (!name.trim() && comment) setName(comment);
          }} />
      )}
      <div>
        <FieldLabel icon={<Key />} htmlFor="pn-ssh-public">{t('common:sshKeyForm.publicKey')}</FieldLabel>
        <div className="flex gap-1.5 items-start">
          <textarea
            id="pn-ssh-public"
            value={publicKey} disabled={generating}
            onChange={(e) => {
              if (generatedPublicKey === null) setDraftPublicKey(e.target.value);
              else setGeneratedPublicKey(e.target.value);
            }}
            onBlur={() => {
              if (!name.trim() && publicKey.trim()) {
                const comment = extractKeyComment(publicKey);
                if (comment) setName(comment);
              }
            }}
            placeholder="ssh-ed25519 … / ssh-rsa …"
            rows={3}
            {...NO_TEXT_ASSIST}
            dir="ltr"
            className={`${FIELD_CLASS} !bg-surface-2 shadow-xs font-mono text-small resize-y`}
          />
          <VaultFieldAction
            kind="copy"
            disabled={!publicKey.trim()}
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
      {!pendingEdit && (
        <>
          <div>
            <FieldLabel icon={<Lock />} htmlFor="pn-ssh-private">{t('common:sshKeyForm.privateKey')}</FieldLabel>
            <div className="flex gap-1.5 items-start">
              <div className="flex-1 min-w-0">
                {showPrivate || edit ? (
                  <textarea
                    id="pn-ssh-private"
                    value={privateKey} disabled={generating}
                    onChange={(e) => setPrivateKey(e.target.value)}
                    placeholder={edit ? t('ssh.privateKeyReplacePlaceholder') : OPENSSH_BEGIN}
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
        </>
      )}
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
            disabled={!host.trim()}
            active={copied === 'host'}
            title={t('common:sshKeyForm.copyHost')}
            onClick={() => {
              if (host) void copyPlain(host).then((ok) => { if (ok) setCopied('host'); });
            }}
          />
        </div>
      </div>
      {passphraseVisible && (
        <div>
          <FieldLabel icon={<Shield />} htmlFor="pn-ssh-passphrase">{t('common:sshKeyForm.passphrase')}</FieldLabel>
          <div className="flex gap-1.5 [&_input]:bg-surface-2 [&_input]:shadow-xs">
            <PasswordField
              inputRef={passphraseRef}
              id="pn-ssh-passphrase"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              revealed={showPassphrase}
              placeholder={edit ? t('ssh.passphraseReplacePlaceholder') : t('common:sshKeyForm.passphrasePlaceholder')}
              fieldClass={FIELD_CLASS}
            />
            <VaultFieldAction
              kind="reveal"
              active={showPassphrase}
              title={showPassphrase ? t('common:sshKeyForm.hide') : t('common:sshKeyForm.show')}
              onClick={() => setShowPassphrase(!showPassphrase)}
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
      )}
      {expiryVisible && <VaultExpiryField value={expires} onChange={setExpires} />}
      {notesVisible && (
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
      {(customFields.length > 0 || Boolean(customError)) && (
        <>
          <VaultCustomFields fields={customFields} onChange={sheet.setCustomFields} appendOnly={fieldsOmitted} />
          {customError && <p className="text-small text-danger">{customError}</p>}
        </>
      )}
      <VaultAddBar chips={addChips} disabled={busy || done} />
      {!edit && organize && <OrganizeFields {...organize} {...sheet.organizeProps} />}
      <ItemSheetFooter error={sheet.error} busy={busy} done={done} canSave={canSave} onCancel={sheet.cancel} />
    </ItemSheetForm>
  );
}
