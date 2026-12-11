import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowsClockwise, ArrowsLeftRight, Key, Ruler } from '../icons';
import { useAuth } from '../auth';
import { isDemoMode } from '../demo';
import { useUnsyncedLocalVault } from '../localOnly';
import { LocalOnlyNotice } from '../LocalOnlyNotice';
import { PHRASE_CHANGE_PREVIEW } from '../phraseLaunch';
import { SectionEyebrow, SETTINGS_HELP } from '../settingsUI';
import { Button, CompareTiles, Divider, IconTile } from '../ui';
import { PhraseChangeWizard } from './PhraseChangeWizard';
import { usePhraseLengthTiles, type PhraseWordCount } from './phraseLengthTiles';

/**
 * Phrase length and change, under the phrase: the cards only stage a length
 * (native radios fire on arrow keys); a button switches to it. Shown only
 * where the server lets this account change its phrase, and in the demo.
 */
export function PhraseLength({
  words,
  onOpenTwoFactor,
  onOpenSync,
  onStartWizard,
}: {
  words: number;
  onOpenTwoFactor?: () => void;
  onOpenSync?: () => void;
  /** When PhraseTab hosts the wizard above PhrasePinGate, start it there so
   *  a PIN timeout never unmounts an open wizard mid-flow. */
  onStartWizard?: (req: { words: PhraseWordCount; reason: 'length' | 'leak' }) => void;
}) {
  const { t } = useTranslation('security');
  const { auth, supabase, loadPhraseChange } = useAuth();
  const demo = isDemoMode();
  const unsyncedLocal = useUnsyncedLocalVault();
  const localOnly = (auth?.status === 'authenticated' && auth.localOnly) || unsyncedLocal;
  // The demo asks no server: it shows the tiles once launched, and before
  // that only in a dev build (phraseLaunch.ts).
  const [allowed, setAllowed] = useState(demo && PHRASE_CHANGE_PREVIEW);
  // Generation makes 12 or 24 words; an imported phrase of another valid
  // length (15 to 21) stages the nearer one, 24 on the tie at 18, so its
  // switch button shows at once.
  const current: PhraseWordCount | null = words === 12 || words === 24 ? words : null;
  const [staged, setStaged] = useState<PhraseWordCount>(current ?? (words >= 18 ? 24 : 12));
  const [wizard, setWizard] = useState<{ words: PhraseWordCount; reason: 'length' | 'leak' } | null>(null);
  const startWizard = onStartWizard ?? setWizard;
  const tiles = usePhraseLengthTiles({ current });

  useEffect(() => {
    if (demo || localOnly) return;
    let live = true;
    // Any failure reads as "not allowed": the tiles stay hidden.
    void Promise.resolve()
      .then(() => loadPhraseChange())
      .then((m) => m.phraseChangeAllowed(supabase))
      .then((ok) => { if (live) setAllowed(ok); })
      .catch(() => {});
    return () => { live = false; };
  }, [demo, localOnly, loadPhraseChange, supabase]);

  if (localOnly) {
    return PHRASE_CHANGE_PREVIEW ? <LocalOnlyNotice feature="phraseChange" onOpenSync={onOpenSync} /> : null;
  }

  if (!allowed) return null;

  const sameLength = current ?? staged;

  return (
    <div className="space-y-4">
      <section>
        <SectionEyebrow icon={Ruler}>{t('phraseChange.lengthGroup')}</SectionEyebrow>
        <p className={`${SETTINGS_HELP} mt-1 mb-2.5`}>{t('phraseChange.lengthHint')}</p>
        <CompareTiles
          label={t('phraseChange.lengthGroup')}
          value={String(staged) as '12' | '24'}
          tiles={tiles}
          onChange={(v) => setStaged(v === '24' ? 24 : 12)}
          footer={staged !== current ? {
            note: t('phraseChange.switchCost'),
            button: (
              <Button variant="primary" icon={<ArrowsLeftRight />} onClick={() => startWizard({ words: staged, reason: 'length' })}>
                {t('phraseChange.switchTo', { count: staged })}
              </Button>
            ),
          } : undefined}
        />
      </section>
      <Divider />
      <section>
        <SectionEyebrow icon={ArrowsClockwise} className="mb-2.5">{t('phraseChange.changeRow')}</SectionEyebrow>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-lg border border-divider bg-surface-1 px-3.5 py-3">
          <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
            <IconTile size="sm"><Key /></IconTile>
            <div className="min-w-0">
              <p className="text-body font-medium text-pn">{t('phraseChange.changeTitle', { count: sameLength })}</p>
              <p className={`${SETTINGS_HELP} text-balance`}>{t('phraseChange.changeHelp')}</p>
            </div>
          </div>
          <Button icon={<ArrowsClockwise />} onClick={() => startWizard({ words: sameLength, reason: 'leak' })}>
            {t('phraseChange.changeRow')}
          </Button>
        </div>
      </section>
      {!onStartWizard && wizard && (
        <PhraseChangeWizard
          words={wizard.words}
          reason={wizard.reason}
          onClose={() => setWizard(null)}
          onOpenTwoFactor={onOpenTwoFactor}
        />
      )}
    </div>
  );
}
