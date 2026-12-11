// Display parts of the Vault view modes. None of them takes a secret or the decrypted item.
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { exemptOpts } from '../i18nExempt';
import { ArrowSquareOut, Key, CreditCard, Globe, Terminal, IdentificationCard, WifiHigh, UserCircleDashed } from '../icons';
import { openExternal } from '../openExternal';
import { DetailAction, DetailCopyAction, DetailLink, DetailRow, DetailTile } from '../detailPane';
import type { CopyFn } from '../clipboard';
import { webHref } from '../loginExtras';
import { Favicon } from './Favicon';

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

export function TypeBadge({ type }: { type: 'login' | 'card' | 'ssh-key' | 'identity' | 'wifi' | 'persona' }) {
  const { t } = useTranslation('shell');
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
  return (id: string) => (copied === id ? t('vaultItem.copied') : t('vaultItem.copyField', { label: id }));
}

/** An additional website: a link when it is a web address, plain text
 *  otherwise (an app scheme such as `androidapp://`). */
/** A saved address as a login's view shows it: no `http(s)://`, no `www.`
 *  and no lone trailing `/`, the path kept, so two addresses on one site
 *  tell apart (#1278). */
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
  const tip = copied === id ? copyTip(id) : copyTip('url');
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
