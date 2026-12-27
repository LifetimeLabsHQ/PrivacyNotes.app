import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkle, Snowflake } from '../icons';
import type { SeasonalEffect } from '../seasonalThemes';
import { settingsChipClass } from '../settingsUI';

/** Compact 18px badge icon for the seasonal quick-menu chip. */
export function SeasonalChipIcon({ effect }: { effect: SeasonalEffect }) {
  const uid = useId().replace(/:/g, '');
  if (effect === 'snow') {
    const red = `pn-sc-r-${uid}`;
    return (
      <svg viewBox="0 0 100 100" className="h-[18px] w-[18px] shrink-0" aria-hidden="true">
        <defs>
          <linearGradient id={red} x1="15%" y1="10%" x2="88%" y2="85%">
            <stop offset="0%" stopColor="#EB263B" />
            <stop offset="100%" stopColor="#990F20" />
          </linearGradient>
        </defs>
        <path
          d="M18 68 C22 34 41 16 65 18 C77 19 86 27 88 38 C80 35 72 37 68 43 C73 50 76 59 77 68 Z"
          fill={`url(#${red})`}
          stroke="currentColor" className="text-danger"
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <rect x="11" y="64" width="72" height="19" rx="9.5" fill="#FFFFFF" stroke="#9BB0C7" strokeWidth="3" />
        <circle cx="84" cy="44" r="11" fill="#FFFFFF" stroke="#9BB0C7" strokeWidth="3" />
      </svg>
    );
  }
  const core = `pn-sc-ny-${uid}`;
  return (
    <svg viewBox="0 0 100 100" className="h-[18px] w-[18px] shrink-0" aria-hidden="true">
      <defs>
        <radialGradient id={core} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#F8CE5C" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="50" r="46" fill="#0D091A" />
      <g stroke="#F8CE5C" strokeWidth="4.2" strokeLinecap="round">
        <line x1="50" y1="50" x2="50" y2="14" />
        <line x1="50" y1="50" x2="50" y2="86" />
        <line x1="50" y1="50" x2="14" y2="50" />
        <line x1="50" y1="50" x2="86" y2="50" />
        <line x1="50" y1="50" x2="25" y2="25" />
        <line x1="50" y1="50" x2="75" y2="75" />
        <line x1="50" y1="50" x2="75" y2="25" />
        <line x1="50" y1="50" x2="25" y2="75" />
      </g>
      <circle cx="50" cy="50" r="11" fill={`url(#${core})`} />
    </svg>
  );
}

/** Compact inline toggle pill for a seasonal theme's ambient canvas effect. */
export function SeasonalEffectPill({
  effect,
  on,
  onToggle,
}: {
  effect: SeasonalEffect;
  on: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation('settings');
  const Glyph = effect === 'snow' ? Snowflake : Sparkle;
  const label = on
    ? effect === 'snow'
      ? t('appearance.seasonalSnow')
      : t('appearance.checkboxEffects.items.fireworks')
    : t('appearance.spellCheckOff');
  const ariaLabel = effect === 'snow' ? t('appearance.seasonalSnowToggle') : t('appearance.seasonalFireworksToggle');
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={`${settingsChipClass(on)} shrink-0 gap-1`}
    >
      <Glyph aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
