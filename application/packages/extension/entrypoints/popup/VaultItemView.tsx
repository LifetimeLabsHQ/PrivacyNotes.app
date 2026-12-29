/**
 * Read-only detail sheet for a Login, Card, or SSH key in the browser
 * extension popup: shows every field the copy carries (including custom fields
 * and notes) with one-click reveal and copy, plus Edit and Open in PrivacyNotes.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { generateTotpCode, parseTotpInput, totpSecondsRemaining } from '@notes/shared';
import { identityAddressText, identityFullName } from '@web/identityBody';
import { vendorWebHref } from '@web/customBody';
import { singleLicenseKeyField } from '@web/customPresets';
import { isImeComposing } from '@web/imeComposing';
import { toLocalIso } from '@web/localDate';
import { APP_KEYS, KEY_OS, matchesKey } from '@web/shortcutMatch';
import { cardExpiryDayFromParts, vaultExpiryStatus } from '@web/vaultExpiry';
import { ArrowSquareOut, Copy, Key, Lock, NotePencil, PencilSimple, PushPin, Textbox, UserCircleDashed } from '@web/icons';
import { Button, IconButton } from '@web/ui/Button';
import { Kbd } from '@web/ui/misc';
import { HoverLabel } from '@web/HoverLabel';
import { VaultFieldAction } from '@web/ui/VaultFieldAction';
import { copyAndClear, copyPlain } from '../../src/copy';
import { displayHost } from '../../src/favicon';
import { secure } from '../../src/fill/choose';
import { APP_URL } from '../../src/config';
import { isUnlocked, shortcutUrl, stillShared } from '../../src/logins';
import type { BackgroundMessage } from '../../src/messages';
import { promptAllowed } from '../../src/notifyDecision';
import { readPrefs } from '../../src/prefs';
import { isPendingItem, type PendingSyncState } from '../../src/pending';
import { VaultItemCustomFields, ViewRow, type VaultCopyEntry } from '../../src/popup/vaultItemCore';
import { IdentityDetailFields } from '../../src/popup/vaultItemIdentityFields';
import { CardDetailFields, CustomDetailFields, LoginDetailFields, SshDetailFields } from '../../src/popup/vaultItemPrimaryFields';
import { openUrl, SyncWait } from '../../src/popup/vaultShared';
import { useNotify } from './Footer';
import { useViewPrefs } from './SettingsView';
import { SheetHeader } from './Sheet';
import { useSecondTick } from './TotpBar';
import { MismatchFillCallout, fillNotice, hasLoginFillValues } from './VaultView';

export function VaultItemView({
  entry,
  canFill,
  domainMismatch = false,
  pageUrl = '',
  fillKeys,
  pendingState,
  pulling = false,
  onRefresh,
  onFill,
  onEdit,
  onBack,
  onLock,
}: {
  entry: VaultCopyEntry;
  canFill?: boolean;
  domainMismatch?: boolean;
  pageUrl?: string;
  fillKeys?: string;
  pendingState?: PendingSyncState;
  pulling?: boolean;
  onRefresh?: () => void;
  onFill?: (allowDomainMismatch?: boolean) => Promise<void>;
  onEdit?: () => void;
  onBack: () => void;
  onLock: () => Promise<void>;
}) {
  const { t } = useTranslation('extension');
  const notify = useNotify();
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [peeking, setPeeking] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [filling, setFilling] = useState(false);
  const [confirmMismatch, setConfirmMismatch] = useState(false);
  const changeSite = entry.kind === 'login' && entry.password && !entry.item.startsWith('shared:') && !isPendingItem(entry.item)
    ? entry.urls.find((url) => /^https:\/\//i.test(url)) : undefined;
  const [allowedSite, setAllowedSite] = useState<string>();

  useEffect(() => {
    let current = true;
    if (changeSite) void readPrefs().then((prefs) => {
      if (current) setAllowedSite(prefs.askToUpdatePasswords && promptAllowed(prefs, changeSite, changeSite) ? changeSite : undefined);
    });
    return () => { current = false; };
  }, [changeSite]);

  useEffect(() => setConfirmMismatch(false), [entry.item, domainMismatch]);

  const toggleReveal = async (key: string) => {
    if (!revealed[key] && entry.item.startsWith('shared:') && (!await stillShared(entry) || shortcutRef.current.entry !== entry)) return;
    setRevealed((prev) => ({ ...prev, [key]: !prev[key] }));
  };
  const isShownKey = (key: string) => !!revealed[key] || peeking;

  useEffect(() => {
    if (!copiedKey) return;
    const timer = setTimeout(() => setCopiedKey(null), 2000);
    return () => clearTimeout(timer);
  }, [copiedKey]);

  const { clearClipboard } = useViewPrefs();
  const copyValue = async (key: string, value: string, done: string, secret = true) => {
    if (!value) return;
    if (!(await isUnlocked())) {
      await onLock();
      return;
    }
    const ok = (!entry.item.startsWith('shared:') || await stillShared(entry)) &&
      (secret ? await copyAndClear(value) : await copyPlain(value));
    if (ok) {
      setCopiedKey(key);
      notify({ title: done, clearsAt: secret && clearClipboard > 0 ? Date.now() + clearClipboard * 1000 : undefined });
    } else {
      notify({ tone: 'danger', title: t('notice.copyFailed'), detail: t('auth:signIn.tryAgain') });
    }
  };

  const totp = entry.kind === 'login' && entry.totp ? parseTotpInput(entry.totp) : null;
  const now = useSecondTick(!!totp);
  const totpCode = totp ? generateTotpCode(totp, now) : null;
  const totpLeft = totp ? totpSecondsRemaining(totp.period, now) : 0;

  // Popup-local single-key shortcuts and hold Option/Ctrl to peek.
  // Uses regular keydown inside the popup window, consuming zero Chrome command slots.
  const shortcutRef = useRef({ entry, totpCode, onEdit, copyValue, toggleReveal, t });
  shortcutRef.current = { entry, totpCode, onEdit, copyValue, toggleReveal, t };
  useEffect(() => {
    const peekKey = KEY_OS === 'mac' ? 'Alt' : 'Control';
    let held = false;
    const clear = () => { held = false; setPeeking(false); };
    const isInput = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposing(e) || isInput(e.target)) {
        clear();
        return;
      }
      if (e.key === peekKey) {
        const otherMod = e.metaKey || e.shiftKey || (KEY_OS === 'mac' ? e.ctrlKey : e.altKey);
        if (!otherMod && !e.repeat) {
          const item = shortcutRef.current.entry;
          held = true;
          if (!item.item.startsWith('shared:')) setPeeking(true);
          else void stillShared(item).then(ok => {
            if (ok && held && shortcutRef.current.entry === item) setPeeking(true);
          });
        }
        return;
      }
      clear();
      if (e.defaultPrevented) return;
      const cur = shortcutRef.current;
      const item = cur.entry;
      if (matchesKey(e, APP_KEYS.vaultEdit) && cur.onEdit) {
        e.preventDefault();
        cur.onEdit();
        return;
      }
      if (matchesKey(e, APP_KEYS.vaultReveal)) {
        e.preventDefault();
        if (item.kind === 'login') {
          if (item.password && !e.repeat) void cur.toggleReveal('password');
          return;
        }
        setRevealed((prev) => {
          const keys = item.kind === 'card'
            ? [item.number ? 'cardNumber' : '', item.cvv ? 'cvv' : ''].filter(Boolean)
            : item.kind === 'identity'
              ? [item.ssn ? 'ssn' : '', item.passportNumber ? 'passport' : ''].filter(Boolean)
              : item.kind === 'custom'
                ? (item.fields ?? [])
                  .map((f, idx) => ((f.type === 'hidden' || f.type === 'question') && f.value ? `field-${idx}` : ''))
                  .filter(Boolean)
                : [];
          if (keys.length === 0) return prev;
          const allShown = keys.every((k) => prev[k]);
          const next = { ...prev };
          for (const k of keys) next[k] = !allShown;
          return next;
        });
        return;
      }
      if (item.kind === 'login') {
        const user = item.username || item.passkeys?.find((p) => p.userName || p.displayName)?.userName || item.passkeys?.find((p) => p.displayName)?.displayName || '';
        if (matchesKey(e, APP_KEYS.vaultCopyUser) && user) {
          e.preventDefault();
          void cur.copyValue('username', user, cur.t('logins.usernameCopied'), false);
        } else if (matchesKey(e, APP_KEYS.vaultCopySecret) && item.password) {
          e.preventDefault();
          void cur.copyValue('password', item.password, cur.t('logins.passwordCopied'), true);
        } else if (matchesKey(e, APP_KEYS.vaultCopyCode) && cur.totpCode) {
          e.preventDefault();
          void cur.copyValue('totp', cur.totpCode, cur.t('logins.codeCopied'), true);
        } else if (matchesKey(e, APP_KEYS.vaultCopyUrl) && item.urls[0]) {
          e.preventDefault();
          void cur.copyValue('url-0', item.urls[0], cur.t('shell:vaultItem.copied'), false);
        } else if (matchesKey(e, APP_KEYS.vaultOpenUrl) && item.urls[0] && /^https?:\/\//i.test(item.urls[0])) {
          e.preventDefault();
          openUrl(item.urls[0]);
        }
      } else if (item.kind === 'card') {
        if (matchesKey(e, APP_KEYS.vaultCopyUser) && item.holder) {
          e.preventDefault();
          void cur.copyValue('holder', item.holder, cur.t('shell:vaultItem.copied'), false);
        } else if (matchesKey(e, APP_KEYS.vaultCopySecret) && item.number) {
          e.preventDefault();
          void cur.copyValue('cardNumber', item.number, cur.t('vault.numberCopied'), true);
        } else if (matchesKey(e, APP_KEYS.vaultCopyCode) && item.cvv) {
          e.preventDefault();
          void cur.copyValue('cvv', item.cvv, cur.t('vault.cvvCopied'), true);
        }
      } else if (item.kind === 'ssh') {
        if (matchesKey(e, APP_KEYS.vaultCopyUser) && item.host) {
          e.preventDefault();
          void cur.copyValue('host', item.host, cur.t('shell:vaultItem.copied'), false);
        } else if (matchesKey(e, APP_KEYS.vaultCopyUrl) && item.publicKey) {
          e.preventDefault();
          void cur.copyValue('publicKey', item.publicKey, cur.t('vault.publicKeyCopied'), false);
        }
      } else if (item.kind === 'identity') {
        const fullName = identityFullName(item);
        const addr = identityAddressText(item);
        if (matchesKey(e, APP_KEYS.vaultCopyUser) && (fullName || item.email)) {
          e.preventDefault();
          void cur.copyValue('name', fullName || item.email, cur.t(fullName ? 'vault.nameCopied' : 'vault.emailCopied'), false);
        } else if (matchesKey(e, APP_KEYS.vaultCopySecret) && (item.ssn || item.passportNumber)) {
          e.preventDefault();
          const val = item.ssn || item.passportNumber;
          void cur.copyValue(item.ssn ? 'ssn' : 'passport', val, cur.t('shell:vaultItem.copied'), true);
        } else if (matchesKey(e, APP_KEYS.vaultCopyUrl) && addr) {
          e.preventDefault();
          void cur.copyValue('address', addr, cur.t('vault.addressCopied'), false);
        }
      } else if (item.kind === 'custom') {
        const licenseKey = singleLicenseKeyField(item.preset, item.fields ?? []);
        const href = item.website ? vendorWebHref(item.website) : null;
        if (matchesKey(e, APP_KEYS.vaultCopySecret) && licenseKey) {
          e.preventDefault();
          void cur.copyValue('licenseKey', licenseKey.value, cur.t('vault.licenseKeyCopied'), true);
        } else if (matchesKey(e, APP_KEYS.vaultCopyUrl) && item.website) {
          e.preventDefault();
          void cur.copyValue('website', item.website, cur.t('shell:vaultItem.copied'), false);
        } else if (matchesKey(e, APP_KEYS.vaultOpenUrl) && href) {
          e.preventDefault();
          openUrl(href);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === peekKey) clear();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clear);
    };
  }, []);

  const loginUser = entry.kind === 'login'
    ? (entry.username || entry.passkeys?.find((p) => p.userName || p.displayName)?.userName || entry.passkeys?.find((p) => p.displayName)?.displayName || '')
    : '';
  const title =
    entry.name ||
    (entry.kind === 'login'
      ? loginUser
      : entry.kind === 'card'
        ? entry.holder
        : entry.kind === 'identity'
          ? (identityFullName(entry) || entry.company || entry.email || t('shell:vaultItem.untitledIdentity'))
          : entry.kind === 'custom'
            ? t('shell:vaultItem.untitledCustom')
            : '');
  const singleLicenseKey = entry.kind === 'custom' ? singleLicenseKeyField(entry.preset, entry.fields ?? []) : null;
  const pending = isPendingItem(entry.item);
  const expiryDay = entry.kind === 'card'
    ? cardExpiryDayFromParts(entry.expMonth, entry.expYear)
    : (entry.expires ?? null);
  const expiryStatus = expiryDay ? vaultExpiryStatus(expiryDay, toLocalIso(new Date())) : null;

  return (
    <div className="pb-3">
      <SheetHeader
        title={
          <span className="inline-flex items-center gap-1.5 truncate">
            {entry.pinned && <PushPin aria-hidden="true" className="shrink-0 text-pn-muted" weight="fill" />}
            <span className="truncate">{title}</span>
          </span>
        }
        onBack={onBack}
        end={
          <>
            {!pending && !entry.item.startsWith('shared:') && (
              <IconButton label={t('vault.openInApp')} position="below-end" onClick={() => openUrl(shortcutUrl(entry.item))}>
                <ArrowSquareOut aria-hidden="true" />
              </IconButton>
            )}
            {onEdit && (
              <HoverLabel label={t('common:actions.edit')} keys="E" position="below-end">
                <Button
                  variant="secondary"
                  icon={<PencilSimple aria-hidden="true" />}
                  onClick={onEdit}
                  className="bg-surface-2 shadow-xs"
                >
                  {t('common:actions.edit')}
                </Button>
              </HoverLabel>
            )}
          </>
        }
      />

      <div className="space-y-3 px-3 pt-3">
        {pendingState === 'waiting' ? (
          <SyncWait url={pending ? APP_URL : shortcutUrl(entry.item)} pulling={pulling} onRefresh={onRefresh} />
        ) : (pending || pendingState === 'saving') && (
          <p className="text-meta text-pn-muted" role="status">{t('notice.vaultNextSync')}</p>
        )}
        {canFill && onFill && (
          (entry.kind === 'login' && hasLoginFillValues(entry)) ||
          entry.kind === 'identity'
        ) && (
          confirmMismatch && entry.kind === 'login' ? (
            <MismatchFillCallout
              site={displayHost(pageUrl)}
              savedSite={entry.urls[0] ? displayHost(entry.urls[0]) : ''}
              busy={filling}
              onConfirm={() => {
                setFilling(true);
                void onFill(true).finally(() => {
                  setFilling(false);
                  setConfirmMismatch(false);
                });
              }}
              onCancel={() => setConfirmMismatch(false)}
            />
          ) : (
            <Button
              variant="primary"
              icon={<Textbox aria-hidden="true" />}
              disabled={filling}
              onClick={() => {
                if (entry.kind === 'login' && domainMismatch) {
                  if (!secure(pageUrl)) {
                    notify(fillNotice('insecure', t, 'login'));
                    return;
                  }
                  setConfirmMismatch(true);
                  return;
                }
                setFilling(true);
                void onFill(false).finally(() => setFilling(false));
              }}
              className="w-full justify-center"
            >
              <span>{t('logins.fill')}</span>
              {fillKeys && !domainMismatch && <span className="ms-1"><Kbd>{fillKeys}</Kbd></span>}
            </Button>
          )
        )}

        {changeSite && changeSite === allowedSite && (
          <div className="space-y-1">
            <Button
              icon={<ArrowSquareOut aria-hidden="true" />}
              className="w-full justify-center"
              disabled={filling}
              onClick={async () => {
                setFilling(true);
                const started = await browser.runtime.sendMessage({
                  type: 'startPasswordChange', item: entry.item, site: changeSite,
                } satisfies BackgroundMessage).catch(() => false);
                setFilling(false);
                if (!started) notify({ tone: 'danger', title: t('notify.updateFailed') });
              }}
            >
              {t('vault.changeOnSite', { site: displayHost(changeSite) })}
            </Button>
            <p className="text-meta text-pn-muted">{t('vault.changeHint')}</p>
          </div>
        )}
        {singleLicenseKey && (
          <Button
            variant="primary"
            icon={copiedKey === 'licenseKey' ? <Copy aria-hidden="true" /> : <Key aria-hidden="true" />}
            onClick={() => void copyValue('licenseKey', singleLicenseKey.value, t('vault.licenseKeyCopied'), true)}
            className="w-full justify-center"
          >
            <span>{t('common:customForm.copyLicenseKey')}</span>
            <span className="ms-1"><Kbd>P</Kbd></span>
          </Button>
        )}

        <div className="rounded-lg border border-divider bg-surface-2 divide-y divide-divider shadow-xs">
          {entry.kind === 'login' && (
            <LoginDetailFields
              entry={entry}
              copiedKey={copiedKey}
              copyValue={copyValue}
              isShownKey={isShownKey}
              toggleReveal={toggleReveal}
              totp={totp}
              totpCode={totpCode}
              totpLeft={totpLeft}
              now={now}
              expiryStatus={expiryStatus}
            />
          )}

          {entry.kind === 'card' && (
            <CardDetailFields
              entry={entry}
              copiedKey={copiedKey}
              copyValue={copyValue}
              isShownKey={isShownKey}
              toggleReveal={toggleReveal}
              expiryStatus={expiryStatus}
            />
          )}

          {entry.kind === 'ssh' && (
            <SshDetailFields
              entry={entry}
              copiedKey={copiedKey}
              copyValue={copyValue}
              expiryStatus={expiryStatus}
              pending={pending}
            />
          )}

          {entry.kind === 'identity' && (
            <IdentityDetailFields
              entry={entry}
              copiedKey={copiedKey}
              copyValue={copyValue}
              isShownKey={isShownKey}
              toggleReveal={toggleReveal}
              expiryStatus={expiryStatus}
            />
          )}

          <VaultItemCustomFields
            entry={entry}
            copiedKey={copiedKey}
            copyValue={copyValue}
            isShownKey={isShownKey}
            toggleReveal={toggleReveal}
          >
            {entry.kind === 'custom' && (
              <CustomDetailFields
                entry={entry}
                copiedKey={copiedKey}
                copyValue={copyValue}
                expiryStatus={expiryStatus}
              />
            )}
          </VaultItemCustomFields>

          {/* The persona this login was made with, as the app's login view
              names it: its title with a lock when it is behind the app's PIN;
              it opens in the app. None when it is in Trash or gone. */}
          {entry.kind === 'login' && entry.persona && (() => {
            const persona = entry.persona;
            const name = persona.name || t('shell:vaultItem.untitledPersona');
            return (
              <ViewRow icon={<UserCircleDashed />} label={t('shell:vaultItem.badgePersona')}>
                <button
                  type="button"
                  aria-label={name}
                  title={t('vault.openInApp')}
                  onClick={() => openUrl(shortcutUrl(persona.item))}
                  className="inline-flex max-w-full min-w-0 items-center gap-1.5 text-start text-accent hover:underline"
                >
                  {persona.locked && <Lock aria-hidden="true" className="shrink-0" />}
                  <span className="truncate">{name}</span>
                </button>
              </ViewRow>
            );
          })()}
        </div>

        {entry.notes && (
          <div className="rounded-lg border border-divider bg-surface-2 px-3 py-2.5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-meta font-medium text-pn-muted">
                <NotePencil aria-hidden="true" />
                <span>{t('common:cardForm.notes')}</span>
              </div>
              <VaultFieldAction
                kind="copy"
                active={copiedKey === 'notes'}
                title={t('common:actions.copy')}
                onClick={() => void copyValue('notes', entry.notes!, t('shell:vaultItem.copied'), true)}
              />
            </div>
            <div className="mt-1.5 text-body text-pn whitespace-pre-wrap wrap-anywhere">
              <bdi>{entry.notes}</bdi>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
