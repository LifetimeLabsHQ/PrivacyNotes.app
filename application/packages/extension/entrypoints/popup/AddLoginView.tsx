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
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { generateTotpCode, parseTotpInput, parseTotpScan, totpSecondsRemaining, type ParsedTotpUri } from '@notes/shared';
import { INBOX_LOGINEDIT_LIMITS, type LoginCopyEntry } from '@notes/shared/extension';
import { Globe, Lock, NotePencil, Scan, Shield, Tag, Trash, User } from '@web/icons';
import { Button } from '@web/ui/Button';
import { DashedAddButton } from '@web/ui/DashedAddButton';
import { Callout } from '@web/ui/feedback';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';
import { groupTotpCode } from '@web/TotpRing';
import { HoverLabel } from '@web/HoverLabel';
import { FIELD_BUTTON, FIELD_CLASS, FieldLabel, NO_TEXT_ASSIST } from '@web/formFields';
import { PasswordField } from '@web/PasswordText';
import { copyAndClear } from '../../src/copy';
import type { LoginFormDraft } from '../../src/draft';
import { displayHost } from '../../src/favicon';
import { matchLogins } from '../../src/match';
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

  useSheetDraft(!done && persistDraft, () => {
    const hasDraft = edit
      ? Boolean(
          sheet.draftCommonDirty ||
          name !== edit.name || site !== editSite || extraSites.length !== initialExtras.length ||
          extraSites.some((u, i) => u !== initialExtras[i]) || username !== edit.username ||
          password !== edit.password || totp !== edit.totp || expires !== (edit.expires ?? '') || (!notesOmitted && notes !== (edit.notes ?? '')),
        )
      : Boolean(
          sheet.draftCommonDirty ||
          name !== displayHost(url) || site !== originOf(url) || extraSites.length ||
          username.trim() || password || totp.trim() || expires || notes.trim(),
        );
    if (!hasDraft) return null;
    const data: LoginFormDraft = {
      name, site, extraSites, username, password, totp, expires,
      customFields, notes, ...sheet.draftOrganize,
    };
    return sheetDraft('Login', edit, returnTo, data);
  }, [edit, editSite, initialExtras, notesOmitted, url, returnTo, sheet.draftCommonDirty, sheet.draftOrganize, name, site, extraSites, username, password, totp, expires, customFields, notes]);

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
  const expiresChanged = !!edit && expires !== (edit.expires ?? '');
  const unchanged = !!edit && Object.keys(changed).length === 0 && !extraSitesChanged && !sheet.pinnedChanged && !sheet.fieldsChanged && !expiresChanged;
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

  const canSave = !busy && !done && (username || password || totp.trim()) && !totpBad && !customError && !unchanged;

  const saveEdit = (login: LoginCopyEntry) => sheet.send(() => {
    const request = {
      item: login.item,
      set: changed,
      addPasskeys: [],
      ...(extraSitesChanged ? { setExtraUrls: normalizedExtras } : {}),
      ...sheet.editExtras(),
      ...(expiresChanged ? { setExpires: expires || null } : {}),
      base: loginEditBase(login),
    };
    return browser.runtime.sendMessage({ type: 'saveLoginEdit', request });
  }, savedNotice(t, t('logins.saved')));

  const save = async () => {
    if (edit) return saveEdit(edit);
    // Save says Saved for a moment, then the sheet closes and the footer says where it went.
    return sheet.send(() => {
      const organized = sheet.organizeRequest();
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
        ...organized,
      };
      return browser.runtime.sendMessage({ type: 'saveLogin', request });
    }, savedNotice(t, t('notice.loginSaved')));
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
    <ItemSheetForm canSave={Boolean(canSave)} onSave={() => void save()}>
      <SheetHeader
        title={edit ? t('logins.editTitle') : t('menu.addLogin')}
        onBack={sheet.cancel}
        end={<PinToggleButton pinned={pinned} onToggle={() => sheet.setPinned((p) => !p)} />}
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
      <div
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
      {!edit && organize && <OrganizeFields {...organize} {...sheet.organizeProps} />}
      <VaultExpiryField value={expires} onChange={setExpires} />
      <ItemSheetFooter error={sheet.error} busy={busy} done={done} canSave={Boolean(canSave)} onCancel={sheet.cancel} />
    </ItemSheetForm>
  );
}
