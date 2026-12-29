import { useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton, TextField } from './ui';
import { Minus, Plus, ArrowCounterClockwise } from './icons';

export function TextSizeControl({ label, px, min, max, apply, reset }: {
  label: string;
  px: number;
  min: number;
  max: number;
  apply: (px: number) => void;
  reset: () => void;
}) {
  const { t } = useTranslation('notes');
  const [draft, setDraft] = useState<string | null>(null);
  const decimal = draft?.trim().replace(',', '.');
  const value = Number(decimal);
  const valid = decimal && /^\d+(?:\.\d+)?$/.test(decimal) && value >= min && value <= max;
  const current = valid ? value : px;
  // Keep the draft focused until click. Canceling pointerdown also suppresses
  // the click after a tap in WebKit.
  const keepDraft = (event: MouseEvent) => event.preventDefault();
  const step = (delta: number) => {
    const next = current + delta;
    setDraft(null);
    apply(Math.max(min, Math.min(max, Number(next.toFixed(6)))));
  };
  return (
    <div className="flex flex-wrap items-center justify-center gap-1 flex-1" dir="ltr">
      <IconButton label={t('fullScreen.smallerText')} disabled={current <= min}
        onMouseDown={keepDraft} onClick={() => step(-0.5)}><Minus /></IconButton>
      <TextField size="sm" className="w-[max(5rem,calc(4ch+1.75rem))] max-w-full text-center tabular-nums" aria-label={label}
        inputMode="decimal" value={draft ?? String(px)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft === null) return;
          if (valid) apply(value);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { e.stopPropagation(); setDraft(null); }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            step(e.key === 'ArrowUp' ? 0.5 : -0.5);
          }
        }}
      />
      <IconButton label={t('fullScreen.largerText')} disabled={current >= max}
        onMouseDown={keepDraft} onClick={() => step(0.5)}><Plus /></IconButton>
      <IconButton label={t('fullScreen.resetTextSize')} onMouseDown={keepDraft}
        onClick={() => { setDraft(null); reset(); }}><ArrowCounterClockwise /></IconButton>
    </div>
  );
}
