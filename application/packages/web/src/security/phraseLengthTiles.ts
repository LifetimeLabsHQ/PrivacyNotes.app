import { useTranslation } from 'react-i18next';
import { intlLocale } from '../languages';
import type { CompareTile } from '../ui';

export type PhraseWordCount = 12 | 24;

/**
 * The 12 and 24 word tiles, one source for every screen that offers the
 * choice, so their words stay the same everywhere. With `current`
 * (Settings), the active length gets the "Current" badge.
 */
export function usePhraseLengthTiles(opts: { current?: PhraseWordCount | null } = {}): CompareTile<'12' | '24'>[] {
  const { t } = useTranslation('security');
  const title = (count: PhraseWordCount) => t('editor:wordCount.words', { count, formatted: count.toLocaleString(intlLocale()) });
  const securityLabel = t('notes:settings.securityLabel');
  return [
    {
      value: '12',
      title: title(12),
      badge: { label: opts.current === 12 ? t('custody.current') : t('pinTab.badgeDefault'), tone: 'info' },
      rows: [
        { label: t('phraseChange.rowWrite'), mark: 'yes', text: t('phraseChange.write12') },
        { label: securityLabel, mark: 'yes', text: t('phraseChange.guess12') },
      ],
    },
    {
      value: '24',
      title: title(24),
      badge: opts.current === 24
        ? { label: t('custody.current'), tone: 'info' }
        : { label: t('phraseChange.badgeMargin'), tone: 'success' },
      rows: [
        { label: t('phraseChange.rowWrite'), mark: 'meh', text: t('phraseChange.write24') },
        { label: securityLabel, mark: 'yes', text: t('phraseChange.guess24') },
      ],
    },
  ];
}
