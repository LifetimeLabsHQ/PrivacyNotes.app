import { createContext } from 'react';
import type { LocalNote } from './db';
import { loginProviderOf, SIGN_IN_GROUPS, type SignInProvider } from './loginExtras';

const DEFAULT_CHIPS: readonly SignInProvider[] = ['google', 'apple', 'microsoft', 'github'];

export const SignInUseContext = createContext<readonly SignInProvider[]>([]);

/** The open space in the app or the unlocked copy in the popup. Ties keep list order. */
export function rankSignIns<T>(items: readonly T[], provider: (item: T) => SignInProvider | null | undefined): SignInProvider[] {
  const counts = new Map<SignInProvider, number>();
  for (const item of items) {
    const p = provider(item);
    if (p) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([p]) => p);
}

export function rankVaultSignIns(notes: readonly Pick<LocalNote, 'id' | 'type' | 'trackers'>[], gatedIdsKey: string) {
  const gated = new Set(gatedIdsKey.split(' '));
  return rankSignIns(notes, (n) => n.type === 'login' && !gated.has(n.id) ? loginProviderOf(n.trackers?.login) : null);
}

/** Keep the track compact, including a selection from More. */
export function signInChips(inUse: readonly SignInProvider[], current: SignInProvider | null): SignInProvider[] {
  const chips = [...new Set([...inUse, ...DEFAULT_CHIPS])].slice(0, DEFAULT_CHIPS.length);
  if (current && !chips.includes(current)) chips[chips.length - 1] = current;
  return chips;
}

/** A provider appears once, even when a search spans every group. */
export function signInGroups(inUse: readonly SignInProvider[]) {
  const used = new Set(inUse);
  return [
    ['used', inUse] as const,
    ...SIGN_IN_GROUPS.map(([group, ids]) => [group, ids.filter((p) => !used.has(p))] as const),
  ];
}
