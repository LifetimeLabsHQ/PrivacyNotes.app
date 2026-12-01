/**
 * Add a login: the Vault's own fields and parts. Name and website come from
 * the page; the username offers the ones this account already uses; the
 * password has show, copy and the full generator; the 2FA key is checked as
 * it is typed; custom fields, notes, pin and PIN protection go with it. A
 * login the site already has under the same username is pointed out before it
 * is saved twice. Save seals it into the inbox, and the app adds it to the
 * Vault at its next sync. Save says Saved for a moment, then the footer says
 * where the login went (pattern 177).
 *
 * Edit mode (`edit`): the same form on a login of the copy, with the five
 * fields the copy carries (name, website, username, password, 2FA key; no
 * notes, P31) plus pin toggle, optional new custom fields (`addFields`), and
 * one-way PIN protection. Save sends only what changed, as a `loginedit` row.
 * Spec: docs/internal/plans/browser-extension-build.md (section 3.4, Add login); docs/contrib/passkeys.md (section 6)
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { parseTotpInput } from '@notes/shared';
import { INBOX_LOGINEDIT_LIMITS, type InboxNewFolder, type LoginCopyEntry } from '@notes/shared/extension';
import { FloppyDisk, Globe, Lock, NotePencil, Shield, Tag, Trash, User } from '@web/icons';
import { Button } from '@web/ui/Button';
import { DashedAddButton } from '@web/ui/DashedAddButton';
import { Callout } from '@web/ui/feedback';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';
import { HoverLabel } from '@web/HoverLabel';
import { bindingKeyText } from '@web/shortcutMatch';
import { FIELD_BUTTON, FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from '@web/formFields';
import type { LoginField } from '@web/loginExtras';
import { PasswordField } from '@web/PasswordText';
import { SETTINGS_HELP } from '@web/settingsUI';
import { copyAndClear } from '../../src/copy';
import { clearPopupDraft, entryDraftHash, writePopupDraft, type LoginFormDraft } from '../../src/draft';
import { displayHost } from '../../src/favicon';
import { matchLogins } from '../../src/match';
import { mergeTags } from '../../src/organize';
import type { LoginEditResult, SaveResult } from '../../src/save';
import { loginEditBase, type LoginEditSet } from '../../src/pending';
import type { OrganizeContext } from './ClipView';
import type { Notice } from './Footer';
import { GeneratorView } from './GeneratorView';
import { GENERATOR_TAB_ICONS, GENERATOR_TAB_TITLES } from '@web/PasswordGeneratorPanel';
import { OrganizeFields } from './OrganizeFields';
import { DONE_HOLD_MS, SaveButton } from './SaveButton';
import { fromInboxCustomFields, PinToggleButton, sameInboxCustomFields, SheetFooter, SheetHeader, toInboxCustomFields, VaultCustomFields, VaultExpiryField } from './Sheet';

function originOf(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : '';
  } catch {
    return '';
  }
}

/** The usernames this account uses, the most used first. */
function knownUsernames(logins: LoginCopyEntry[]): string[] {
  const count = new Map<string, number>();
  for (const l of logins) if (l.username) count.set(l.username, (count.get(l.username) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).map(([name]) => name).slice(0, 20);
}

/** What the website field becomes: an address with its scheme. */
const siteValue = (text: string) => (text.trim() ? (/^https?:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`) : '');

const isWebAddress = (u: string) => /^https?:\/\//i.test(u);

function normalizeExtraUrls(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const candidate = siteValue(item);
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (!seen.has(parsed.href)) {
        seen.add(parsed.href);
        out.push(parsed.href);
      }
    } catch {
      /* ignore malformed draft until valid */
    }
    if (out.length >= INBOX_LOGINEDIT_LIMITS.extraUrls) break;
  }
  return out;
}

function initialEditExtraUrls(edit?: LoginCopyEntry): string[] {
  if (!edit) return [];
  const primaryIdx = edit.urls.findIndex(isWebAddress);
  return edit.urls
    .filter((u, i) => i !== primaryIdx && isWebAddress(u))
    .slice(0, INBOX_LOGINEDIT_LIMITS.extraUrls);
}

const LOGIN_EXTENSION_FIELD_TYPES = ['text', 'hidden', 'question'] as const;

type GenTarget =
  | { kind: 'password' }
  | { kind: 'username' }
  | { kind: 'field'; id: string; initialMode: 'password' | 'passphrase' };

export function AddLoginView({ url, logins, pro, organize, syncedAlias, onDone, edit, persistDraft = true, initialDraft, returnTo }: {
  url: string;
  logins: LoginCopyEntry[];
  pro: boolean;
  organize?: OrganizeContext;
  /** Synced base email / catch-all domain from the app's encrypted organizer row. */
  syncedAlias?: { email?: string; domain?: string };
  /** The login to change; none adds a new one. */
  edit?: LoginCopyEntry;
  /** Persist unsaved draft in RAM-only storage.session (only while unlocked). */
  persistDraft?: boolean;
  /** Restored session draft when reopening a closed popup. */
  initialDraft?: LoginFormDraft;
  returnTo?: string;
  /** Back to the popup, with the footer message of a save. */
  onDone: (notice: Notice | null) => void;
}) {
  const { t } = useTranslation('extension');
  const editSite = edit ? loginEditBase(edit).url : '';
  const initialExtras = useMemo(() => initialEditExtraUrls(edit), [edit]);
  const [name, setName] = useState(initialDraft?.name ?? (edit ? edit.name : displayHost(url)));
  const [site, setSite] = useState(initialDraft?.site ?? (edit ? editSite : originOf(url)));
  const [extraSites, setExtraSites] = useState<string[]>(() => initialDraft?.extraSites ?? initialEditExtraUrls(edit));
  const [username, setUsername] = useState(initialDraft?.username ?? edit?.username ?? '');
  const [password, setPassword] = useState(initialDraft?.password ?? edit?.password ?? '');
  const [reveal, setReveal] = useState(false);
  const [copied, setCopied] = useState(false);
  const fieldsOmitted = !!edit?.fieldsOmitted;
  const notesOmitted = !!edit?.notesOmitted;
  const initialFields = useMemo(() => (edit && !edit.fieldsOmitted ? (edit.fields ?? []) : []), [edit]);
  const [totp, setTotp] = useState(initialDraft?.totp ?? edit?.totp ?? '');
  const [expires, setExpires] = useState(initialDraft?.expires ?? edit?.expires ?? '');
  const [customFields, setCustomFields] = useState<LoginField[]>(
    () => initialDraft?.customFields ?? (edit && !edit.fieldsOmitted ? fromInboxCustomFields(edit.fields) : []),
  );
  const [notes, setNotes] = useState(initialDraft?.notes ?? (edit && !edit.notesOmitted ? (edit.notes ?? '') : ''));
  const [pinned, setPinned] = useState(initialDraft?.pinned ?? edit?.pinned ?? false);
  const [folderId, setFolderId] = useState<string | null>(initialDraft?.folderId ?? null);
  const [newFolder, setNewFolder] = useState<InboxNewFolder | null>(null);
  const [tags, setTags] = useState<string[]>(initialDraft?.tags ?? []);
  const [tagDraft, setTagDraft] = useState(initialDraft?.tagDraft ?? '');
  const [generating, setGenerating] = useState<GenTarget | null>(null);
  const [genTab, setGenTab] = useState<'password' | 'passphrase' | 'username'>('password');
  const [fieldRevealSignals, setFieldRevealSignals] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (done || !persistDraft) return;
    const hasDraft = edit
      ? Boolean(
          name !== edit.name || site !== editSite || extraSites.length !== initialExtras.length ||
          extraSites.some((u, i) => u !== initialExtras[i]) || username !== edit.username ||
          password !== edit.password || totp !== edit.totp || expires !== (edit.expires ?? '') || (!notesOmitted && notes !== (edit.notes ?? '')) ||
          pinned !== edit.pinned || customFields.length !== initialFields.length ||
          customFields.some((f, i) => f.label !== initialFields[i]?.label || f.value !== initialFields[i]?.value || f.type !== initialFields[i]?.type),
        )
      : Boolean(
          name !== displayHost(url) || site !== originOf(url) || extraSites.length ||
          username.trim() || password || totp.trim() || expires || notes.trim() || customFields.length ||
          pinned || folderId || tags.length || tagDraft.trim(),
        );
    if (!hasDraft) {
      void clearPopupDraft();
      return;
    }
    const data: LoginFormDraft = {
      name, site, extraSites, username, password, totp, expires,
      customFields, notes, pinned, folderId, tags, tagDraft,
    };
    void writePopupDraft(edit
      ? { kind: 'editLogin', itemId: edit.item, baseHash: entryDraftHash(edit), ...(returnTo ? { returnTo } : {}), data }
      : { kind: 'addLogin', data });
  }, [done, persistDraft, edit, editSite, initialExtras, notesOmitted, initialFields, url, returnTo, name, site, extraSites, username, password, totp, expires, customFields, notes, pinned, folderId, tags, tagDraft]);

  const cancel = () => {
    void clearPopupDraft();
    onDone(null);
  };

  const hydrated = organize?.hydrated ?? true;
  useEffect(() => {
    if (hydrated && (!organize?.canFolder || !organize.unlocked || !organize.pro) && folderId !== null) {
      setFolderId(null);
    }
  }, [hydrated, organize?.canFolder, organize?.unlocked, organize?.pro, folderId]);

  const usernames = useMemo(() => knownUsernames(logins), [logins]);
  const normalizedExtras = useMemo(() => normalizeExtraUrls(extraSites), [extraSites]);
  const normalizedInitialExtras = useMemo(() => normalizeExtraUrls(initialExtras), [initialExtras]);
  const extraSitesChanged = !!edit && (
    normalizedExtras.length !== normalizedInitialExtras.length ||
    normalizedExtras.some((u, i) => u !== normalizedInitialExtras[i])
  );
  const candidateTargets = useMemo(() => {
    const targets = [siteValue(site) || url, ...normalizedExtras].filter(Boolean);
    return targets.length ? targets : [url];
  }, [site, url, normalizedExtras]);
  const twin = username.trim() !== '' && candidateTargets.some((target) =>
    matchLogins(logins, target).some((l) => l.item !== edit?.item && l.username.trim().toLowerCase() === username.trim().toLowerCase()),
  );
  const parsedCustom = useMemo(() => toInboxCustomFields(customFields), [customFields]);
  const customError = parsedCustom.valid
    ? null
    : parsedCustom.reason === 'tooLong'
      ? t('vault.customFieldTooLong')
      : t('shell:vaultItem.fieldNeedsName');
  const customItems = parsedCustom.valid ? parsedCustom.items : [];

  // Edit sends only what changed (P31). When editing extraSites on a login
  // whose body URL was empty (so `site` came from the first web extra URL),
  // also set `changed.url` so `setExtraUrls` never drops that first URL.
  const changed: LoginEditSet = {};
  if (edit) {
    if (name !== edit.name) changed.name = name.trim();
    if (site !== editSite || (extraSitesChanged && siteValue(site) !== '')) changed.url = siteValue(site);
    if (username !== edit.username) changed.username = username;
    if (password !== edit.password) changed.password = password;
    if (totp !== edit.totp) changed.totp = totp.trim();
    if (!notesOmitted && notes !== (edit.notes ?? '')) changed.notes = notes;
  }
  const fieldsChanged = !!edit && (fieldsOmitted ? customItems.length > 0 : !sameInboxCustomFields(customItems, initialFields));
  const expiresChanged = !!edit && expires !== (edit.expires ?? '');
  const pinnedChanged = !!edit && pinned !== edit.pinned;
  const unchanged = !!edit && Object.keys(changed).length === 0 && !extraSitesChanged && !pinnedChanged && !fieldsChanged && !expiresChanged;
  const totpBad = totp.trim() !== '' && !parseTotpInput(totp);
  const canSave = !busy && !done && (username || password) && !totpBad && !customError && !unchanged;

  const saveEdit = async (login: LoginCopyEntry) => {
    setBusy(true);
    setError(null);
    const request = {
      item: login.item,
      set: changed,
      addPasskeys: [],
      ...(extraSitesChanged ? { setExtraUrls: normalizedExtras } : {}),
      ...(pinnedChanged ? { pinned } : {}),
      ...(fieldsChanged ? (fieldsOmitted ? { addFields: customItems } : { setFields: customItems }) : {}),
      ...(expiresChanged ? { setExpires: expires || null } : {}),
      base: loginEditBase(login),
    };
    const result = (await browser.runtime.sendMessage({ type: 'saveLoginEdit', request }).catch(() => null)) as LoginEditResult | null;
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
    const request = {
      name: name.trim(),
      url: originOf(site.trim()) || (site.trim() ? `https://${site.trim()}` : ''),
      ...(normalizedExtras.length ? { extraUrls: normalizedExtras } : {}),
      username,
      password,
      totp: totp.trim(),
      notes,
      ...(customItems.length ? { fields: customItems } : {}),
      ...(expires ? { expires } : {}),
      ...(pinned ? { pinned: true } : {}),
      ...(nextTags.length ? { tags: nextTags } : {}),
      ...(folder ? { folder } : {}),
      ...(pendingNew ? { newFolder: pendingNew } : {}),
    };
    const result = (await browser.runtime.sendMessage({ type: 'saveLogin', request })) as SaveResult | null;
    setBusy(false);
    if (result && (result.state === 'sent' || result.state === 'queued')) {
      // Save says Saved for a moment, then the sheet closes and the footer says where it went.
      setDone(true);
      void clearPopupDraft();
      const sent = result.state === 'sent';
      window.setTimeout(() => onDone(sent
        ? { title: t('notice.loginSaved'), detail: t('notice.vaultNextSync') }
        : { tone: 'info', title: t('notice.savedHere'), detail: t('notice.goesOutOnline') }), DONE_HOLD_MS);
      return;
    }
    setError(result?.state === 'full' ? t('clip.queueFull') : t('clip.failed'));
  };

  if (generating) {
    const GenIcon = GENERATOR_TAB_ICONS[genTab];
    const initialMode = generating.kind === 'field' ? generating.initialMode : generating.kind;
    return (
      <>
        <SheetHeader
          icon={<GenIcon />}
          title={t(GENERATOR_TAB_TITLES[genTab])}
          onBack={() => setGenerating(null)}
        />
        <GeneratorView
          initialMode={initialMode}
          siteHint={site || url || name}
          syncedAlias={syncedAlias}
          onTabChange={setGenTab}
          onGenerate={(value, kind) => {
            if (generating.kind === 'field') {
              setCustomFields((prev) => prev.map((f) => (f.id === generating.id ? { ...f, value } : f)));
              setFieldRevealSignals((prev) => ({ ...prev, [generating.id]: (prev[generating.id] ?? 0) + 1 }));
            } else if (kind === 'username') {
              setUsername(value);
            } else {
              setPassword(value);
              setReveal(true);
            }
            setGenerating(null);
          }}
        />
      </>
    );
  }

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
        title={edit ? t('logins.editTitle') : t('menu.addLogin')}
        onBack={cancel}
        end={<PinToggleButton pinned={pinned} onToggle={() => setPinned((p) => !p)} />}
      />
      <div>
        <FieldLabel icon={<Tag />} htmlFor="pn-name">{t('shell:vaultItem.fieldName')}</FieldLabel>
        <input id="pn-name" value={name} onChange={(e) => setName(e.target.value)} className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`} dir="auto" />
      </div>
      <div>
        <FieldLabel icon={<Globe />} htmlFor="pn-site">{t('auth:loginForm.websiteLabel')}</FieldLabel>
        <input id="pn-site" value={site} onChange={(e) => setSite(e.target.value)} autoComplete="off" {...NO_TEXT_ASSIST} className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`} dir="ltr" inputMode="url" />
        {extraSites.map((extra, idx) => (
          <div key={idx} className="mt-1.5 flex gap-1.5">
            <input
              value={extra}
              onChange={(e) => setExtraSites(extraSites.map((u, j) => (j === idx ? e.target.value : u)))}
              placeholder="https://"
              autoComplete="off"
              {...NO_TEXT_ASSIST}
              aria-label={t('auth:loginForm.websiteLabel')}
              className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`}
              dir="ltr"
              inputMode="url"
            />
            <HoverLabel label={t('auth:loginForm.removeWebsite')} position="start">
              <button
                type="button"
                onClick={() => setExtraSites(extraSites.filter((_, j) => j !== idx))}
                aria-label={t('auth:loginForm.removeWebsite')}
                className={`${FIELD_BUTTON} bg-surface-2 shadow-xs`}
              >
                <Trash />
              </button>
            </HoverLabel>
          </div>
        ))}
        {extraSites.length < INBOX_LOGINEDIT_LIMITS.extraUrls && (
          <DashedAddButton
            fullWidth
            className="mt-2"
            onClick={() => setExtraSites([...extraSites, ''])}
          >
            {t('shell:contacts.addWebsite')}
          </DashedAddButton>
        )}
      </div>
      <div>
        <FieldLabel icon={<User />} htmlFor="pn-username">{t('auth:loginForm.usernameLabel')}</FieldLabel>
        <input
          id="pn-username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          list="pn-usernames"
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          autoFocus
          className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`}
          dir="auto"
        />
        <datalist id="pn-usernames">
          {usernames.map((u) => <option key={u} value={u} />)}
        </datalist>
        <Button
          action="generate"
          onClick={() => { setGenTab('username'); setGenerating({ kind: 'username' }); }}
          className="mt-2 bg-surface-2 shadow-xs"
        >
          {t('auth:loginForm.generateUsername')}
        </Button>
      </div>
      {twin && <Callout look="card" tone="warning">{t('logins.duplicate')}</Callout>}
      <div>
        <FieldLabel icon={<Lock />} htmlFor="pn-password">{t('auth:loginForm.passwordLabel')}</FieldLabel>
        <div className="flex gap-1.5">
          <PasswordField
            id="pn-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            revealed={reveal}
            placeholder={t('auth:loginForm.passwordPlaceholder')}
            fieldClass={`${FIELD_CLASS} !bg-surface-2 shadow-xs`}
          />
          <VaultFieldAction kind="reveal" active={reveal} title={reveal ? t('auth:loginForm.hidePassword') : t('auth:loginForm.showPassword')} onClick={() => setReveal(!reveal)} />
          <VaultFieldAction
            kind="copy"
            active={copied}
            title={t('auth:loginForm.copyPassword')}
            onClick={() => {
              if (password) void copyAndClear(password).then((ok) => setCopied(ok));
            }}
          />
        </div>
        <Button
          action="generate"
          onClick={() => { setGenTab('password'); setGenerating({ kind: 'password' }); }}
          className="mt-2 bg-surface-2 shadow-xs"
        >
          {t('auth:loginForm.generatePassword')}
        </Button>
      </div>
      <div>
        <FieldLabel icon={<Shield />} htmlFor="pn-totp">{t('auth:loginForm.totpLabel')}</FieldLabel>
        <input
          id="pn-totp"
          value={totp}
          onChange={(e) => setTotp(e.target.value)}
          placeholder={t('auth:loginForm.totpPlaceholder')}
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          className={`${FIELD_CLASS} !bg-surface-2 shadow-xs font-mono`}
          dir="ltr"
        />
        {totpBad ? (
          <p className="mt-1 text-small text-danger">{t('auth:loginForm.totpInvalid')}</p>
        ) : totp.trim() && !pro ? (
          <p className={`mt-1 ${SETTINGS_HELP}`}>{t('auth:loginForm.totpProNote')}</p>
        ) : null}
      </div>
      <VaultCustomFields
        fields={customFields}
        onChange={setCustomFields}
        appendOnly={fieldsOmitted}
        types={LOGIN_EXTENSION_FIELD_TYPES}
        revealSignals={fieldRevealSignals}
        onGenerateField={(field) => {
          const mode = field.type === 'question' && pro ? 'passphrase' : 'password';
          setGenTab(mode);
          setGenerating({ kind: 'field', id: field.id, initialMode: mode });
        }}
      />
      {customError && <p className="text-small text-danger">{customError}</p>}
      {!notesOmitted && (
        <div>
          <FieldLabel icon={<NotePencil />} htmlFor="pn-notes">{t('common:cardForm.notes')}</FieldLabel>
          <textarea
            id="pn-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={INBOX_LOGINEDIT_LIMITS.notes}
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
