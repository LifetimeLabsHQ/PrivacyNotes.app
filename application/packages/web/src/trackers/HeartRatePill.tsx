import { useTranslation } from 'react-i18next';
import { NumberInputPill, type NumberPillProps } from './NumberInputPill';
import { useLastLogged } from '../trackerLastLogged';

/** The resting rates the quick picks offer. */
const QUICK_BPM = [60, 70, 80, 90] as const;

/** Heart Rate pill - a stepper in bpm, 30 to 250 (resting to exercise). */
export function HeartRatePill(props: NumberPillProps) {
  const { t } = useTranslation('trackers');
  const last = useLastLogged((d) => d.heartRate);
  return (
    <NumberInputPill
      {...props}
      id="heartRate"
      label={t('labels.heartRate')}
      prompt={t('heartRate.prompt')}
      unit={t('units.bpm')}
      min={30} max={250} step={1} quick={QUICK_BPM} start={last} placeholder="72"
    />
  );
}
