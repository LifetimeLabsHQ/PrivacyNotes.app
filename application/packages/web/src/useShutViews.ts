import { useMemo } from 'react';
import { hasPin, isViewRelocked, shouldPromptForPin } from './pin';
import type { View } from './views';

export function isViewShut(view: View, timeoutMinutes: number): boolean {
  return isViewRelocked(view) || !hasPin() || shouldPromptForPin(timeoutMinutes);
}

/**
 * The protected sections that are shut now ("Lock now", no PIN, or past the
 * PIN window). Asked on every render: the window runs out with time, which no
 * dependency list sees; `usePinExpiryPoll` renders an idle view on a change.
 */
export function useShutViews(protectedViews: readonly View[], timeoutMinutes: number): ReadonlySet<View> {
  const shut = protectedViews
    .filter((v) => isViewShut(v, timeoutMinutes))
    .join(',');
  return useMemo(() => new Set(shut ? (shut.split(',') as View[]) : []), [shut]);
}
