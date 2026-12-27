// Display parts of the Vault view modes. None of them takes a secret or the decrypted item.
import { useCallback, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { exemptOpts } from '../i18nExempt';
import type { LinkedLogin } from '../personaLinks';
import { ArrowSquareOut, CaretRight, Key, CreditCard, Globe, Terminal, IdentificationCard, WifiHigh, UserCircleDashed } from '../icons';
import { customPresetBadgeKey } from '../customPresets';
import { customPresetGlyph } from '../customPresetIcons';
import type { VaultItemType } from '../vaultExpiry';
import { openExternal } from '../openExternal';
import { DetailAction, DetailCopyAction, DetailLink, DetailRow, DetailTile } from '../detailPane';
import type { CopyFn } from '../clipboard';
import { webHref } from '../loginExtras';
import { Favicon } from './Favicon';

export function LinkedLoginButton({ login, openNote }: { login: LinkedLogin; openNote: (id: string) => void }) {
  const { t } = useTranslation('shell');
  const detailId = useId();
  const { id, title, username, site } = login;
  const label = title || t('vaultItem.untitledLogin');
  const detail = [username, site !== title && site].filter(Boolean).join(' · ');
  return (
    <button type="button" aria-label={label} aria-describedby={detail ? detailId : undefined} onClick={() => openNote(id)} className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-start hover:bg-pn/5">
      <Key aria-hidden="true" className="shrink-0 text-accent" />
      <span className="min-w-0 flex-1">
        <span dir="auto" className="block text-body text-pn truncate">{label}</span>
        {detail && <span id={detailId} dir="auto" className="block text-small text-pn-muted truncate">{detail}</span>}
      </span>
      <CaretRight aria-hidden="true" className="shrink-0 text-pn-muted" />
    </button>
  );
}

/** The login's tile in its detail view: the site icon on the light tile, or,
 *  while there is none, a lock on the themed tile the card and SSH key views
 *  use, as the list row does. The Favicon stays mounted (hidden) so it can
 *  still load and report back. */
export function LoginTile({ domain }: { domain: string }) {
  const [missing, setMissing] = useState(false);
  const onMissing = useCallback((m: boolean) => setMissing(m), []);
  return (
    <DetailTile light={!missing}>
      <span className={missing ? 'hidden' : 'contents'}>
        <Favicon domain={domain} size={32} onMissing={onMissing} />
      </span>
      {missing && <Key size={24} />}
    </DetailTile>
  );
}

export function TypeBadge({ type, preset }: { type: VaultItemType; preset?: string }) {
  const { t } = useTranslation('shell');
  if (type === 'custom') {
    const PresetIcon = customPresetGlyph(preset);
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-meta font-medium bg-accent/10 text-accent-strong">
        <PresetIcon size={10} aria-hidden="true" />
        {t(customPresetBadgeKey(preset))}
      </span>
    );
  }
  const cfg = {
    login: { label: t('vaultItem.badgeLogin'), bg: 'bg-accent/10', text: 'text-accent-strong', icon: (
      <Key size={10} />
    )},
    card: { label: t('vaultItem.badgeCard'), bg: 'bg-warning/15', text: 'text-warning', icon: (
      <CreditCard size={10} />
    )},
    identity: { label: t('vaultItem.badgeIdentity'), bg: 'bg-success/15', text: 'text-success', icon: (
      <IdentificationCard size={10} />
    )},
    // theme-ok: each kind badge keeps its own fixed color
    persona: { label: t('vaultItem.badgePersona'), bg: 'bg-violet-100 dark:bg-violet-900/40', text: 'text-violet-700 dark:text-violet-300', icon: (
      <UserCircleDashed size={10} />
    )},
    'ssh-key': { label: t('vaultItem.badgeSshKey', exemptOpts('shell:vaultItem.badgeSshKey')), bg: 'bg-accent/10', text: 'text-accent-strong', icon: (
      <Terminal size={10} />
    )},
    wifi: { label: t('vaultItem.badgeWifi'), bg: 'bg-accent/10', text: 'text-accent-strong', icon: (
      <WifiHigh size={10} />
    )},
  }[type];

  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-meta font-medium ${cfg.bg} ${cfg.text}`}>
      {cfg.icon}
      {cfg.label}
    </span>
  );
}

/** The copy cell's hover label: "Copied" while this row is the copied one. */
export function useCopyTip(copied: string | null) {
  const { t } = useTranslation('shell');
  return (id: string, label = id) => (copied === id ? t('vaultItem.copied') : t('vaultItem.copyField', { label }));
}

/** Keep the path so logins on the same site remain distinguishable. */
export function shownUrl(url: string): string {
  return url.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/^([^/?#]+)\/$/, '$1');
}

export function ExtraUrlRow({ url, id, copy, copied }: {
  url: string;
  id: string;
  copy: CopyFn;
  copied: string | null;
}) {
  const { t } = useTranslation('shell');
  const copyTip = useCopyTip(copied);
  const href = webHref(url);
  const tip = copyTip(id, 'url');
  return (
    <DetailRow
      label={t('vaultItem.fieldUrl')}
      icon={<Globe />}
      actions={
        <>
          {href && <DetailAction label={t('shell:contacts.open')} onClick={() => openExternal(href, { browser: true })}><ArrowSquareOut /></DetailAction>}
          <DetailCopyAction value={url} id={id} copied={copied} onCopy={copy} label={tip} />
        </>
      }
    >
      {href ? (
        <DetailLink href={href}>{shownUrl(url)}</DetailLink>
      ) : (
        <span dir="ltr" className="font-mono text-small break-all" /* rtl-ok: an address, never reordered */>{url}</span>
      )}
    </DetailRow>
  );
}
