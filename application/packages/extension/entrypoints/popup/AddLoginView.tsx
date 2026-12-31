/**
 * Add a login with the Vault's own fields; Save seals it into the inbox and
 * the app adds it at its next sync. Edit mode (`edit`) sends only what
 * changed, as a `loginedit` row.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { generateTotpCode, parseTotpInput, parseTotpScan, totpSecondsRemaining, type ParsedTotpUri } from '@notes/shared';
import { INBOX_CUSTOM_FIELD_LIMITS, INBOX_LOGINEDIT_LIMITS, isAppBoundLogin, spaceLoginFingerprint, type AutofillSpace, type LoginCopyEntry } from '@notes/shared/extension';
import { Calendar, Globe, Key, Lock, NotePencil, Scan, Shield, SignIn, Stack, Tag, User } from '@web/icons';
import { Button } from '@web/ui/Button';
import { Checkbox } from '@web/ui/Checkbox';
import { DeleteButton } from '@web/ui/DeleteButton';
import { Callout } from '@web/ui/feedback';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';
import { VaultAddBar, type VaultAddChip } from '@web/VaultAddBar';
import { groupTotpCode } from '@web/TotpRing';
import { FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from '@web/formFields';
import { newLoginField, SIGN_IN_NAMES, type SignInProvider } from '@web/loginExtras';
import { SignInField } from '@web/SignInMethod';
import { rankSignIns } from '@web/signInUse';
import { PasswordField, usePasswordReveal } from '@web/PasswordText';
import { StrengthWord, usePasswordStrength } from '@web/PasswordStrengthLine';
import { copyAndClear } from '../../src/copy';
import type { LoginFormDraft } from '../../src/draft';
import { displayHost } from '../../src/favicon';
import { loginUsernames, matchedUsername, matchLogins } from '../../src/match';
import { canShareLogin, isSharedSpace, loginSpaces } from '../../src/loginSpaces';
import { stillShared } from '../../src/logins';
import { SpaceSelect } from './SpaceSelect';
import { loginEditBase, type LoginEditSet } from '../../src/pending';
import { decodeQrFromImage } from '../../src/qrDecode';
import type { OrganizeContext } from './ClipView';
import type { Notice } from './Footer';
import { GeneratorView } from './GeneratorView';
import { GENERATOR_TAB_ICONS, GENERATOR_TAB_TITLES } from '@web/PasswordGeneratorPanel';
import type { GeneratorTab } from '@web/passwordGen';
import { ItemSheetFooter, ItemSheetForm, savedNotice, sheetDraft, useItemSheet, useSheetDraft } from './ItemSheet';
import { OrganizeFields } from './OrganizeFields';
import { PinToggleButton, SheetHeader, VaultCustomFields, VaultExpiryField } from './Sheet';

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
  for (const l of logins) {
    if (l.username) count.set(l.username, (count.get(l.username) ?? 0) + 1);
    for (const u of l.extraUsernames ?? []) {
      if (u) count.set(u, (count.get(u) ?? 0) + 1);
    }
  }
  return [...count].sort((a, b) => b[1] - a[1]).map(([name]) => name).slice(0, 20);
}

function normalizeExtraUsernames(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= INBOX_LOGINEDIT_LIMITS.extraUsernames) break;
  }
  return out;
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
  | { kind: 'username'; index?: number }
  | { kind: 'field'; id: string; initialMode: 'password' | 'passphrase' };

export function AddLoginView({ url, oauth = false, logins, spaces, pro, organize, syncedAlias, onDone, onLiveSave, edit, persistDraft = true, initialDraft, returnTo }: {
  url: string;
  /** The OAuth shortcut starts without a captured password and requires a provider. */
  oauth?: boolean;
  logins: LoginCopyEntry[];
  spaces?: AutofillSpace[];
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
  onLiveSave?: () => void;
}) {
  const { t } = useTranslation('extension');
  const appBound = !!edit && isAppBoundLogin(edit.urls);
  const editSite = edit && !appBound ? loginEditBase(edit).url : '';
  const initialExtras = useMemo(() => (appBound ? [] : initialEditExtraUrls(edit)), [appBound, edit]);
  const initialExtraUsernames = useMemo(() => (edit?.extraUsernames ?? []).slice(0, INBOX_LOGINEDIT_LIMITS.extraUsernames), [edit]);
  const original = edit?.spaceId ?? 'personal';
  const [spaceId, setSpaceId] = useState(initialDraft?.spaceId ?? original);
  const [confirmed, setConfirmed] = useState(false);
  const choices = loginSpaces(spaces, t('shell:spaces.personal')).filter(s =>
    s.shared ? !oauth && (!edit || s.id === original || canShareLogin(edit)) : !isSharedSpace(original) || !edit?.moveRestricted);
  const destination = choices.find(s => s.id === spaceId);
  const live = isSharedSpace(spaceId) || isSharedSpace(original);
  const sharedSource = isSharedSpace(original) ? edit : undefined;
  const moved = spaceId !== original;
  const [name, setName] = useState(initialDraft?.name ?? (edit ? edit.name : displayHost(url)));
  const [site, setSite] = useState(appBound ? '' : (initialDraft?.site ?? (edit ? editSite : originOf(url))));
  const [extraSites, setExtraSites] = useState<string[]>(() => (appBound ? [] : (initialDraft?.extraSites ?? initialEditExtraUrls(edit))));
  const providers = useMemo(() => rankSignIns(logins, (login) => login.signIn), [logins]);
  const [signIn, setSignIn] = useState<SignInProvider | null>(
    initialDraft?.signIn !== undefined ? initialDraft.signIn : edit?.signIn ?? null,
  );
  const [addProvider, setAddProvider] = useState(false);
  const showProvider = oauth || !!signIn || addProvider;
  const signInChanged = signIn !== (edit?.signIn ?? null);
  const [addPassword, setAddPassword] = useState(false);
  const [username, setUsername] = useState(initialDraft?.username ?? edit?.username ?? '');
  const [extraUsernames, setExtraUsernames] = useState<string[]>(() => initialDraft?.extraUsernames ?? initialExtraUsernames);
  const [password, setPassword] = useState(initialDraft?.password ?? edit?.password ?? '');
  const strength = usePasswordStrength(password, username, site);
  const [reveal, setReveal, passwordRef] = usePasswordReveal();
  const [copied, setCopied] = useState(false);
  const [totp, setTotp] = useState(initialDraft?.totp ?? edit?.totp ?? '');
  const [totpScanError, setTotpScanError] = useState('');
  const [scanningQr, setScanningQr] = useState(false);
  const [totpTick, setTotpTick] = useState(() => Math.floor(Date.now() / 1000));
  const [expires, setExpires] = useState(initialDraft?.expires ?? edit?.expires ?? '');
  const [notes, setNotes] = useState(initialDraft?.notes ?? (edit && !edit.notesOmitted ? (edit.notes ?? '') : ''));
  const [generating, setGenerating] = useState<GenTarget | null>(null);
  const [genTab, setGenTab] = useState<GeneratorTab>('password');
  const [fieldRevealSignals, setFieldRevealSignals] = useState<Record<string, number>>({});
  const sheet = useItemSheet({ edit, initialDraft, organize, onDone });
  const { fieldsOmitted, notesOmitted, customFields, setCustomFields, customItems, customError, pinned, busy, done } = sheet;
  const [showTotp, setShowTotp] = useState(() => Boolean(totp.trim()));
  const [showExpiry, setShowExpiry] = useState(() => Boolean(expires));
  const [showNotes, setShowNotes] = useState(() => Boolean(notes));

  useEffect(() => { if (totp.trim()) setShowTotp(true); }, [totp]);
  useEffect(() => { if (expires) setShowExpiry(true); }, [expires]);

  useSheetDraft(!done && persistDraft, () => {
    if (live) return null;
    const hasDraft = edit
      ? Boolean(
          sheet.draftCommonDirty ||
          name !== edit.name || site !== editSite || extraSites.length !== initialExtras.length ||
          extraSites.some((u, i) => u !== initialExtras[i]) || username !== edit.username ||
          extraUsernames.length !== initialExtraUsernames.length ||
          extraUsernames.some((u, i) => u !== initialExtraUsernames[i]) ||
          password !== edit.password || totp !== edit.totp || expires !== (edit.expires ?? '') || (!notesOmitted && notes !== (edit.notes ?? '')),
        )
      : Boolean(
          sheet.draftCommonDirty ||
          name !== displayHost(url) || site !== originOf(url) || extraSites.length ||
          username.trim() || extraUsernames.some((u) => u.trim()) || password || totp.trim() || expires || notes.trim(),
        );
    if (!moved && !hasDraft && !signInChanged && !oauth) return null;
    const data: LoginFormDraft = {
      ...(oauth ? { oauth } : {}),
      spaceId, name, site, extraSites, signIn, username, ...(extraUsernames.length ? { extraUsernames } : {}), password, totp, expires,
      customFields, notes, ...sheet.draftOrganize,
    };
    return sheetDraft('Login', edit, returnTo, data);
  }, [live, moved, spaceId, edit, editSite, initialExtras, initialExtraUsernames, notesOmitted, url, returnTo, sheet.draftCommonDirty, sheet.draftOrganize, oauth, name, site, extraSites, signIn, signInChanged, username, extraUsernames, password, totp, expires, customFields, notes]);

  const usernames = useMemo(() => knownUsernames(logins.filter(l => (l.spaceId ?? 'personal') === spaceId)), [logins, spaceId]);
  const normalizedExtras = useMemo(() => (appBound ? [] : normalizeExtraUrls(extraSites)), [appBound, extraSites]);
  const normalizedInitialExtras = useMemo(() => (appBound ? [] : normalizeExtraUrls(initialExtras)), [appBound, initialExtras]);
  const extraSitesChanged = !!edit && !appBound && (
    normalizedExtras.length !== normalizedInitialExtras.length ||
    normalizedExtras.some((u, i) => u !== normalizedInitialExtras[i])
  );
  const normalizedExtraUsernames = useMemo(() => normalizeExtraUsernames(extraUsernames), [extraUsernames]);
  const normalizedInitialExtraUsernames = useMemo(() => normalizeExtraUsernames(initialExtraUsernames), [initialExtraUsernames]);
  const extraUsernamesChanged = !!edit && (
    normalizedExtraUsernames.length !== normalizedInitialExtraUsernames.length ||
    normalizedExtraUsernames.some((u, i) => u !== normalizedInitialExtraUsernames[i])
  );
  const candidateTargets = useMemo(() => {
    const targets = [siteValue(site) || url, ...normalizedExtras].filter(Boolean);
    return targets.length ? targets : [url];
  }, [site, url, normalizedExtras]);
  const draftNames = loginUsernames({ username, extraUsernames: normalizedExtraUsernames });
  const twin = draftNames.length > 0 && candidateTargets.some((target) =>
    matchLogins(logins, target).some((l) => l.item !== edit?.item && draftNames.some((name) => matchedUsername(l, name))),
  );
  // Edit sends only what changed (P31). When editing extraSites on a login
  // whose body URL was empty (so `site` came from the first web extra URL),
  // also set `changed.url` so `setExtraUrls` never drops that first URL.
  const changed: LoginEditSet = {};
  if (edit) {
    if (name.trim() !== edit.name) changed.name = name.trim();
    if (!appBound && (site !== editSite || (extraSitesChanged && siteValue(site) !== ''))) changed.url = siteValue(site);
    if (username !== edit.username) changed.username = username;
    if (password !== edit.password) changed.password = password;
    if (totp !== edit.totp) changed.totp = totp.trim();
    if (!notesOmitted && notes !== (edit.notes ?? '')) changed.notes = notes;
  }
  const expiresChanged = !!edit && expires !== (edit.expires ?? '');
  const unchanged = !!edit && !moved && !signInChanged && Object.keys(changed).length === 0 && !extraSitesChanged && !extraUsernamesChanged && !sheet.pinnedChanged && !sheet.fieldsChanged && !expiresChanged;
  const totpParams = useMemo(() => (totp.trim() ? parseTotpInput(totp) : null), [totp]);
  const totpBad = totp.trim() !== '' && !totpParams;
  useEffect(() => {
    if (!totpParams) return;
    const id = window.setInterval(() => setTotpTick(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [totpParams]);
  const totpPreview = useMemo(() => {
    if (!totpParams) return null;
    const now = totpTick * 1000;
    return {
      code: generateTotpCode(totpParams, now),
      secondsLeft: totpSecondsRemaining(totpParams.period, now),
    };
  }, [totpParams, totpTick]);

  const applyScannedTotp = useCallback((parsed: ParsedTotpUri) => {
    setTotp(parsed.uri);
    setTotpScanError('');
    if (!name.trim() && parsed.issuer) setName(parsed.issuer);
    if (!username.trim() && parsed.account) setUsername(parsed.account);
  }, [name, username]);

  const decodeAndApplyQr = useCallback(async (source: Blob | string) => {
    setShowTotp(true);
    setScanningQr(true);
    setTotpScanError('');
    try {
      const decoded = await decodeQrFromImage(source);
      if (!decoded) {
        setTotpScanError(t('logins.qrReadFailed'));
        return;
      }
      const res = parseTotpScan(decoded, { allowBareSecret: true });
      if (res.ok) {
        applyScannedTotp(res.value);
      } else if (res.reason === 'hotp_unsupported') {
        setTotpScanError(t('auth:qrScanner.hotpUnsupported'));
      } else if (res.reason === 'migration_unsupported') {
        setTotpScanError(t('auth:qrScanner.migrationUnsupported'));
      } else {
        setTotpScanError(t('auth:qrScanner.notTotpCode'));
      }
    } catch {
      setTotpScanError(t('logins.qrReadFailed'));
    } finally {
      setScanningQr(false);
    }
  }, [applyScannedTotp, t]);

  const scanTabQr = useCallback(async () => {
    if (scanningQr) return;
    setScanningQr(true);
    setTotpScanError('');
    try {
      const dataUrl = await browser.tabs.captureVisibleTab(undefined, { format: 'png' });
      if (!dataUrl) {
        setTotpScanError(t('logins.qrReadFailed'));
        setScanningQr(false);
        return;
      }
      await decodeAndApplyQr(dataUrl);
    } catch {
      setTotpScanError(t('logins.qrReadFailed'));
      setScanningQr(false);
    }
  }, [decodeAndApplyQr, scanningQr, t]);

  // Allow pasting a QR code screenshot straight into the Add/Edit login sheet.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void decodeAndApplyQr(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [decodeAndApplyQr]);

  const hasLogin = oauth
    ? signIn && (username.trim() || normalizedExtraUsernames.length > 0 || name.trim() || site.trim())
    : username || normalizedExtraUsernames.length > 0 || password || signIn || (edit && (totp.trim() || edit.passkeys?.length));
  const organized = sheet.organizeRequest();
  const folderSelected = !edit && !live && (organized.folder || organized.newFolder);
  const restricted = live && (signIn || normalizedExtraUsernames.length || expires || sheet.fieldsChanged || customItems.length ||
    (edit && (notes || totp)));
  const canSave = !busy && !done && hasLogin && !totpBad && !customError && !unchanged && !restricted && destination &&
    (!destination.shared || (confirmed && password));
  const notice = live ? (): Notice => {
    onLiveSave?.();
    return { tone: 'info', title: t('notice.spaceSent'), detail: t('notice.spaceSync') };
  } : savedNotice(t, t(edit ? 'logins.saved' : 'notice.loginSaved'));

  const saveEdit = (login: LoginCopyEntry) => sheet.send(() => {
    const request = {
      item: login.item,
      ...(live ? { sourceFingerprint: spaceLoginFingerprint(login) } : {}),
      ...(moved ? { spaceId } : {}),
      set: changed,
      ...(signInChanged ? { setSignIn: signIn } : {}),
      addPasskeys: [],
      ...(extraSitesChanged ? { setExtraUrls: normalizedExtras } : {}),
      ...(extraUsernamesChanged ? { setExtraUsernames: normalizedExtraUsernames } : {}),
      ...sheet.editExtras(),
      ...(expiresChanged ? { setExpires: expires || null } : {}),
      base: loginEditBase(login),
    };
    return browser.runtime.sendMessage({ type: 'saveLoginEdit', request });
  }, notice);

  const save = async () => {
    if (edit) return saveEdit(edit);
    return sheet.send(() => {
      const request = {
        ...(!folderSelected ? { spaceId } : {}),
        name: name.trim(),
        url: originOf(site.trim()) || (site.trim() ? `https://${site.trim()}` : ''),
        ...(normalizedExtras.length ? { extraUrls: normalizedExtras } : {}),
        ...(normalizedExtraUsernames.length ? { extraUsernames: normalizedExtraUsernames } : {}),
        ...(signIn ? { signIn } : {}),
        username,
        password,
        totp: totp.trim(),
        notes,
        ...(customItems.length ? { fields: customItems } : {}),
        ...(expires ? { expires } : {}),
        ...(pinned ? { pinned: true } : {}),
        ...(!live ? organized : {}),
      };
      return browser.runtime.sendMessage({ type: 'saveLogin', request });
    }, notice);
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
          pro={pro}
          onTabChange={setGenTab}
          onGenerate={(value, kind) => {
            if (generating.kind === 'field') {
              setCustomFields((prev) => prev.map((f) => (f.id === generating.id ? { ...f, value } : f)));
              setFieldRevealSignals((prev) => ({ ...prev, [generating.id]: (prev[generating.id] ?? 0) + 1 }));
            } else if (kind === 'username') {
              if (generating.kind === 'username' && generating.index !== undefined) {
                const idx = generating.index;
                setExtraUsernames((prev) => prev.map((u, j) => (j === idx ? value : u)));
              } else {
                setUsername(value);
              }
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

  const nameField = (
    <div>
      <FieldLabel icon={<Tag />} htmlFor="pn-name">{t('shell:vaultItem.fieldName')}</FieldLabel>
      <input id="pn-name" value={name} onChange={(e) => setName(e.target.value)} className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`} dir="auto" />
    </div>
  );

  const websiteField = (
    <div>
      <FieldLabel icon={<Globe />} htmlFor="pn-site">{t('auth:loginForm.websiteLabel')}</FieldLabel>
      <div className="flex gap-1.5">
        <input id="pn-site" value={site} onChange={(e) => setSite(e.target.value)} autoComplete="off" {...NO_TEXT_ASSIST} className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`} dir="ltr" inputMode="url" />
        {extraSites.length < INBOX_LOGINEDIT_LIMITS.extraUrls && (
          <VaultFieldAction
            kind="add"
            position="above-end"
            title={t('shell:contacts.addWebsite')}
            onClick={() => setExtraSites([...extraSites, ''])}
          />
        )}
      </div>
      {extraSites.map((extra, idx) => (
        <div key={idx} className="mt-1.5 flex items-center gap-1.5">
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
          <DeleteButton
            kind="remove"
            label={t('auth:loginForm.removeWebsite')}
            position="above-end"
            tabIndex={-1}
            onConfirm={() => setExtraSites(extraSites.filter((_, j) => j !== idx))}
          />
        </div>
      ))}
    </div>
  );

  const accountFields = (
    <>
      {showProvider && (
        <SignInField value={signIn} providers={providers} locked={busy || done} onChange={(next) => {
          setAddProvider(false);
          setSignIn(next);
        }} />
      )}
      <div>
        <FieldLabel icon={<User />} htmlFor="pn-username">
          {signIn ? t('auth:loginForm.signInAccount', { provider: SIGN_IN_NAMES[signIn] }) : t('auth:loginForm.usernameLabel')}
        </FieldLabel>
        <div className="flex gap-1.5">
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
          {!oauth && !signIn && (
            <VaultFieldAction
              kind="generate"
              title={t('auth:loginForm.generateUsername')}
              onClick={() => { setGenTab('username'); setGenerating({ kind: 'username' }); }}
            />
          )}
          {!live && extraUsernames.length < INBOX_LOGINEDIT_LIMITS.extraUsernames && (
            <VaultFieldAction
              kind="add"
              position="above-end"
              title={t('auth:loginForm.addUsername')}
              onClick={() => setExtraUsernames([...extraUsernames, ''])}
            />
          )}
        </div>
        {extraUsernames.map((extraUser, idx) => (
          <div key={idx} className="mt-1.5 flex items-center gap-1.5">
            <input
              value={extraUser}
              onChange={(e) => setExtraUsernames(extraUsernames.map((u, j) => (j === idx ? e.target.value : u)))}
              list="pn-usernames"
              autoComplete="off"
              {...NO_TEXT_ASSIST}
              aria-label={t('auth:loginForm.usernameLabel')}
              className={`${FIELD_CLASS} !bg-surface-2 shadow-xs`}
              dir="auto"
            />
            {!oauth && !signIn && (
              <VaultFieldAction
                kind="generate"
                title={t('auth:loginForm.generateUsername')}
                onClick={() => { setGenTab('username'); setGenerating({ kind: 'username', index: idx }); }}
              />
            )}
            <DeleteButton
              kind="remove"
              label={t('auth:loginForm.removeUsername')}
              position="above-end"
              tabIndex={-1}
              onConfirm={() => setExtraUsernames(extraUsernames.filter((_, j) => j !== idx))}
            />
          </div>
        ))}
        <datalist id="pn-usernames">
          {usernames.map((u) => <option key={u} value={u} />)}
        </datalist>
      </div>
      {twin && <Callout look="card" tone="warning">{t('logins.duplicate')}</Callout>}
    </>
  );

  const passwordVisible = (!oauth && !signIn) || Boolean(password) || addPassword;
  const totpVisible = showTotp || Boolean(totp.trim()) || totpBad || Boolean(totpScanError);
  const expiryVisible = showExpiry || Boolean(expires);
  const notesVisible = !notesOmitted && (showNotes || Boolean(notes));
  const recoveryLabel = t('auth:loginForm.recoveryField');
  const licenseKeyLabel = t('auth:loginForm.licenseKeyField');
  const hasRecoveryField = customFields.some((f) => f.label.trim().toLowerCase() === recoveryLabel.toLowerCase());
  const hasLicenseKeyField = customFields.some((f) => f.label.trim().toLowerCase() === licenseKeyLabel.toLowerCase());

  const addChips: VaultAddChip[] = [];
  if (customFields.length === 0 && !customError) {
    addChips.push({
      key: 'field',
      label: t('shell:repeat.custom'),
      icon: <Tag />,
      onAdd: () => setCustomFields([...customFields, newLoginField('text')]),
    });
  }
  if (!passwordVisible) {
    addChips.push({
      key: 'password',
      label: t('auth:loginForm.passwordLabel'),
      icon: <Lock />,
      onAdd: () => setAddPassword(true),
    });
  }
  if (!totpVisible) {
    addChips.push({
      key: 'totp',
      label: t('security:modal.tabTwoFactor'),
      icon: <Shield />,
      onAdd: () => setShowTotp(true),
    });
  }
  if (!hasRecoveryField && customFields.length < INBOX_CUSTOM_FIELD_LIMITS.count) {
    addChips.push({
      key: 'recovery',
      label: recoveryLabel,
      icon: <Key />,
      onAdd: () => {
        setCustomFields([...customFields, newLoginField('hidden', recoveryLabel)]);
      },
    });
  }
  if (!hasLicenseKeyField && customFields.length < INBOX_CUSTOM_FIELD_LIMITS.count) {
    addChips.push({
      key: 'licenseKey',
      label: licenseKeyLabel,
      icon: <Key />,
      onAdd: () => {
        setCustomFields([...customFields, newLoginField('hidden', licenseKeyLabel)]);
      },
    });
  }
  if (!showProvider) {
    addChips.push({
      key: 'oauth',
      label: t('menu.addOAuth'),
      icon: <SignIn />,
      onAdd: () => setAddProvider(true),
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
    <ItemSheetForm canSave={Boolean(canSave)} onSave={() => void save()}>
      <SheetHeader
        title={edit ? t('logins.editTitle') : t(oauth ? 'menu.addOAuthLogin' : 'menu.addLogin')}
        onBack={sheet.cancel}
        end={<PinToggleButton pinned={pinned} onToggle={() => sheet.setPinned((p) => !p)} />}
      />
      <div
        className="space-y-3"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDrop={(e) => {
          const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'));
          if (!file) return;
          e.preventDefault();
          void decodeAndApplyQr(file);
        }}
      >
        {folderSelected ? <p className="text-small text-pn-muted">{t('logins.folderSpace')}</p> : choices.length > 1 && (
          <div>
            <FieldLabel icon={<Stack />} htmlFor="pn-login-space">{t('shell:spaces.label')}</FieldLabel>
            <SpaceSelect id="pn-login-space" spaces={choices} value={spaceId} disabled={busy || done}
              onChange={id => { setSpaceId(id); setConfirmed(false); }} />
          </div>
        )}
        {destination?.shared && (
          <Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}
            label={t('autofill:confirmSharedLogin', { space: destination.name })}
            description={!edit && (notes || totp) ? t('logins.shareExtras') : undefined} />
        )}
        {!oauth && nameField}
        {accountFields}
        {passwordVisible && (
          <div>
            <FieldLabel icon={<Lock />} htmlFor="pn-password" end={<StrengthWord strength={strength} />}>{t('auth:loginForm.passwordLabel')}</FieldLabel>
            <div className="flex gap-1.5 [&_input]:bg-surface-2 [&_input]:shadow-xs">
              <PasswordField
                inputRef={passwordRef}
                id="pn-password"
                value={password}
                onChange={(e) => { setAddPassword(true); setPassword(e.target.value); }}
                revealed={reveal}
                fieldClass={FIELD_CLASS}
                strength={strength}
              />
              <VaultFieldAction
                kind="reveal"
                active={reveal}
                title={reveal ? t('auth:loginForm.hidePassword') : t('auth:loginForm.showPassword')}
                onClick={async () => { if (reveal || !sharedSource || await stillShared(sharedSource)) setReveal(!reveal); }}
              />
              <VaultFieldAction
                kind="generate"
                title={t('auth:loginForm.generatePassword')}
                onClick={() => { setGenTab('password'); setGenerating({ kind: 'password' }); }}
              />
              <VaultFieldAction
                kind="copy"
                disabled={!password}
                position="above-end"
                active={copied}
                title={t('auth:loginForm.copyPassword')}
                onClick={async () => {
                  if (password && (!sharedSource || await stillShared(sharedSource))) setCopied(await copyAndClear(password));
                }}
              />
            </div>
          </div>
        )}
        {oauth && nameField}
        {!appBound && websiteField}
        {totpVisible && (
          <div>
            <FieldLabel icon={<Shield />} htmlFor="pn-totp">{t('auth:loginForm.totpLabel')}</FieldLabel>
            <input
              id="pn-totp"
              value={totp}
              onChange={(e) => { setTotp(e.target.value); if (totpScanError) setTotpScanError(''); }}
              placeholder={t('auth:loginForm.totpPlaceholder')}
              autoComplete="off"
              {...NO_TEXT_ASSIST}
              className={`${FIELD_CLASS} !bg-surface-2 shadow-xs font-mono`}
              dir="ltr"
            />
            <Button
              icon={<Scan aria-hidden="true" className="text-accent" />}
              onClick={() => void scanTabQr()}
              disabled={scanningQr}
              className="mt-2 bg-surface-2 shadow-xs"
            >
              {t('logins.scanQrTab')}
            </Button>
            {totpBad ? (
              <p className="mt-1 text-small text-danger">{t('auth:loginForm.totpInvalid')}</p>
            ) : totpScanError ? (
              <p className="mt-1 text-small text-danger">{totpScanError}</p>
            ) : totpPreview ? (
              <p className="mt-1 text-small text-pn-muted font-mono tabular-nums" dir="ltr">
                {groupTotpCode(totpPreview.code)} · {totpPreview.secondsLeft}s
              </p>
            ) : (
              <p className="mt-1 text-meta text-pn-muted">{t('logins.qrDropPasteHint')}</p>
            )}
          </div>
        )}
        {expiryVisible && <VaultExpiryField value={expires} onChange={setExpires} />}
        {notesVisible && (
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
        {(customFields.length > 0 || Boolean(customError)) && (
          <>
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
          </>
        )}
        {(!live || !edit) && <VaultAddBar chips={live ? addChips.filter(c => c.key === 'totp' || c.key === 'notes') : addChips} disabled={busy || done} />}
        {!edit && !live && organize && <OrganizeFields {...organize} {...sheet.organizeProps} canFolder={spaceId === 'personal' && organize.canFolder} />}
      </div>
      <ItemSheetFooter error={live && sheet.error ? t('notice.spaceFailed') : sheet.error}
        doneLabel={live ? t('notice.sent') : undefined} busy={busy} done={done} canSave={Boolean(canSave)} onCancel={sheet.cancel} />
    </ItemSheetForm>
  );
}
