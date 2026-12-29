// The view mode of each Vault item kind. They take the decrypted item, so every export here is read by
// VaultItem.tsx only, and the parts that see a secret (TotpField) stay private to this file.
import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { usePersonaLinks } from '../personaLinksContext';
import { PersonaAvatarLazy as PersonaAvatar } from '../PersonaAvatarLazy';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { LocalNote } from '../db';
import { parseLoginBody } from '../LoginForm';
import { LoginHistory } from './LoginHistory';
import { LoginPersona } from '../LoginPersona';
import { detectCardNetwork, formatCardNumber, parseCardBody } from '../CardForm';
import { CardNetworkLogo } from '../CardNetworkLabel';
import { parseSshKeyBody } from '../SshKeyForm';
import { identityAddressText, identityFullName, parseIdentityBody } from '../identityBody';
import { parseWifiBody } from '../wifiBody';
import { activeLocale } from '../i18n';
import { parsePersonaBody, personaAddressText } from '../personaBody';
import { domainFromUrlString } from '../favicon';
import { Copy, Check, Download, ArrowSquareOut, Key, CreditCard, Fingerprint, Lock, Globe, SignIn, User, Calendar, MapPin, Tag, Shield, BellSimple, Terminal, TextAa, UserCircleDashed } from '../icons';
import { openExternal } from '../openExternal';
import { DETAIL_COLUMN, DetailAction, DetailCopyAction, DetailHero, DetailLink, DetailRow, DetailTile } from '../detailPane';
import { Button, ButtonRow, Kbd } from '../ui';
import type { CopyFn } from '../clipboard';
import { parseTotpInput, generateTotpCode, totpSecondsRemaining } from '@notes/shared';
import { MASKED_SECRET, PasswordText } from '../PasswordText';
import { LoginStrength, PasswordHealth, ReusedLogins } from '../PasswordHealth';
import { cardExtrasOf, customExtrasOf, loginExtrasOf, sshExtrasOf, webHref } from '../loginExtras';
import { parseCustomBody, vendorWebHref } from '../customBody';
import { singleLicenseKeyField } from '../customPresets';
import { sshKeyFingerprint, sshKeyType } from '../sshKeyBody';
import { saveFailureText } from '../saveFile';
import { TotpRing, groupTotpCode } from '../TotpRing';
import { NotesThenFields, RevealAction } from '../CustomFields';
import { ProviderName } from '../ProviderName';
import type { LargeSecretCharView } from '../LargeSecretModal';
import { formatDay, formatInstant, toLocalIso } from '../intlFormat';
import { VaultExpiryBadge } from '../VaultExpiryBadge';
import { vaultAlertLeadLabel } from '../VaultExpiryFields';
import { effectiveVaultAlerts, vaultExpiryDay, vaultExpiryStatus, type VaultDayAlert } from '../vaultExpiry';
import { useVaultViewShortcuts } from './viewKeys';
import { ExtraUrlRow, LoginTile, TypeBadge, shownUrl, useCopyTip } from './viewParts';
import { useTotpClock } from './VaultTotpRow';

const IdentityViewBody = lazy(() => import('../vaultPeopleForms').then((m) => ({ default: m.IdentityViewBody })));
const PersonaViewBody = lazy(() => import('../vaultPeopleForms').then((m) => ({ default: m.PersonaViewBody })));
const WifiViewBody = lazy(() => import('../WifiForm').then((m) => ({ default: m.WifiViewBody })));
const CustomViewBody = lazy(() => import('../CustomForm').then((m) => ({ default: m.CustomViewBody })));

function TotpFieldLive({ params, copy, copied, showKeyHints }: {
  params: NonNullable<ReturnType<typeof parseTotpInput>>;
  copy: CopyFn;
  copied: string | null;
  showKeyHints?: boolean;
}) {
  const { t } = useTranslation('shell');
  const now = useTotpClock();
  const code = generateTotpCode(params, now);
  const secondsLeft = totpSecondsRemaining(params.period, now);

  return (
    <DetailRow
      label={t('security:mfaPrompt.codeLabel')}
      icon={<Shield />}
      actions={<DetailCopyAction value={code} id="totpCode" copied={copied} onCopy={copy} secret label={copied === 'totpCode' ? t('vaultItem.copied') : t('vaultItem.copyCode')} keys={showKeyHints ? 'C' : undefined} />}
    >
      <span className="inline-flex items-center gap-2">
        <span dir="ltr" className="font-mono tracking-wider tabular-nums" /* rtl-ok: generated digits, must not reorder */>
          {groupTotpCode(code)}
        </span>
        <TotpRing secondsLeft={secondsLeft} period={params.period} danger={secondsLeft <= 5} />
      </span>
    </DetailRow>
  );
}

/* The TOTP code is free on every tier: no Pro gate here. */
function TotpField({ raw, copy, copied, showKeyHints }: {
  raw: string;
  copy: CopyFn;
  copied: string | null;
  showKeyHints?: boolean;
}) {
  const { t } = useTranslation('shell');
  const params = useMemo(() => parseTotpInput(raw), [raw]);

  if (!params) {
    return (
      <DetailRow label={t('security:mfaPrompt.codeLabel')} icon={<Shield />}>
        <span className="text-pn-muted italic">{t('vaultItem.totpInvalid')}</span>
      </DetailRow>
    );
  }

  return <TotpFieldLive params={params} copy={copy} copied={copied} showKeyHints={showKeyHints} />;
}

/** Subtle reminder pill shown inside an item's Expires row when a reminder is active. */
function ExpiryAlertNote({ note, defaultVaultAlert }: { note: LocalNote; defaultVaultAlert: VaultDayAlert | null }) {
  const { t } = useTranslation('shell');
  const alerts = effectiveVaultAlerts(note, defaultVaultAlert);
  if (!alerts.length) return null;
  return (
    <span className="inline-flex items-center gap-1 text-meta text-pn-muted">
      <BellSimple aria-hidden="true" />
      {vaultAlertLeadLabel(alerts[0]!.days, t)}
    </span>
  );
}

function expiryDetails(note: LocalNote, defaultVaultAlert: VaultDayAlert | null, t: TFunction) {
  const day = vaultExpiryDay(note);
  if (!day) return { status: null, row: null };
  const status = vaultExpiryStatus(day, toLocalIso(new Date()));
  const row = (
    <DetailRow label={t('vaultItem.fieldExpires')} icon={<Calendar />}>
      <span className="inline-flex flex-wrap items-center gap-2">
        <span>{formatDay(day, 'date')}</span>
        <VaultExpiryBadge status={status} />
        <ExpiryAlertNote note={note} defaultVaultAlert={defaultVaultAlert} />
      </span>
    </DetailRow>
  );
  return { status, row };
}

export function LoginViewMode({ note, historyEnabled, onEdit, onQuickSave, locked, copy, copied, defaultVaultAlert, files, peek, peekKeys, showKeyHints, onLargeView, personaChipSlot }: {
  note: LocalNote;
  onEdit?: () => void;
  historyEnabled?: boolean;
  /** Immediate body save for tag-row persona linking in view mode. */
  onQuickSave: (id: string, body: string) => void;
  locked: boolean;
  /** The item's Files section, drawn last. */
  files: React.ReactNode;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
  personaChipSlot?: HTMLElement | null;
}) {
  const { t } = useTranslation('shell');
  const personaLinks = usePersonaLinks();
  const linkedPersona = personaLinks?.index.personaOf(note) ?? null;
  const data = parseLoginBody(note.body);
  const extras = loginExtrasOf(note.trackers);
  const [showPassword, setShowPassword] = useState(false);
  const passwordVisible = showPassword || peek;
  const domain = domainFromUrlString(data.url);
  const fullUrl = webHref(data.url);
  const copyTip = useCopyTip(copied);
  const expiry = expiryDetails(note, defaultVaultAlert, t);
  const totpParams = useMemo(() => (data.totp.trim() ? parseTotpInput(data.totp) : null), [data.totp]);

  useVaultViewShortcuts(true, {
    copyUser: data.username ? () => copy(data.username, 'username') : undefined,
    copySecret: data.password ? () => copy(data.password, 'password', { secret: true }) : undefined,
    copyCode: totpParams ? () => copy(generateTotpCode(totpParams, Date.now()), 'totpCode', { secret: true }) : undefined,
    copyUrl: data.url ? () => copy(data.url, 'url') : undefined,
    openUrl: fullUrl ? () => openExternal(fullUrl, { browser: true }) : undefined,
    toggleReveal: data.password ? () => setShowPassword((v) => !v) : undefined,
    largeView: data.password ? () => onLargeView(t('auth:loginForm.passwordLabel'), data.password) : undefined,
    edit: !locked ? onEdit : undefined,
  });

  return (
    <div className={`flex-1 p-6 ${DETAIL_COLUMN}`}>
      {personaChipSlot && (
        <LoginPersona
          noteId={note.id}
          body={note.body}
          fields={extras.fields}
          isNew={false}
          locked={locked}
          onBodyChange={onQuickSave}
          onFieldsChange={() => {}}
          chipSlot={personaChipSlot}
        />
      )}
      <DetailHero
        tile={<LoginTile domain={domain} />}
        title={domain || note.title || t('vaultItem.untitledLogin')}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <TypeBadge type="login" />
            <VaultExpiryBadge status={expiry.status} />
          </span>
        }
        onEdit={onEdit}
        editLabel={t('common:actions.edit')}
        editKeys={showKeyHints && !locked ? 'E' : undefined}
      />

      <div className="mt-3">
        {(extras.signIn || data.username) && (
          <DetailRow
            label={extras.signIn ? t('auth:loginForm.signInLabel') : t('vaultItem.fieldUser')}
            icon={extras.signIn ? <SignIn /> : <User />}
            actions={data.username ? <DetailCopyAction value={data.username} id="username" copied={copied} onCopy={copy} label={copyTip('username')} keys={showKeyHints ? 'U' : undefined} /> : undefined}
          >
            <span className="inline-flex flex-wrap items-center gap-x-1.5">
              {extras.signIn && <ProviderName provider={extras.signIn} />}
              {data.username && <span className="break-all" dir="auto">{data.username}</span>}
            </span>
          </DetailRow>
        )}

        {(extras.extraUsernames ?? []).map((extraUser, i) => (
          <DetailRow
            key={`${i}-${extraUser}`}
            label={t('vaultItem.fieldUser')}
            icon={<User />}
            actions={<DetailCopyAction value={extraUser} id={`username-${i}`} copied={copied} onCopy={copy} label={copyTip(`username-${i}`)} />}
          >
            <span className="break-all" dir="auto">{extraUser}</span>
          </DetailRow>
        ))}

        {data.password && (
          <DetailRow
            label={t('auth:loginForm.passwordLabel')}
            icon={<Lock />}
            actions={
              <>
                <RevealAction shown={passwordVisible} keys={peekKeys} onToggle={() => setShowPassword(!showPassword)} />
                <DetailCopyAction value={data.password} id="password" copied={copied} onCopy={copy} secret label={copyTip('password')} keys={showKeyHints ? 'P' : undefined} />
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider break-all" /* rtl-ok: a secret is a code, never reordered */>
              {passwordVisible ? <PasswordText value={data.password} /> : MASKED_SECRET}
            </span>
            <LoginStrength password={data.password} username={data.username} url={data.url} />
          </DetailRow>
        )}

        {data.totp.trim() && (
          <TotpField raw={data.totp} copy={copy} copied={copied} showKeyHints={showKeyHints} />
        )}

        {/* A site passkey: the site, the account and the day it was added.
            No key, no secret, no copy button: the extension signs with it. */}
        {data.passkeys.map((p) => (
          <DetailRow key={p.credentialId} label={t('notes:vaultPasskey.forSite', { rpId: p.rpId })} icon={<Fingerprint />}>
            <span className="block break-all" data-passkey-row="">{p.userName || p.displayName}</span>
            <span className="block text-small text-pn-muted">{t('security:twoFactor.addedOn', { date: formatInstant(p.created, 'date') })}</span>
          </DetailRow>
        ))}

        {/* The address comes after the credentials: the hero already names
            the site, so this row is a detail rather than the headline. */}
        {data.url && (
          <DetailRow
            label={t('vaultItem.fieldUrl')}
            icon={<Globe />}
            actions={
              <>
                {fullUrl && <DetailAction label={t('shell:contacts.open')} keys={showKeyHints ? 'O' : undefined} onClick={() => openExternal(fullUrl, { browser: true })}><ArrowSquareOut /></DetailAction>}
                <DetailCopyAction value={data.url} id="url" copied={copied} onCopy={copy} label={copyTip('url')} keys={showKeyHints ? 'L' : undefined} />
              </>
            }
          >
            {fullUrl ? (
              <DetailLink href={fullUrl}>{shownUrl(data.url)}</DetailLink>
            ) : (
              <span dir="ltr" className="font-mono text-small break-all" /* rtl-ok: an address, never reordered */>{data.url}</span>
            )}
          </DetailRow>
        )}

        {extras.extraUrls.map((url, i) => (
          <ExtraUrlRow key={`${i}-${url}`} url={url} id={`url-${i}`} copy={copy} copied={copied} />
        ))}

        {expiry.row}

        {/* The persona this login was made with; none when it is in Trash or
            gone, its title only when it is behind the PIN. */}
        {linkedPersona && (
          <DetailRow label={t('vaultItem.badgePersona')} icon={<UserCircleDashed />}>
            <button type="button" aria-label={linkedPersona.title} onClick={() => personaLinks?.openNote(linkedPersona.id)} className="inline-flex items-center gap-2 text-accent hover:underline">
              {linkedPersona.gated
                ? <Lock aria-hidden="true" />
                : <PersonaAvatar style={linkedPersona.avatar.style} n={linkedPersona.avatar.n} icon={linkedPersona.avatar.icon} name={linkedPersona.name} size={24} decorative />}
              <span>{linkedPersona.title}</span>
            </button>
          </DetailRow>
        )}
      </div>

      {/* Bottom action pair: 2-col row when both fit on one line, auto-stacks on narrow/long labels. */}
      {(data.url || data.username || (extras.extraUsernames?.length ?? 0) > 0 || data.password) && (
        <ButtonRow className="mt-3">
          <Button
            variant="secondary"
            icon={copied === 'all' ? <Check className="text-success" aria-hidden="true" /> : <Copy aria-hidden="true" />}
            onClick={() => {
              const lines: string[] = [];
              if (data.url.trim()) lines.push(data.url.trim());
              if (data.username) lines.push(data.username);
              for (const extraUser of extras.extraUsernames ?? []) {
                if (extraUser) lines.push(extraUser);
              }
              if (data.password) lines.push(data.password);
              copy(lines.join('\n'), 'all', { secret: true });
            }}
            className="w-full"
          >
            {copied === 'all' ? t('vaultItem.copied') : t('vaultItem.copyAll')}
          </Button>
          {data.password && (
            <Button
              variant="secondary"
              icon={<TextAa aria-hidden="true" />}
              onClick={() => onLargeView(t('auth:loginForm.passwordLabel'), data.password)}
              className="w-full"
            >
              <span>{t('vaultItem.largeType')}</span>
              {showKeyHints && <Kbd>V</Kbd>}
            </Button>
          )}
        </ButtonRow>
      )}

      <NotesThenFields notes={data.notes} fields={extras.fields} copy={copy} copied={copied} peek={peek} peekKeys={peekKeys} onLargeView={onLargeView} />
      {files}
      <PasswordHealth password={data.password} username={data.username} url={data.url} revealed={passwordVisible} note={note} />
      {data.password && personaLinks && <ReusedLogins key={note.id} note={note} openNote={personaLinks.openNote} />}
      <LoginHistory note={note} enabled={historyEnabled} copy={copy} copied={copied} />
    </div>
  );
}

export function CardViewMode({ note, onEdit, locked, copy, copied, defaultVaultAlert, files, peek, peekKeys, showKeyHints, onLargeView }: {
  note: LocalNote;
  onEdit?: () => void;
  locked: boolean;
  /** The item's Files section, drawn last. */
  files: React.ReactNode;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string, view?: LargeSecretCharView) => void;
}) {
  const { t } = useTranslation('shell');
  const data = parseCardBody(note.body);
  const [showNumber, setShowNumber] = useState(false);
  const [showCvv, setShowCvv] = useState(false);
  const numberVisible = showNumber || peek;
  const cvvVisible = showCvv || peek;
  const digits = data.cardNumber.replace(/\D/g, '');
  const last4 = digits.slice(-4);
  const masked = digits.length > 4
    ? '•••• '.repeat(Math.floor((digits.length - 4) / 4)) + last4
    : digits;
  const formatted = formatCardNumber(digits);
  const copyTip = useCopyTip(copied);
  const expiryDay = vaultExpiryDay(note);
  const expiryStatus = expiryDay ? vaultExpiryStatus(expiryDay, toLocalIso(new Date())) : null;

  useVaultViewShortcuts(true, {
    copyUser: data.cardholderName ? () => copy(data.cardholderName, 'name') : undefined,
    copySecret: digits ? () => copy(digits, 'number', { secret: true }) : undefined,
    copyCode: data.cvv ? () => copy(data.cvv, 'cvv', { secret: true }) : undefined,
    toggleReveal: (digits || data.cvv) ? () => {
      const next = !(showNumber || showCvv);
      setShowNumber(next);
      setShowCvv(next);
    } : undefined,
    largeView: digits ? () => onLargeView(t('vaultItem.fieldNumber'), digits, 'step') : undefined,
    edit: !locked ? onEdit : undefined,
  });

  return (
    <div className={`flex-1 overflow-y-auto p-6 ${DETAIL_COLUMN}`}>
      <DetailHero
        tile={<DetailTile><CardNetworkLogo number={digits} fallback={<CreditCard size={24} />} /></DetailTile>}
        title={detectCardNetwork(digits) || note.title || t('vaultItem.untitledCard')}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <TypeBadge type="card" />
            <VaultExpiryBadge status={expiryStatus} />
          </span>
        }
        onEdit={onEdit}
        editLabel={t('common:actions.edit')}
        editKeys={showKeyHints && !locked ? 'E' : undefined}
      />

      <div className="mt-3">
        {data.cardholderName && (
          <DetailRow label={t('vaultItem.fieldName')} icon={<User />} actions={<DetailCopyAction value={data.cardholderName} id="name" copied={copied} onCopy={copy} label={copyTip('name')} keys={showKeyHints ? 'U' : undefined} />}>
            {data.cardholderName}
          </DetailRow>
        )}

        {digits && (
          <DetailRow
            label={t('vaultItem.fieldNumber')}
            icon={<CreditCard />}
            actions={
              <>
                <RevealAction shown={numberVisible} keys={peekKeys} onToggle={() => setShowNumber(!showNumber)} />
                <DetailCopyAction value={digits} id="number" copied={copied} onCopy={copy} secret label={copyTip('number')} keys={showKeyHints ? 'P' : undefined} />
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider break-all" /* rtl-ok: digits, never reordered */>
              {numberVisible ? formatted : masked}
            </span>
          </DetailRow>
        )}

        {(data.expMonth || data.expYear) && (
          <DetailRow label={t('vaultItem.fieldExpires')} icon={<Calendar />} actions={<DetailCopyAction value={`${data.expMonth}/${data.expYear}`} id="exp" copied={copied} onCopy={copy} label={copyTip('exp')} />}>
            <span className="inline-flex flex-wrap items-center gap-2">
              <span dir="ltr" /* rtl-ok: a month/year pair, never reordered */>{data.expMonth}/{data.expYear}</span>
              <VaultExpiryBadge status={expiryStatus} />
              {expiryDay && <ExpiryAlertNote note={note} defaultVaultAlert={defaultVaultAlert} />}
            </span>
          </DetailRow>
        )}

        {data.cvv && (
          <DetailRow
            label={t('vaultItem.fieldCvv')}
            icon={<Lock />}
            actions={
              <>
                <RevealAction shown={cvvVisible} keys={peekKeys} onToggle={() => setShowCvv(!showCvv)} />
                <DetailCopyAction value={data.cvv} id="cvv" copied={copied} onCopy={copy} secret label={copyTip('cvv')} keys={showKeyHints ? 'C' : undefined} />
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider" /* rtl-ok: digits, never reordered */>
              {cvvVisible ? data.cvv : MASKED_SECRET}
            </span>
          </DetailRow>
        )}

        {data.billingZip && (
          <DetailRow label={t('vaultItem.fieldZip')} icon={<MapPin />} actions={<DetailCopyAction value={data.billingZip} id="zip" copied={copied} onCopy={copy} label={copyTip('zip')} />}>
            <span className="break-all">{data.billingZip}</span>
          </DetailRow>
        )}

      </div>

      {digits && (
        <Button
          variant="secondary"
          icon={<TextAa aria-hidden="true" />}
          onClick={() => onLargeView(t('vaultItem.fieldNumber'), digits, 'step')}
          className="mt-3 w-full"
        >
          <span>{t('vaultItem.largeType')}</span>
          {showKeyHints && <Kbd>V</Kbd>}
        </Button>
      )}

      <NotesThenFields notes={data.notes} fields={cardExtrasOf(note.trackers).fields} copy={copy} copied={copied} peek={peek} peekKeys={peekKeys} onLargeView={onLargeView} />
      {files}
    </div>
  );
}

export function SshKeyViewMode({ note, onEdit, locked, copy, copied, defaultVaultAlert, files, peek, peekKeys, showKeyHints, onLargeView }: {
  note: LocalNote;
  onEdit?: () => void;
  locked: boolean;
  /** The item's Files section, drawn last. */
  files: React.ReactNode;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation('shell');
  const data = parseSshKeyBody(note.body);
  const [showPrivate, setShowPrivate] = useState(false);
  const [showPassphrase, setShowPassphrase] = useState(false);
  const passphraseVisible = showPassphrase || peek;
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [fingerprint, setFingerprint] = useState('');
  const copyTip = useCopyTip(copied);
  const expiry = expiryDetails(note, defaultVaultAlert, t);

  useVaultViewShortcuts(true, {
    copyUser: data.host ? () => copy(data.host, 'host') : undefined,
    copySecret: data.privateKey ? () => copy(data.privateKey, 'privateKey', { secret: true }) : undefined,
    copyCode: data.passphrase ? () => copy(data.passphrase, 'passphrase', { secret: true }) : undefined,
    copyUrl: data.publicKey ? () => copy(data.publicKey, 'publicKey') : undefined,
    toggleReveal: (data.passphrase || data.privateKey) ? () => {
      if (data.passphrase) setShowPassphrase((v) => !v);
      else setShowPrivate((v) => !v);
    } : undefined,
    largeView: data.passphrase ? () => onLargeView(t('common:sshKeyForm.passphrase'), data.passphrase) : undefined,
    edit: !locked ? onEdit : undefined,
  });

  useEffect(() => {
    let cancelled = false;
    void sshKeyFingerprint(data.publicKey).then((fp) => {
      if (!cancelled) setFingerprint(fp);
    });
    return () => { cancelled = true; };
  }, [data.publicKey]);

  const download = async (which: 'private' | 'public') => {
    setDownloadError(null);
    const { downloadSshKey } = await import('../sshKeyFile');
    const saved = await downloadSshKey(which, data);
    if (!saved.ok && saved.reason === 'failed') setDownloadError(saveFailureText(saved, t('common:sshKeyForm.downloadFailed')));
  };

  const pubShort = data.publicKey.length > 40
    ? data.publicKey.slice(0, 20) + '...' + data.publicKey.slice(-15)
    : data.publicKey;

  return (
    <div className={`flex-1 overflow-y-auto p-6 ${DETAIL_COLUMN}`}>
      <DetailHero
        tile={<DetailTile><Terminal size={24} /></DetailTile>}
        title={sshKeyType(data.publicKey) || note.title || t('vaultItem.untitledKey')}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <TypeBadge type="ssh-key" />
            <VaultExpiryBadge status={expiry.status} />
          </span>
        }
        onEdit={onEdit}
        editLabel={t('common:actions.edit')}
        editKeys={showKeyHints && !locked ? 'E' : undefined}
      />

      <div className="mt-3">
        {data.label && (
          <DetailRow label={t('vaultItem.fieldLabel')} icon={<Tag />}>
            <span className="break-all">{data.label}</span>
          </DetailRow>
        )}

        {data.host && (
          <DetailRow
            label={t('common:sshKeyForm.host')}
            icon={<Terminal />}
            actions={
              <DetailCopyAction
                value={data.host}
                id="host"
                copied={copied}
                onCopy={copy}
                label={copied === 'host' ? t('vaultItem.copied') : t('common:sshKeyForm.copyHost')}
                keys={showKeyHints ? 'U' : undefined}
              />
            }
          >
            <span dir="ltr" className="font-mono break-all" /* rtl-ok: user@host target, never reordered */>{data.host}</span>
          </DetailRow>
        )}

        {data.publicKey && (
          <DetailRow label={t('vaultItem.fieldPublic')} icon={<Key />} actions={
            <>
              <DetailCopyAction value={data.publicKey} id="publicKey" copied={copied} onCopy={copy} label={copied === 'publicKey' ? t('vaultItem.copied') : t('common:sshKeyForm.copyPublicKey')} keys={showKeyHints ? 'L' : undefined} />
              <DetailAction label={t('common:sshKeyForm.downloadPublicKey')} onClick={() => void download('public')}>
                <Download />
              </DetailAction>
            </>
          }>
            <span dir="ltr" className="font-mono text-small text-pn-muted break-all" /* rtl-ok: a key, never reordered */>{pubShort}</span>
          </DetailRow>
        )}

        {fingerprint && (
          <DetailRow
            label={t('common:sshKeyForm.fingerprint')}
            icon={<Fingerprint />}
            actions={
              <DetailCopyAction
                value={fingerprint}
                id="fingerprint"
                copied={copied}
                onCopy={copy}
                label={copied === 'fingerprint' ? t('vaultItem.copied') : t('common:sshKeyForm.copyFingerprint')}
              />
            }
          >
            <span dir="ltr" className="font-mono text-small text-pn-muted break-all" /* rtl-ok: a fingerprint digest */>{fingerprint}</span>
          </DetailRow>
        )}

        {data.privateKey && (
          <DetailRow
            label={t('vaultItem.fieldPrivate')}
            icon={<Lock />}
            actions={
              <>
                <RevealAction shown={showPrivate} onToggle={() => setShowPrivate(!showPrivate)} />
                <DetailCopyAction value={data.privateKey} id="privateKey" copied={copied} onCopy={copy} secret label={copied === 'privateKey' ? t('vaultItem.copied') : t('common:sshKeyForm.copyPrivateKey')} keys={showKeyHints ? 'P' : undefined} />
                <DetailAction label={t('common:sshKeyForm.downloadPrivateKey')} onClick={() => void download('private')}>
                  <Download />
                </DetailAction>
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider break-all" /* rtl-ok: a key, never reordered */>
              {showPrivate ? data.privateKey.slice(0, 30) + '...' : MASKED_SECRET}
            </span>
          </DetailRow>
        )}
        {data.privateKey && (
          <p className="text-meta text-pn-muted mt-2">{t('common:sshKeyForm.downloadHint')}</p>
        )}
        {downloadError && (
          <p className="text-meta text-danger mt-1">{downloadError}</p>
        )}

        {data.passphrase && (
          <DetailRow
            label={t('common:sshKeyForm.passphrase')}
            icon={<Shield />}
            actions={
              <>
                <RevealAction shown={passphraseVisible} keys={peekKeys} onToggle={() => setShowPassphrase(!showPassphrase)} />
                <DetailCopyAction value={data.passphrase} id="passphrase" copied={copied} onCopy={copy} secret label={copyTip('passphrase')} keys={showKeyHints ? 'C' : undefined} />
              </>
            }
          >
            <span dir="ltr" className="font-mono tracking-wider break-all" /* rtl-ok: a secret is a code, never reordered */>
              {passphraseVisible ? <PasswordText value={data.passphrase} /> : MASKED_SECRET}
            </span>
          </DetailRow>
        )}

        {expiry.row}

      </div>

      {data.passphrase && (
        <Button
          variant="secondary"
          icon={<TextAa aria-hidden="true" />}
          onClick={() => onLargeView(t('common:sshKeyForm.passphrase'), data.passphrase)}
          className="mt-3 w-full"
        >
          <span>{t('vaultItem.largeType')}</span>
          {showKeyHints && <Kbd>V</Kbd>}
        </Button>
      )}

      <NotesThenFields notes={data.notes} fields={sshExtrasOf(note.trackers).fields} copy={copy} copied={copied} peek={peek} peekKeys={peekKeys} onLargeView={onLargeView} />
      {files}
    </div>
  );
}

/* Shortcuts live here; the body lazy-loads with IdentityForm. */
export function IdentityViewMode({
  note,
  onEdit,
  locked,
  copy,
  copied,
  defaultVaultAlert,
  files,
  peek,
  peekKeys,
  showKeyHints,
  onLargeView,
}: {
  note: LocalNote;
  onEdit?: () => void;
  locked: boolean;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  files: React.ReactNode;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation('shell');
  const data = parseIdentityBody(note.body);
  const fullName = identityFullName(data);
  const addressText = identityAddressText(data);
  const [revealToggled, setRevealToggled] = useState(false);

  useVaultViewShortcuts(true, {
    copyUser: (fullName || data.email || data.username) ? () => copy(fullName || data.email || data.username, 'name') : undefined,
    copySecret: data.ssn ? () => copy(data.ssn, 'ssn', { secret: true }) : data.passportNumber ? () => copy(data.passportNumber, 'passport', { secret: true }) : undefined,
    copyUrl: addressText ? () => copy(addressText, 'address') : undefined,
    toggleReveal: (data.ssn || data.passportNumber) ? () => setRevealToggled((v) => !v) : undefined,
    largeView: data.ssn
      ? () => onLargeView(t('common:identityForm.ssn'), data.ssn)
      : data.passportNumber
        ? () => onLargeView(t('common:identityForm.passportNumber'), data.passportNumber)
        : undefined,
    edit: !locked ? onEdit : undefined,
  });

  return (
    <Suspense fallback={null}>
      <IdentityViewBody
        note={note}
        onEdit={onEdit}
        locked={locked}
        copy={copy}
        copied={copied}
        badge={<TypeBadge type="identity" />}
        expiryAlertNote={<ExpiryAlertNote note={note} defaultVaultAlert={defaultVaultAlert} />}
        files={files}
        peek={peek || revealToggled}
        peekKeys={peekKeys}
        showKeyHints={showKeyHints}
        onLargeView={onLargeView}
      />
    </Suspense>
  );
}

/* Shortcuts live here; the body and QR lazy-load with WifiForm. */
export function WifiViewMode({
  note,
  onEdit,
  locked,
  copy,
  copied,
  defaultVaultAlert,
  files,
  peek,
  peekKeys,
  showKeyHints,
  onLargeView,
}: {
  note: LocalNote;
  onEdit?: () => void;
  locked: boolean;
  files: React.ReactNode;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation('shell');
  const data = parseWifiBody(note.body);
  const [revealed, setRevealed] = useState(false);

  useVaultViewShortcuts(true, {
    copyUser: data.ssid ? () => copy(data.ssid, 'ssid') : undefined,
    copySecret: data.password ? () => copy(data.password, 'password', { secret: true }) : undefined,
    toggleReveal: data.password ? () => setRevealed((v) => !v) : undefined,
    largeView: data.password ? () => onLargeView(t('auth:loginForm.passwordLabel'), data.password) : undefined,
    edit: !locked ? onEdit : undefined,
  });

  return (
    <Suspense fallback={null}>
      <WifiViewBody
        note={note}
        onEdit={onEdit}
        locked={locked}
        copy={copy}
        copied={copied}
        badge={<TypeBadge type="wifi" />}
        expiryAlertNote={<ExpiryAlertNote note={note} defaultVaultAlert={defaultVaultAlert} />}
        files={files}
        peek={peek}
        peekKeys={peekKeys}
        showKeyHints={showKeyHints}
        revealed={revealed}
        onToggleReveal={() => setRevealed((v) => !v)}
        onLargeView={onLargeView}
      />
    </Suspense>
  );
}

/* Shortcuts live here; the body lazy-loads with PersonaForm.
 */
export function PersonaViewMode({
  note,
  onEdit,
  locked,
  copy,
  copied,
  defaultVaultAlert,
  files,
  peek,
  peekKeys,
  showKeyHints,
  onLargeView,
}: {
  note: LocalNote;
  onEdit?: () => void;
  locked: boolean;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  files: React.ReactNode;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation('shell');
  const data = parsePersonaBody(note.body);
  const user = data.email || data.username;
  const addressText = personaAddressText(data, activeLocale());
  const [revealed, setRevealed] = useState(false);

  useVaultViewShortcuts(true, {
    copyUser: user ? () => copy(user, data.email ? 'email' : 'username') : undefined,
    copySecret: data.pin ? () => copy(data.pin, 'pin', { secret: true }) : undefined,
    toggleReveal: data.pin ? () => setRevealed((v) => !v) : undefined,
    copyUrl: addressText ? () => copy(addressText, 'address') : undefined,
    largeView: data.pin ? () => onLargeView(t('security:modal.tabPin'), data.pin) : undefined,
    edit: !locked ? onEdit : undefined,
  });

  return (
    <Suspense fallback={null}>
      <PersonaViewBody
        note={note}
        onEdit={onEdit}
        locked={locked}
        copy={copy}
        copied={copied}
        badge={<TypeBadge type="persona" />}
        expiryAlertNote={<ExpiryAlertNote note={note} defaultVaultAlert={defaultVaultAlert} />}
        files={files}
        peek={peek}
        peekKeys={peekKeys}
        showKeyHints={showKeyHints}
        revealed={revealed}
        onToggleReveal={() => setRevealed((v) => !v)}
        onLargeView={onLargeView}
      />
    </Suspense>
  );
}

/* Shortcuts live here; the body lazy-loads with CustomForm. */
export function CustomViewMode({
  note,
  onEdit,
  locked,
  copy,
  copied,
  defaultVaultAlert,
  files,
  peek,
  peekKeys,
  showKeyHints,
  onLargeView,
}: {
  note: LocalNote;
  onEdit?: () => void;
  locked: boolean;
  copy: CopyFn;
  copied: string | null;
  defaultVaultAlert: VaultDayAlert | null;
  files: React.ReactNode;
  peek: boolean;
  peekKeys?: string;
  showKeyHints: boolean;
  onLargeView: (title: string, value: string) => void;
}) {
  const { t } = useTranslation('auth');
  const data = parseCustomBody(note.body);
  const fields = customExtrasOf(note.trackers).fields;
  const licenseKey = singleLicenseKeyField(data.preset, fields);
  const websiteHref = vendorWebHref(data.website);

  useVaultViewShortcuts(true, {
    copySecret: licenseKey ? () => copy(licenseKey.value, 'licenseKey', { secret: true }) : undefined,
    copyUrl: data.website ? () => copy(data.website, 'website') : undefined,
    openUrl: websiteHref ? () => openExternal(websiteHref, { browser: true }) : undefined,
    largeView: licenseKey
      ? () => onLargeView(licenseKey.label || t('loginForm.licenseKeyField'), licenseKey.value)
      : undefined,
    edit: !locked ? onEdit : undefined,
  });

  return (
    <Suspense fallback={null}>
      <CustomViewBody
        note={note}
        onEdit={onEdit}
        locked={locked}
        copy={copy}
        copied={copied}
        badge={<TypeBadge type="custom" preset={data.preset} />}
        expiryAlertNote={<ExpiryAlertNote note={note} defaultVaultAlert={defaultVaultAlert} />}
        files={files}
        peek={peek}
        peekKeys={peekKeys}
        showKeyHints={showKeyHints}
        onLargeView={onLargeView}
      />
    </Suspense>
  );
}
