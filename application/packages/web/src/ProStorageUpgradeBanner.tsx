import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SupabaseClient } from '@notes/shared';
import { patchCachedProCreatedAt, readCachedAccountFlags } from './authStorage';
import { isDemoMode } from './demo';
import { Database } from './icons';
import { PRO_1GB_BANNER_ENDS_AT, isPro1GbUpgradeBannerActive } from './pricing';
import { Badge, Banner, FeedbackButton } from './ui';

type Props = {
  supabase: SupabaseClient;
  pubkey: string;
  onOpenStorage: () => void;
  onDismiss: () => void;
  /** Override for deterministic unit tests and visual previews. */
  proCreatedAtOverride?: string | null;
};

/**
 * Dismissable in-app banner for existing Pro accounts (granted before the 1 GB
 * base rollout) letting them know their storage doubled from 500 MB to 1 GB at
 * no extra cost. Reads `pro_pubkeys.created_at` once per device and caches it
 * alongside account flags; dismissal syncs across devices via
 * `userSettings.dismissedAnnouncements`, and the banner auto-hides on
 * `PRO_1GB_BANNER_ENDS_AT`.
 */
export function ProStorageUpgradeBanner({
  supabase,
  pubkey,
  onOpenStorage,
  onDismiss,
  proCreatedAtOverride,
}: Props) {
  const { t } = useTranslation('billing');
  const [proCreatedAt, setProCreatedAt] = useState<string | null | undefined>(() => {
    if (proCreatedAtOverride !== undefined) return proCreatedAtOverride;
    return readCachedAccountFlags(pubkey)?.proCreatedAt;
  });

  useEffect(() => {
    if (proCreatedAtOverride !== undefined) {
      setProCreatedAt(proCreatedAtOverride);
      return;
    }
    if (isDemoMode() || Date.now() >= PRO_1GB_BANNER_ENDS_AT) return;
    const cached = readCachedAccountFlags(pubkey)?.proCreatedAt;
    if (cached !== undefined) {
      setProCreatedAt(cached);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { data, error } = await supabase
          .from('pro_pubkeys')
          .select('created_at')
          .eq('pubkey', pubkey)
          .maybeSingle();
        if (cancelled || error) return;
        const created = typeof data?.created_at === 'string' ? data.created_at : null;
        patchCachedProCreatedAt(pubkey, created);
        setProCreatedAt(created);
      } catch {
        /* offline - retry next open */
      }
    })();
    return () => { cancelled = true; };
  }, [supabase, pubkey, proCreatedAtOverride]);

  if (!isPro1GbUpgradeBannerActive(proCreatedAt)) return null;

  return (
    <Banner
      tone="success"
      icon={Database}
      action={
        <FeedbackButton icon={<Database size={14} />} onClick={onOpenStorage}>
          {t('upgrade.pro1gbBarAction')}
        </FeedbackButton>
      }
      onDismiss={onDismiss}
      dismissLabel={t('common:updateToast.dismiss')}
    >
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge tone="success">{t('upgrade.pro1gbBadge')}</Badge>
        <span className="font-semibold">{t('upgrade.pro1gbBarHeadline')}</span>
        <span className="font-medium text-pn">{t('upgrade.pro1gbBarBody')}</span>
      </span>
    </Banner>
  );
}
