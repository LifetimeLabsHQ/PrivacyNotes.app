import { useEffect, useRef } from 'react';
import { readVimrc } from './vimPrefs';

/**
 * Boot-safe vim wipe registry (spec 6.5): `loadVimChunk` registers the chunk's
 * wipe on first load and passes stored vimrc so the chunk never imports
 * `vimPrefs.ts`.
 */
let wipe: ((vimrc: string) => void) | null = null;
/** The account the notes view showed last, kept across its mounts. */
let lastAccount: string | null = null;
/** Holds Vim blank through teardown events after an explicit `wipeVim('')` so
 *  a stale trusted tab never reloads another tab's disk vimrc on sign-out. */
let blankHeld = false;

export function registerVimWipe(fn: (vimrc: string) => void): void {
  wipe = fn;
}

export function isVimBlankHeld(): boolean {
  return blankHeld;
}

export function releaseVimBlank(): void {
  blankHeld = false;
}

/** Clears vim's memory now, if the chunk has loaded. Never throws: it runs
 *  first in a sign-out and in the duress wipe. */
export function wipeVim(vimrc?: string): void {
  if (vimrc === '') blankHeld = true;
  else if (typeof vimrc === 'string') blankHeld = false;
  try {
    wipe?.(typeof vimrc === 'string' ? vimrc : blankHeld ? '' : readVimrc());
  } catch (err) {
    console.error(err);
  }
}

/** The lock (the curtain, the moment before a lock reload) and a PIN
 *  change: `clearPinUnlock` sends `pn-security-clear` for each. */
export function installVimWipeTriggers(): () => void {
  const onClear = () => wipeVim();
  window.addEventListener('pn-security-clear', onClear);
  return () => window.removeEventListener('pn-security-clear', onClear);
}

/**
 * Wipes vim state when the notes view unmounts, the account changes, a section
 * joins `protectedViews`, or an already-listed unprotected note becomes
 * protected (`pinProtected === 1` or inside a protected section).
 */
export function useVimProtectWipe<N extends { id: string; pinProtected?: number }, V>(
  account: string,
  notes: readonly N[],
  protectedViews: readonly V[],
  inSection: (n: N, views: readonly V[]) => boolean,
): void {
  const known = useRef<[Map<string, boolean>, readonly V[]] | null>(null);
  useEffect(() => {
    releaseVimBlank();
    if (lastAccount !== null && lastAccount !== account) wipeVim();
    lastAccount = account;
  }, [account]);
  // The notes view goes when the vault closes: every sign-out ends so,
  // after its flush and remote waits, while text could still be yanked.
  useEffect(() => wipeVim, []);
  useEffect(() => {
    const before = known.current;
    const now = new Map(notes.map((n) => [n.id, n.pinProtected === 1 || inSection(n, protectedViews)]));
    known.current = [now, protectedViews];
    if (before && (protectedViews.some((v) => !before[1].includes(v)) || notes.some((n) => now.get(n.id) && before[0].get(n.id) === false))) wipeVim();
  }, [notes, protectedViews, inSection]);
}
