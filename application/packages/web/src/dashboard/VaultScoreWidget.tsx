import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { loginsToRate, matchesVaultFilter } from '../loginBody';
import { leakCountOf } from '../passwordLeaks';
import { isReusedLogin, loginStrength, rateVaultLogins, subscribeWeakLogins, weakLoginsVersion } from '../passwordStrength';
import type { VaultFilter } from '../views';
import { useStrengthNames } from '../PasswordStrengthLine';
import { Ring } from '../QuotaRing';
import { Spinner } from '../ui';
import { useDashboardEnv } from './env';

/** A login's share of the score: Strong and Very strong count whole, Fair
 *  half, a reused one at most half, Weak and leaked nothing. */
const POINTS = { veryStrong: 1, strong: 1, fair: 0.5, weak: 0 } as const;
const REUSED_MAX = 0.5;

/** The score's color: green from 80, amber from 50, red below. */
function arcClass(score: number): string {
  return score >= 80 ? 'stroke-success' : score >= 50 ? 'stroke-warning' : 'stroke-danger';
}

/**
 * Vault score (Pro): one number out of 100 for the open space's logins and
 * the split behind it, from the same stores as the Vault's filters. Expired
 * counts every vault item past its day and leaves the score alone. Items
 * behind the PIN are left out; a problem row opens the Vault on its filter.
 */
export function VaultScoreWidget() {
  const { t } = useTranslation('shell');
  const env = useDashboardEnv();
  const names = useStrengthNames();
  const version = useSyncExternalStore(subscribeWeakLogins, weakLoginsVersion);
  const { logins, expired } = useMemo(() => {
    const shut = new Set(env.listed.filter(env.isNoteLocked).map((n) => n.id));
    return {
      logins: loginsToRate(env.listed, (id) => shut.has(id)),
      expired: env.listed.filter((n) => matchesVaultFilter('expired', n, shut.has(n.id))).length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- gatedKey tracks lock changes
  }, [env.listed, env.gatedKey]);
  useEffect(() => rateVaultLogins(logins), [logins]);

  const split = useMemo(() => {
    void version; // ratings land after the first render
    const out = { strong: 0, fair: 0, weak: 0, reused: 0, leaked: 0, rated: 0, points: 0 };
    for (const l of logins) {
      const tier = loginStrength(l);
      if (!tier) continue;
      const leaked = (leakCountOf(l) ?? 0) > 0;
      const reused = isReusedLogin(l);
      out.rated += 1;
      if (leaked) out.leaked += 1;
      if (reused) out.reused += 1;
      if (tier === 'fair') out.fair += 1;
      else if (tier === 'weak') out.weak += 1;
      else out.strong += 1;
      out.points += leaked ? 0 : reused ? Math.min(POINTS[tier], REUSED_MAX) : POINTS[tier];
    }
    return out;
  }, [logins, version]);

  const expiredRow = <Row label={t('vaultItem.expired')} count={expired} tone="text-danger" filter="expired" />;
  if (!logins.length) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
        <p className="text-meta text-pn-muted">{t('dashboard.vaultScore.empty')}</p>
        {expired > 0 && <div className="w-full max-w-48 text-small">{expiredRow}</div>}
      </div>
    );
  }
  if (split.rated < logins.length) {
    return <div className="flex h-full items-center justify-center"><Spinner size={18} /></div>;
  }
  const score = Math.round((100 * split.points) / split.rated);
  return (
    <div className="flex h-full w-full items-center gap-4">
      <button
        type="button"
        onClick={() => env.goTo('vault')}
        aria-label={t('dashboard.vaultScore.aria', { score })}
        className="relative inline-flex shrink-0 items-center justify-center rounded-full hover:bg-pn/5 transition"
      >
        <Ring pct={score} stroke={10} size={84} arcClass={arcClass(score)} />
        <span className="absolute text-heading font-semibold tabular-nums text-pn">{score}</span>
      </button>
      <div className="flex min-w-0 max-w-48 flex-1 flex-col gap-0.5 text-small">
        <Row label={names.strong} count={split.strong} tone="text-success" />
        <Row label={names.fair} count={split.fair} tone="text-warning" />
        <Row label={names.weak} count={split.weak} tone="text-danger" filter="weak" />
        {split.reused > 0 && <Row label={t('dashboard.vaultScore.reused')} count={split.reused} tone="text-warning" filter="reused" />}
        {split.leaked > 0 && <Row label={t('dashboard.vaultScore.leaked')} count={split.leaked} tone="text-danger" filter="leaked" />}
        {expired > 0 && expiredRow}
      </div>
    </div>
  );
}

/** One line of the split. A row with a filter and a count opens the Vault on it. */
function Row({ label, count, tone, filter }: { label: string; count: number; tone: string; filter?: VaultFilter }) {
  const env = useDashboardEnv();
  const body = (
    <>
      <span className="truncate text-pn-muted">{label}</span>
      <span className={`font-semibold tabular-nums ${tone}`}>{count}</span>
    </>
  );
  const line = 'flex items-center justify-between gap-3 rounded px-1 -mx-1 py-px';
  if (!filter || !count) return <span className={line}>{body}</span>;
  return (
    <button type="button" onClick={() => env.openVault(filter)} className={`${line} text-start hover:bg-pn/5 transition cursor-pointer`}>
      {body}
    </button>
  );
}
