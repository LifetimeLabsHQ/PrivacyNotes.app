import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BrandSvg } from '../Brand';
import { intlLocale } from '../languages';
import { saveBlob, saveFailureText } from '../saveFile';
import { SettingsSegmented } from '../settingsUI';
import { Button } from '../ui';
import { useMediaQuery } from '../useIsMobile';
import { hourLabel, PILLAR_COLORS } from './rewind/stage';
import type { RewindStory } from './rewind/types';

type CardTheme = 'dark' | 'light' | 'cobalt';
type Rect = { x: number; y: number; w: number; h: number };

const CARD_PALETTES: Record<CardTheme, {
  bg: string; fg: string; muted: string; blue: string; hourBg: string; wordBg: string; gridBg: string;
}> = {
  dark: { bg: '#090b10', fg: '#f7f7f5', muted: '#9ca3af', blue: '#4F6BD5', hourBg: '#153cc6', wordBg: '#3d1ba8', gridBg: '#fff3e2' },
  light: { bg: '#f4f1e8', fg: '#111318', muted: '#57534e', blue: '#4F6BD5', hourBg: '#153cc6', wordBg: '#3d1ba8', gridBg: '#e8e3d6' },
  cobalt: { bg: '#0c2478', fg: '#ffffff', muted: '#b9cdfc', blue: '#8eb0ff', hourBg: '#081956', wordBg: '#1f44d8', gridBg: '#fff3e2' },
};
const HEAT_SHADES = ['#ffc98a', '#fb923c', '#dc4a0b', '#7c2408'] as const;

// Only this aggregate Bento SVG goes into the PNG. Zero titles, words, places, tags, domains, emotions or secrets.
export function RewindPoster({
  story, dates, onInteract,
}: {
  story: RewindStory; dates: string; onInteract?: () => void;
}) {
  const { t } = useTranslation(['stats', 'media', 'common']);
  const poster = useRef<SVGSVGElement>(null);
  const portrait = useMediaQuery('(max-width: 600px)');
  const [cardTheme, setCardTheme] = useState<CardTheme>('dark');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const fmt = (n: number) => n.toLocaleString(intlLocale());
  const pal = CARD_PALETTES[cardTheme];
  const canCopyImage = typeof ClipboardItem !== 'undefined' && typeof navigator !== 'undefined' && Boolean(navigator.clipboard?.write);
  const W = portrait ? 640 : 880;
  const H = portrait ? 920 : 580;

  const archetypeTitle = t(`rewind.archetype.${story.archetype}.name`);
  const heroSub = story.longest > 1
    ? t('rewind.posterStreak', { count: story.longest, formatted: fmt(story.longest) })
    : t('rewind.dropKicker', { count: Math.max(1, story.mix.length) });
  const capturedVal = fmt(story.totalItems || story.words);
  const capturedLabel = story.totalItems ? t('rewind.posterCaptured') : t('rewind.added');
  const peakEdits = story.hours[story.peak] ?? 0;
  const hourVal = peakEdits > 0 ? hourLabel(story.peak) : story.longest > 1 ? fmt(story.longest) : fmt(Math.max(1, story.mix.length));
  const hourSub = peakEdits > 0 ? t('rewind.hour') : story.longest > 1 ? t('writing.longestStreak') : t('rewind.dropKicker', { count: Math.max(1, story.mix.length) });
  const readLine = story.minutes >= 120
    ? t('rewind.posterReadHr', { hours: fmt(Math.round(story.minutes / 60)) })
    : t('rewind.posterReadMin', { minutes: fmt(Math.max(1, story.minutes)) });

  const tiles: { hero: Rect; coral: Rect; mint: Rect; hours: Rect; words: Rect; grid: Rect } = portrait
    ? {
      hero: { x: 24, y: 76, w: 592, h: 284 }, coral: { x: 24, y: 372, w: 290, h: 152 }, mint: { x: 326, y: 372, w: 290, h: 152 },
      hours: { x: 24, y: 536, w: 592, h: 124 }, words: { x: 24, y: 672, w: 244, h: 224 }, grid: { x: 280, y: 672, w: 336, h: 224 },
    }
    : {
      hero: { x: 24, y: 72, w: 408, h: 308 }, coral: { x: 444, y: 72, w: 200, h: 148 }, mint: { x: 656, y: 72, w: 200, h: 148 },
      hours: { x: 444, y: 232, w: 412, h: 148 }, words: { x: 24, y: 392, w: 408, h: 164 }, grid: { x: 444, y: 392, w: 412, h: 164 },
    };

  const maxHour = Math.max(1, ...story.hours);
  const heatValues = story.city?.days.length ? story.city.days.map((d) => d.score) : story.pulse.map((p) => p.score);
  const maxHeat = Math.max(1, ...heatValues);
  const cols = Math.max(5, Math.min(portrait ? 12 : 16, Math.ceil(heatValues.length / 7)));
  const cells = cols * 7;
  const paddedHeat = Array.from({ length: cells }, (_, i) => heatValues[heatValues.length - cells + i] ?? 0);

  async function renderPngBlob(): Promise<Blob> {
    if (!poster.current) throw new Error('missing poster');
    const xml = new XMLSerializer().serializeToString(poster.current);
    const { rasterizeSvgToPngBlob } = await import('../canvas/exportCanvas');
    return rasterizeSvgToPngBlob(xml, W * 2, H * 2, 'Rewind');
  }

  async function save() {
    setBusy(true);
    setStatus('');
    try {
      const result = await saveBlob(await renderPngBlob(), `PrivacyNotes-Rewind-${story.from}-${story.today}.png`);
      if (!result.ok && result.reason === 'failed') setStatus(saveFailureText(result, t('media:viewer.saveFailed')));
    } catch {
      setStatus(t('media:viewer.saveFailed'));
    } finally {
      setBusy(false);
    }
  }

  // Pass the PNG promise inside ClipboardItem so WebKit keeps the write inside the click gesture.
  function copyImage() {
    setBusy(true);
    setStatus('');
    const Item = (globalThis as unknown as { ClipboardItem: new (items: Record<string, Promise<Blob>>) => ClipboardItem }).ClipboardItem;
    navigator.clipboard.write([new Item({ 'image/png': renderPngBlob() })]).then(
      () => { setStatus(t('rewind.imageCopied')); },
      () => { setStatus(t('media:image.copyFailed')); },
    ).finally(() => { setBusy(false); });
  }

  const heroChartY = tiles.hero.y + (portrait ? 156 : 164);
  const heroChartH = tiles.hero.y + tiles.hero.h - heroChartY - 22;
  const heroChartW = tiles.hero.w - 48;
  const weeks = story.weeks.slice(-14);
  const hourX0 = tiles.hours.x + (portrait ? 196 : 168);
  const hourStep = (tiles.hours.x + tiles.hours.w - 22 - hourX0) / 24;
  const gridAvailW = tiles.grid.w - (portrait ? 44 : 188);
  const gridAvailH = tiles.grid.h - (portrait ? 76 : 44);
  const pitch = Math.min(gridAvailW / cols, gridAvailH / 7);
  const gridX0 = portrait
    ? tiles.grid.x + (tiles.grid.w - cols * pitch) / 2
    : tiles.grid.x + tiles.grid.w - 24 - cols * pitch;
  const gridY0 = tiles.grid.y + (portrait ? 54 : (tiles.grid.h - 7 * pitch) / 2);

  return (
    <div className="rw-poster">
      <div className="rw-poster-bar">
        <SettingsSegmented
          label={t('rewind.cardThemeAria')}
          value={cardTheme}
          onChange={(v) => { setCardTheme(v); onInteract?.(); }}
          className="rw-card-toggle"
          options={[{ value: 'dark', label: t('rewind.cardDark') }, { value: 'light', label: t('rewind.cardLight') }, { value: 'cobalt', label: t('rewind.cardCobalt') }]}
        />
      </div>
      <svg
        ref={poster}
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        className={portrait ? 'rw-poster-svg rw-poster-svg-port' : 'rw-poster-svg'}
        role="img"
        aria-label={`${archetypeTitle}, ${capturedVal}, ${fmt(story.active)}, ${hourVal}`}
        fontFamily="Inter, -apple-system, BlinkMacSystemFont, sans-serif"
        fontWeight="700"
      >
        <rect width={W} height={H} rx="28" fill={pal.bg} />
        <BrandSvg x={28} y={50} fontSize={26} ink={pal.fg} blue={pal.blue} suffix=".app" />
        <text x={W - 28} y={50} fontSize="19" fontWeight="700" textAnchor="end" fill={pal.muted}>{dates}</text>

        <rect x={tiles.hero.x} y={tiles.hero.y} width={tiles.hero.w} height={tiles.hero.h} rx="22" fill="#DDFB4B" />
        <text x={tiles.hero.x + 24} y={tiles.hero.y + 34} fontSize="14" fontWeight="700" fill="#182205" opacity="0.72">{t('rewind.title').toUpperCase()}</text>
        <text x={tiles.hero.x + 24} y={tiles.hero.y + 88} fontSize={Math.min(46, Math.round((tiles.hero.w * 1.15) / Math.max(8, archetypeTitle.length)))} fontWeight="800" fill="#0d1402" letterSpacing="-1.8">{archetypeTitle}</text>
        <text x={tiles.hero.x + 24} y={tiles.hero.y + 122} fontSize="17" fontWeight="700" fill="#182205" opacity="0.82">{heroSub}</text>
        {weeks.length >= 2 ? weeks.map((wk, wi) => {
          const step = heroChartW / weeks.length;
          const bw = Math.max(6, step - 5);
          const bx = tiles.hero.x + 24 + wi * step;
          let cy = heroChartY + heroChartH;
          const tot = Math.max(1, wk.total);
          return (
            <g key={wk.from}>
              {wk.slices.map((sl) => {
                const sh = Math.max(2, (sl.count / tot) * heroChartH);
                cy -= sh;
                return <rect key={sl.key} x={bx} y={cy + 1} width={bw} height={Math.max(1, sh - 2)} rx="4" fill={PILLAR_COLORS[sl.key]} />;
              })}
            </g>
          );
        }) : story.mix.slice(0, 6).map((sl, mi) => {
          const step = heroChartW / Math.max(1, Math.min(6, story.mix.length));
          const bh = Math.max(14, (sl.count / Math.max(1, story.mix[0]?.count ?? 1)) * heroChartH);
          return <rect key={sl.key} x={tiles.hero.x + 24 + mi * step} y={heroChartY + heroChartH - bh} width={Math.max(10, step - 8)} height={bh} rx="6" fill={PILLAR_COLORS[sl.key]} />;
        })}

        <rect x={tiles.coral.x} y={tiles.coral.y} width={tiles.coral.w} height={tiles.coral.h} rx="22" fill="#F08A5D" />
        <text x={tiles.coral.x + 22} y={tiles.coral.y + 82} fontSize={Math.min(54, Math.round(220 / Math.max(2, capturedVal.length)))} fontWeight="800" fill="#180a04" letterSpacing="-2">{capturedVal}</text>
        <text x={tiles.coral.x + 22} y={tiles.coral.y + tiles.coral.h - 24} fontSize="16" fontWeight="700" fill="#180a04" opacity="0.82">{capturedLabel}</text>

        <rect x={tiles.mint.x} y={tiles.mint.y} width={tiles.mint.w} height={tiles.mint.h} rx="22" fill="#7CF3C2" />
        <text x={tiles.mint.x + 22} y={tiles.mint.y + 82} fontSize={Math.min(54, Math.round(220 / Math.max(2, fmt(story.active).length)))} fontWeight="800" fill="#042419" letterSpacing="-2">{fmt(story.active)}</text>
        <text x={tiles.mint.x + 22} y={tiles.mint.y + tiles.mint.h - 24} fontSize="16" fontWeight="700" fill="#042419" opacity="0.82">{t('overview.activeDays')}</text>

        <rect x={tiles.hours.x} y={tiles.hours.y} width={tiles.hours.w} height={tiles.hours.h} rx="22" fill={pal.hourBg} />
        <text x={tiles.hours.x + 22} y={tiles.hours.y + (portrait ? 66 : 78)} fontSize={Math.min(42, Math.round(260 / Math.max(4, hourVal.length)))} fontWeight="800" fill="#ffffff" letterSpacing="-1.6">{hourVal}</text>
        <text x={tiles.hours.x + 22} y={tiles.hours.y + tiles.hours.h - 22} fontSize="15" fontWeight="700" fill="#c7d8ff">{hourSub}</text>
        {story.hours.map((val, h) => {
          const pIdx = Math.min(Math.max(0, story.pulse.length - 1), Math.round((h / 23) * Math.max(0, story.pulse.length - 1)));
          const fallbackVal = peakEdits === 0 ? (story.pulse[pIdx]?.score ?? 0) : val;
          const denom = peakEdits === 0 ? Math.max(1, ...story.pulse.map((p) => p.score)) : maxHour;
          const ratio = fallbackVal > 0 ? Math.pow(fallbackVal / denom, peakEdits === 0 ? 0.55 : 1) : 0;
          const barH = Math.max(4, ratio * (tiles.hours.h - 44));
          const highlight = peakEdits > 0 ? h === story.peak : fallbackVal === denom && denom > 0;
          return <rect key={h} x={hourX0 + h * hourStep} y={tiles.hours.y + tiles.hours.h - 22 - barH} width={Math.max(2, hourStep - 3)} height={barH} rx="3" fill={highlight ? '#DDFB4B' : 'rgba(255,255,255,0.68)'} />;
        })}

        <rect x={tiles.words.x} y={tiles.words.y} width={tiles.words.w} height={tiles.words.h} rx="22" fill={pal.wordBg} />
        <text x={tiles.words.x + 22} y={tiles.words.y + 84} fontSize={Math.min(portrait ? 48 : 54, Math.round((tiles.words.w * (portrait ? 0.94 : 0.6)) / Math.max(2, fmt(story.words).length)))} fontWeight="800" fill="#f6f1ff" letterSpacing="-2">{fmt(story.words)}</text>
        <text x={tiles.words.x + 22} y={tiles.words.y + tiles.words.h - 44} fontSize="16" fontWeight="700" fill="#e9ddff">{t('overview.words')}</text>
        <text x={tiles.words.x + 22} y={tiles.words.y + tiles.words.h - 22} fontSize="14" fontWeight="600" fill="#c4b5fd">{readLine}</text>

        <rect x={tiles.grid.x} y={tiles.grid.y} width={tiles.grid.w} height={tiles.grid.h} rx="22" fill={pal.gridBg} />
        <text x={tiles.grid.x + 22} y={tiles.grid.y + 38} fontSize="16" fontWeight="700" fill="#191412">{t('rewind.posterHeatmap')}</text>
        {!portrait && <text x={tiles.grid.x + 22} y={tiles.grid.y + tiles.grid.h - 26} fontSize="15" fontWeight="700" fill="#57534e">{fmt(story.active)} / {fmt(story.span)}</text>}
        {paddedHeat.map((score, idx) => {
          const level = score <= 0 ? 0 : Math.min(4, Math.ceil((score / maxHeat) * 4));
          return <rect key={idx} x={gridX0 + Math.floor(idx / 7) * pitch} y={gridY0 + (idx % 7) * pitch} width={Math.max(3, pitch * 0.8)} height={Math.max(3, pitch * 0.8)} rx={Math.max(1.5, pitch * 0.18)} fill={level === 0 ? 'rgba(25,20,18,0.09)' : HEAT_SHADES[level - 1]!} />;
        })}
      </svg>
      <div className="rw-poster-actions">
        <div className="rw-poster-btns">
          <Button action="save" disabled={busy} onClick={save}>{t('common:personaForm.savePng')}</Button>
          {canCopyImage && <Button action="copy" disabled={busy} onClick={copyImage} className="rw-btn-ghost">{t('media:image.copyAria')}</Button>}
        </div>
        <p className="text-small text-center opacity-80" role="status">{status || t('rewind.saveHint')}</p>
      </div>
    </div>
  );
}
