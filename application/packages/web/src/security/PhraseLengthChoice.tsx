import { useTranslation } from 'react-i18next';
import { Ruler } from '../icons';
import { SectionEyebrow, SETTINGS_HELP } from '../settingsUI';
import { CompareTiles } from '../ui';
import { usePhraseLengthTiles } from './phraseLengthTiles';

/**
 * The length choice of a new account (onboarding, OAuth self-custody sign-up):
 * the Phrase tab's tiles without the "Your phrase" row. A tile acts at once,
 * since nothing is saved yet. Loaded lazily, so it stays off the boot path.
 */
export function PhraseLengthChoice({ words, onChange }: { words: number; onChange: (words: 12 | 24) => void }) {
  const { t } = useTranslation('security');
  const tiles = usePhraseLengthTiles();
  return (
    <div>
      <SectionEyebrow icon={Ruler} className="mb-2">{t('phraseChange.lengthGroup')}</SectionEyebrow>
      <CompareTiles
        label={t('phraseChange.lengthGroup')}
        value={words === 24 ? '24' : '12'}
        tiles={tiles}
        onChange={(v) => onChange(v === '24' ? 24 : 12)}
      />
      <p className={`${SETTINGS_HELP} leading-relaxed mt-2`}>{t('phraseChange.lengthLater')}</p>
    </div>
  );
}
