import { useTranslation } from 'react-i18next';
import { NumberInputPill, type NumberPillProps } from './NumberInputPill';
import { useLastLogged } from '../trackerLastLogged';

/** The scores the quick picks offer. */
const QUICK_SCORES = [60, 70, 80, 90] as const;

/** Sleep Score pill - a watch's 0 to 100 score, as a stepper. */
export function SleepScorePill(props: NumberPillProps) {
  const { t } = useTranslation('trackers');
  const last = useLastLogged((d) => d.sleepScore);
  return (
    <NumberInputPill
      {...props}
      id="sleepScore"
      label={t('labels.sleepScore')}
      unit=""
      filledText={props.value != null ? String(props.value) : undefined}
      min={0} max={100} step={1} quick={QUICK_SCORES} start={last} placeholder="75"
    />
  );
}
