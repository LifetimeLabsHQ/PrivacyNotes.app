/**
 * Banner for a recovery phrase held in memory only: closing the tab signs out,
 * because the browser could not wrap the phrase or this device is untrusted.
 */
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Banner } from '../ui';
import { onPhraseMemoryOnlyChange, phraseHeldInMemoryOnly } from '../phraseAtRest';
import { isTrustedDevice } from '../trustStorage';
import { isDemoMode } from '../demo';

export function PhraseNotSavedBanner() {
  const { t } = useTranslation('security');
  const shown = useSyncExternalStore(onPhraseMemoryOnlyChange, phraseHeldInMemoryOnly, () => false);
  if (shown) return <Banner tone="warning">{t('appLock.phraseInMemoryOnly')}</Banner>;
  // A tab keeps its trust answer for its life, so reading it at render holds.
  if (!isDemoMode() && !isTrustedDevice()) return <Banner tone="info">{t('appLock.untrustedSignIn')}</Banner>;
  return null;
}
