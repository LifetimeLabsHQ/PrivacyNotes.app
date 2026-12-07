import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BIP39_WORDS,
  BIP39_WORDLIST_LABELS,
  BIP39_WORDLIST_LANGS,
  bip39WordlistLangForLocale,
  cachedBip39Wordlist,
  loadBip39Wordlist,
  type Bip39WordlistLang,
} from '@notes/shared';
import { ArrowsClockwise, At, CaretDown, CaretUp, EnvelopeSimple, GlobeSimple, MinusCircle, Password, PlusCircle, Quotes, User, type Icon } from './icons';
import { HoverLabel, ProTip } from './HoverLabel';
import { useCopyToClipboard } from './clipboard';
import { proUnlocked } from './demo';
import { PasswordText } from './PasswordText';
import { isImeComposing } from './imeComposing';
// Leaf imports rather than the ./ui barrel: the browser extension imports this
// panel and packs only the modules it reaches into its Firefox source archive.
import { Button, ButtonRow } from './ui/Button';
import { Callout } from './ui/feedback';
import { Select, TextField } from './ui/fields';
import { RangeSlider } from './ui/RangeSlider';
import { Switch } from './Switch';
import { IconUpgrade } from './proMark';
import { ROW_TITLE, SETTINGS_GROUP, SETTINGS_HELP, SETTINGS_TRACK, settingsChipClass, settingsSegClass } from './settingsUI';
import {
  CHAR_SETS,
  EXACT_COUNT_MAX,
  PASSPHRASE_CAPITALIZE_MODES,
  PASSPHRASE_WORDS,
  PASSWORD_LENGTH,
  SEPARATORS,
  USERNAME_ALIAS_MAX,
  USERNAME_SEPARATORS,
  USERNAME_WORDS,
  extractSiteTag,
  generateFrom,
  generateUsername,
  passphraseBits,
  passphraseOptions,
  passwordBits,
  passwordOptions,
  strengthOf,
  usernameOptions,
  type GeneratorTab,
  type PassphraseCapitalize,
  type PassphraseWordlistLang,
  type Strength,
  type PwGen,
} from './passwordGen';
import { NO_TEXT_ASSIST } from './formFields';

/* ────────────────────────────────────────────────────────────────
 * The password, passphrase, username & email-alias generator: one panel,
 * four tabs, one fixed-height layout shared as the single source of truth
 * by the app modal and the browser extension popup.
 *
 * The password mode builds from letters, exact counts of digits and
 * symbols; the passphrase mode draws words from the BIP-39 list the
 * recovery phrase already ships with (plus lazy-loaded BIP-39 lists for
 * other supported languages); the username mode builds random words; the
 * alias mode builds a + plus address or catch-all domain alias using the
 * synced base email/domain.
 *
 * The passphrase mode is Pro. The tab stays visible to a free account
 * with the rocket on it, and a tap (or direct entry from Vault > New)
 * shows the teaser: a real passphrase that regenerates, the controls
 * dimmed behind one Pro door, and no Copy or Apply. Password, Username,
 * and Email alias are free on every account. The stored password-gen
 * mode stays password until Pro. The demo unlocks it through
 * `proUnlocked` like every other client-side gate.
 * Spec: docs/internal/pro-features.md (passphrase generator)
 * ──────────────────────────────────────────────────────────────── */

const generateSecret = (g: PwGen, list: readonly string[]) => generateFrom(g, list);
const generateUser = (g: PwGen, kind: 'words' | 'alias', siteHint?: string) =>
  generateUsername({ ...usernameOptions(g), kind }, BIP39_WORDS, siteHint);

/** Shared glyphs for the four generator modes (tabs + modal/sheet header). */
export const GENERATOR_TAB_ICONS: Record<GeneratorTab, Icon> = {
  password: Password,
  passphrase: Quotes,
  username: User,
  alias: EnvelopeSimple,
};

/** Translation key for the modal/sheet header title of each generator mode. */
export const GENERATOR_TAB_TITLES: Record<
  GeneratorTab,
  'auth:loginForm.generatePassword' | 'auth:loginForm.generatePassphrase' | 'auth:loginForm.generateUsername' | 'auth:loginForm.generateAlias'
> = {
  password: 'auth:loginForm.generatePassword',
  passphrase: 'auth:loginForm.generatePassphrase',
  username: 'auth:loginForm.generateUsername',
  alias: 'auth:loginForm.generateAlias',
};

export function initialGeneratorTab(initialMode: GeneratorTab | undefined, initial: PwGen, unlocked: boolean): GeneratorTab {
  if (initialMode === 'alias') return 'alias';
  if (initialMode === 'username') return 'username';
  if (initialMode === 'passphrase') return 'passphrase';
  if (initialMode === 'password') return 'password';
  return unlocked ? initial.mode : 'password';
}

const LENGTH_PRESETS = [12, 16, 20, 32, 64, 128];
const WORD_PRESETS = [4, 8, 12, 16, 20];
const USERNAME_WORD_PRESETS = [1, 2, 3, 4];

/** A quick-jump chip under a slider, stretching evenly across the full row width. */
function Preset({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`${settingsChipClass(active)} w-full justify-center !h-6 !px-1 !text-meta tabular-nums`}
    >
      {children}
    </button>
  );
}

const ROW_PAD = 'px-2.5 py-1.5';
const STEPPER_BTN = 'w-6 h-6 inline-flex items-center justify-center rounded text-pn-soft hover:text-accent hover:bg-surface-2 disabled:opacity-30 disabled:pointer-events-none transition';

/**
 * A slider with a typed twin and full-width quick-jump preset chips. The numeric
 * field keeps its own text while it is being edited, so a value that passes
 * through an out-of-range number on the way to a valid one (typing 12 starts
 * at 1) is not thrown out on the first keystroke; the commit happens for every
 * in-range value as it is typed, and the blur snaps whatever is left to the
 * nearest bound.
 */
function CountSlider({ id, label, value, min, max, presets, decreaseLabel, increaseLabel, onChange }: {
  id?: string;
  label: string;
  value: number;
  min: number;
  max: number;
  presets: readonly number[];
  decreaseLabel: string;
  increaseLabel: string;
  onChange: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const parsedDraft = draft !== null ? Number.parseInt(draft, 10) : Number.NaN;
  const effective = Number.isFinite(parsedDraft) ? parsedDraft : value;
  const commitDraft = () => {
    if (draft === null) return;
    onChange(Number.isFinite(parsedDraft) ? clamp(parsedDraft) : value);
    setDraft(null);
  };
  const step = (delta: number) => {
    setDraft(null);
    const next = clamp(effective + delta);
    if (next !== value) onChange(next);
  };
  return (
    <div className={`${ROW_PAD} space-y-1.5`}>
      <div className="flex items-center gap-2.5">
        <label htmlFor={id} className={`${ROW_TITLE} shrink-0`}>{label}</label>
        <RangeSlider
          min={min}
          max={max}
          value={value}
          onChange={(e) => {
            setDraft(null);
            onChange(Number(e.target.value));
          }}
          aria-label={label}
          className="flex-1 min-w-0"
        />
        {/* Themed numeric spinner: keeps a text+numeric field so partial typing
            never drops an in-progress value while giving every browser and
            touch screen visible up/down arrows plus ArrowUp/ArrowDown keys. */}
        <div className="flex items-stretch shrink-0 min-h-7 rounded-md bg-track border border-divider focus-within:border-accent overflow-hidden">
          <TextField
            id={id}
            size="sm"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            role="spinbutton"
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={value}
            value={draft ?? value}
            onChange={(e) => {
              setDraft(e.target.value);
              const n = Number.parseInt(e.target.value, 10);
              if (n >= min && n <= max) onChange(n);
            }}
            onBlur={commitDraft}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (e.key === 'Enter') {
                commitDraft();
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                step(1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                step(-1);
              }
            }}
            aria-label={label}
            className="w-10 !border-0 !rounded-none !bg-transparent !text-small text-center tabular-nums !px-1 !py-0"
          />
          <div className="flex flex-col border-s border-divider shrink-0 w-5">
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => step(1)}
              disabled={effective >= max}
              aria-label={increaseLabel}
              className="flex-1 flex items-center justify-center text-pn-soft hover:text-accent hover:bg-surface-2 disabled:opacity-30 disabled:pointer-events-none transition"
            >
              <CaretUp size={9} weight="fill" aria-hidden="true" />
            </button>
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => step(-1)}
              disabled={effective <= min}
              aria-label={decreaseLabel}
              className="flex-1 flex items-center justify-center border-t border-divider/60 text-pn-soft hover:text-accent hover:bg-surface-2 disabled:opacity-30 disabled:pointer-events-none transition"
            >
              <CaretDown size={9} weight="fill" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
      <div className="grid grid-flow-col auto-cols-fr gap-1.5">
        {presets.map((n) => (
          <Preset
            key={n}
            active={value === n}
            onClick={() => {
              setDraft(null);
              onChange(n);
            }}
          >
            {n}
          </Preset>
        ))}
      </div>
    </div>
  );
}

/** Minus, the count, plus. The buttons stop at the bounds. */
function Stepper({ value, max, onChange, decreaseLabel, increaseLabel }: {
  value: number;
  max: number;
  onChange: (v: number) => void;
  decreaseLabel: string;
  increaseLabel: string;
}) {
  return (
    <div className="flex items-center justify-between rounded-md border border-divider bg-track px-1 py-0.5">
      <button type="button" onClick={() => onChange(value - 1)} disabled={value <= 0} aria-label={decreaseLabel} className={STEPPER_BTN}>
        <MinusCircle />
      </button>
      <span className="text-body font-medium tabular-nums text-pn" aria-live="polite">{value}</span>
      <button type="button" onClick={() => onChange(value + 1)} disabled={value >= max} aria-label={increaseLabel} className={STEPPER_BTN}>
        <PlusCircle />
      </button>
    </div>
  );
}

const AMBIGUOUS_RE = /[(（]0[,،、]\s*O[,،、]\s*o[,،、]\s*l[,،、]\s*1[,،、]\s*I[)）]/;
const CHAR_PILL_CLS = 'mx-0.5 inline-block rounded border border-divider/80 bg-track px-1.5 py-px font-mono text-meta text-pn tracking-wider';
const SAFE_SYMBOLS_DISPLAY = Array.from(CHAR_SETS.symbols).join(' ');
const SYMBOL_TOKEN = '__PN_SYMBOLS__';

function CharPill({ children }: { children: string }) {
  return (
    <code
      dir="ltr"
      className={CHAR_PILL_CLS}
      /* rtl-ok: literal ASCII characters */
    >
      {children}
    </code>
  );
}

function AmbiguousHint({ text }: { text: string }) {
  const match = AMBIGUOUS_RE.exec(text);
  if (!match) return <p className={`${SETTINGS_HELP} px-0.5`}>{text}</p>;
  return (
    <p className={`${SETTINGS_HELP} px-0.5 leading-relaxed`}>
      {text.slice(0, match.index)}
      <CharPill>0 O o l 1 I</CharPill>
      {text.slice(match.index + match[0].length)}
    </p>
  );
}

function SafeSymbolsHint({ text }: { text: string }) {
  const idx = text.indexOf(SYMBOL_TOKEN);
  if (idx === -1) return <p className={`${SETTINGS_HELP} px-0.5`}>{text}</p>;
  return (
    <p className={`${SETTINGS_HELP} px-0.5 leading-relaxed`}>
      {text.slice(0, idx)}
      <CharPill>{SAFE_SYMBOLS_DISPLAY}</CharPill>
      {text.slice(idx + SYMBOL_TOKEN.length)}
    </p>
  );
}

const TIER_SEGMENTS: Record<Strength, number> = { weak: 1, fair: 2, strong: 3, veryStrong: 4 };
const TIER_FILL: Record<Strength, string> = {
  weak: 'bg-danger',
  fair: 'bg-warning',
  strong: 'bg-success',
  veryStrong: 'bg-success',
};
const TIER_TEXT: Record<Strength, string> = {
  weak: 'text-danger',
  fair: 'text-warning',
  strong: 'text-success',
  veryStrong: 'text-success',
};

function StrengthMeter({ bits, charCount, locale }: { bits: number; charCount?: number; locale?: string }) {
  const { t } = useTranslation('auth');
  const tier = strengthOf(bits);
  const names: Record<Strength, string> = {
    weak: t('loginForm.strengthWeak'),
    fair: t('loginForm.strengthFair'),
    strong: t('loginForm.strengthStrong'),
    veryStrong: t('loginForm.strengthVeryStrong'),
  };
  return (
    <div className="mt-1.5 pt-1.5 border-t border-divider/60 flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <div className="flex-1 min-w-[3rem] flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={`flex-1 h-1.5 rounded-full transition-colors ${n <= TIER_SEGMENTS[tier] ? TIER_FILL[tier] : 'bg-pn/10'}`} />
        ))}
      </div>
      <span className={`text-meta font-medium tabular-nums whitespace-nowrap ${TIER_TEXT[tier]}`}>
        {names[tier]} · {t('loginForm.strengthBits', { count: Math.round(bits) })}
        {charCount !== undefined && (
          <>
            {' · '}
            {t('editor:wordCount.characters', {
              count: charCount,
              formatted: charCount.toLocaleString(locale || undefined),
            })}
          </>
        )}
      </span>
    </div>
  );
}

export function PasswordGenerator({ isPro, onOpenUpgrade, onGenerate, initial, onSave, onCopy, initialMode, siteHint, locale, onTabChange }: {
  isPro: boolean | null;
  onOpenUpgrade: () => void;
  /** Fills a field; without it the generator only copies (the Vault's New menu, Ninja). */
  onGenerate?: (value: string, kind: 'password' | 'username') => void;
  /** The remembered options, and where a change goes: the app's local
   *  settings, or the extension's own storage. */
  initial: PwGen;
  onSave: (next: PwGen) => void;
  /** Copies another way (the extension clears its clipboard after the chosen timeout).
   *  It answers whether the copy worked, so Copy can say Copied. */
  onCopy?: (value: string, opts: { secret: boolean }) => Promise<boolean>;
  /** Start on a specific tab (e.g. 'username' from a login form, or any of the 4 from Vault > New). */
  initialMode?: GeneratorTab;
  /** Website URL or domain from the login form or active tab, used as the alias tag. */
  siteHint?: string;
  /** Active app or browser locale used when passphrase word language is set to `'auto'`. */
  locale?: string;
  /** Optional callback when the active tab changes (so the host can update its title). */
  onTabChange?: (tab: GeneratorTab) => void;
}) {
  const { t } = useTranslation('auth');
  const unlocked = proUnlocked(isPro);
  // A stored passphrase mode belongs to a Pro device; a free account keeps its
  // stored mode as password and never persists passphrase until unlocked.
  const [gen, setGen] = useState<PwGen>(() => (unlocked ? initial : { ...initial, mode: 'password' }));
  const [tab, setTab] = useState<GeneratorTab>(() => initialGeneratorTab(initialMode, initial, unlocked));
  useEffect(() => {
    onTabChange?.(tab);
  }, [tab]);
  // A free account's look at the passphrase mode: shown, never stored.
  const [teasing, setTeasing] = useState(() => tab === 'passphrase' && !unlocked);
  useEffect(() => {
    if (unlocked && teasing) setTeasing(false);
  }, [unlocked, teasing]);
  // What the preview is built from: the stored options, or the teaser's
  // passphrase over the same options.
  const shown: PwGen = teasing ? { ...gen, mode: 'passphrase' } : gen;
  const appWordlistLang = bip39WordlistLangForLocale(locale);
  const resolvedLang: Bip39WordlistLang = gen.passphraseLanguage === 'auto'
    ? (appWordlistLang ?? 'en')
    : gen.passphraseLanguage;
  const [wordList, setWordList] = useState<readonly string[]>(() => cachedBip39Wordlist(resolvedLang) ?? BIP39_WORDS);
  const wordListRef = useRef<readonly string[]>(wordList);
  wordListRef.current = wordList;
  const makeFor = (nextTab: GeneratorTab, nextGen: PwGen, list: readonly string[] = wordListRef.current) => {
    if (nextTab === 'username') return generateUser(nextGen, 'words', siteHint);
    if (nextTab === 'alias') return generateUser(nextGen, 'alias', siteHint);
    return generateSecret(nextTab === 'passphrase' ? { ...nextGen, mode: 'passphrase' } : { ...nextGen, mode: 'password' }, list);
  };
  const [preview, setPreview] = useState(() => makeFor(tab, gen));
  // Counts the regenerates: spins the arrows smoothly and runs a focus-in on the preview text.
  const [turnKey, setTurnKey] = useState(0);
  const { copy, copied: copiedHere } = useCopyToClipboard();
  // A copy through onCopy says Copied for the same two seconds.
  const [copiedThere, setCopiedThere] = useState(false);
  useEffect(() => {
    if (!copiedThere) return;
    const timer = setTimeout(() => setCopiedThere(false), 2000);
    return () => clearTimeout(timer);
  }, [copiedThere]);
  const copied = !!copiedHere || copiedThere;

  const genRef = useRef(gen);
  genRef.current = gen;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const teasingRef = useRef(teasing);
  teasingRef.current = teasing;

  useEffect(() => {
    let cancelled = false;
    const cached = cachedBip39Wordlist(resolvedLang);
    if (cached) {
      if (wordListRef.current !== cached) {
        wordListRef.current = cached;
        setWordList(cached);
        if (teasingRef.current || tabRef.current === 'passphrase') {
          setPreview(generateSecret({ ...genRef.current, mode: 'passphrase' }, cached));
        }
      }
      return;
    }
    void loadBip39Wordlist(resolvedLang).then((list) => {
      if (cancelled) return;
      wordListRef.current = list;
      setWordList(list);
      if (teasingRef.current || tabRef.current === 'passphrase') {
        setPreview(generateSecret({ ...genRef.current, mode: 'passphrase' }, list));
      }
    });
    return () => { cancelled = true; };
  }, [resolvedLang]);

  const update = (patch: Partial<PwGen>, nextTab: GeneratorTab = tab) => {
    const next = { ...gen, ...patch };
    setGen(next);
    const nextLang: Bip39WordlistLang = next.passphraseLanguage === 'auto'
      ? (appWordlistLang ?? 'en')
      : next.passphraseLanguage;
    const list = cachedBip39Wordlist(nextLang) ?? wordListRef.current;
    setPreview(makeFor(nextTab, next, list));
    onSave(next);
  };
  const regenerate = () => {
    setPreview(makeFor(teasing ? 'passphrase' : tab, shown));
    setTurnKey((k) => k + 1);
  };

  const passphrase = teasing || tab === 'passphrase';
  const username = !teasing && tab === 'username';
  const alias = !teasing && tab === 'alias';
  const isIdentity = username || alias;
  const bits = useMemo(
    () => (passphrase ? passphraseBits(passphraseOptions(shown), wordList) : passwordBits(passwordOptions(shown))),
    [shown, passphrase, wordList],
  );
  const digits = gen.numbers ? gen.exactNumbers : 0;
  const symbols = gen.symbols ? gen.exactSymbols : 0;

  const selectPassword = () => {
    setTeasing(false);
    setTab('password');
    onTabChange?.('password');
    update({ mode: 'password' }, 'password');
  };
  const selectPassphrase = () => {
    if (!unlocked) {
      setTeasing(true);
      setTab('passphrase');
      onTabChange?.('passphrase');
      setPreview(generateSecret({ ...gen, mode: 'passphrase' }, wordListRef.current));
      return;
    }
    setTeasing(false);
    setTab('passphrase');
    onTabChange?.('passphrase');
    update({ mode: 'passphrase' }, 'passphrase');
  };
  const selectUsername = () => {
    setTeasing(false);
    setTab('username');
    onTabChange?.('username');
    update({ usernameKind: 'words' }, 'username');
  };
  const selectAlias = () => {
    setTeasing(false);
    setTab('alias');
    onTabChange?.('alias');
    update({ usernameKind: 'alias' }, 'alias');
  };

  const spinStyle = { transform: `rotate(${turnKey * 360}deg)` };
  const spinClass = 'transition-transform duration-300 ease-out motion-reduce:transition-none';
  const hasPreview = preview.length > 0;
  const selectCls = 'w-40 max-w-[56%] !py-1 !text-small';
  const segBtn = (on: boolean) =>
    `${settingsSegClass(on, true)} !px-1.5 !py-1 min-w-0 leading-tight text-center inline-flex items-center justify-center gap-1`;
  // Stacked icon + short label fits all 4 tabs cleanly without clipping at 380px (extension) and 416px (modal).
  const modeBtn = (on: boolean) =>
    `${settingsSegClass(on, true)} !px-1 !py-1 min-w-0 leading-tight text-center flex flex-col items-center justify-center gap-0.5`;

  const siteTag = extractSiteTag(siteHint);
  const capLabel: Record<PassphraseCapitalize, string> = {
    none: t('shell:alerts.none'),
    one: t('loginForm.capitalizeOne'),
    all: t('loginForm.capitalizeAll'),
    upper: t('loginForm.capitalizeUpper'),
    random: t('loginForm.capitalizeRandom'),
  };

  // Build each tab's controls with real element IDs only while active, so the
  // inactive tabs can sit invisibly in the same CSS grid cell to lock all four
  // tabs to the exact height of the tallest one across every theme, locale,
  // text size, and viewport, with no magic min-height and no window jump.
  const renderPassphraseControls = (active: boolean) => (
    <div className={`${SETTINGS_GROUP} bg-surface-2`}>
      <CountSlider
        id={active ? 'pn-phrase-words' : undefined}
        label={t('loginForm.wordsLabel')}
        value={gen.words}
        min={PASSPHRASE_WORDS.min}
        max={PASSPHRASE_WORDS.max}
        presets={WORD_PRESETS}
        decreaseLabel={t('loginForm.decrease')}
        increaseLabel={t('loginForm.increase')}
        onChange={(words) => update({ words })}
      />

      <div className={`${ROW_PAD} flex items-center justify-between gap-2.5`}>
        <p className={`${ROW_TITLE} shrink-0`}>{t('loginForm.separatorLabel')}</p>
        <div role="group" aria-label={t('loginForm.separatorLabel')} className={`${SETTINGS_TRACK} flex-1 max-w-[14.5rem]`}>
          {SEPARATORS.map((sep) => (
            <button
              key={sep}
              type="button"
              aria-pressed={gen.separator === sep}
              aria-label={sep === ' ' ? t('loginForm.separatorSpace') : undefined}
              onClick={() => update({ separator: sep })}
              className={`${settingsSegClass(gen.separator === sep, true)} !px-1.5 !py-1 inline-flex items-center justify-center`}
            >
              {sep === ' ' ? t('loginForm.separatorSpace') : <span className="font-mono">{sep}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className={`${ROW_PAD} flex items-center justify-between gap-3`}>
        <label htmlFor={active ? 'pn-passphrase-cap' : undefined} className={`${ROW_TITLE} shrink-0`}>{t('loginForm.capitalizeLabel')}</label>
        <Select
          id={active ? 'pn-passphrase-cap' : undefined}
          size="sm"
          value={gen.passphraseCapitalize}
          onChange={(e) => {
            const mode = e.target.value as PassphraseCapitalize;
            update({ passphraseCapitalize: mode, capitalize: mode !== 'none' });
          }}
          className={selectCls}
        >
          {PASSPHRASE_CAPITALIZE_MODES.map((mode) => (
            <option key={mode} value={mode}>{capLabel[mode]}</option>
          ))}
        </Select>
      </div>

      <div className="grid grid-cols-2 divide-x divide-divider">
        <div className={`${ROW_PAD} space-y-1`}>
          <p className={ROW_TITLE}>{t('loginForm.digitsLabel')}</p>
          <Stepper
            value={gen.passphraseNumbers}
            max={EXACT_COUNT_MAX}
            onChange={(n) => update({ passphraseNumbers: n, addNumber: n > 0 })}
            decreaseLabel={t('loginForm.decrease')}
            increaseLabel={t('loginForm.increase')}
          />
        </div>
        <div className={`${ROW_PAD} space-y-1`}>
          <p className={ROW_TITLE}>{t('loginForm.symbolsLabel')}</p>
          <Stepper
            value={gen.passphraseSymbols}
            max={EXACT_COUNT_MAX}
            onChange={(n) => update({ passphraseSymbols: n, addSymbol: n > 0 })}
            decreaseLabel={t('loginForm.decrease')}
            increaseLabel={t('loginForm.increase')}
          />
        </div>
      </div>

      <div className={`${ROW_PAD} flex items-center justify-between gap-3`}>
        <label htmlFor={active ? 'pn-passphrase-lang' : undefined} className={`${ROW_TITLE} shrink-0`}>{t('loginForm.wordLanguageLabel')}</label>
        <Select
          id={active ? 'pn-passphrase-lang' : undefined}
          size="sm"
          value={gen.passphraseLanguage}
          onChange={(e) => update({ passphraseLanguage: e.target.value as PassphraseWordlistLang })}
          className={selectCls}
        >
          <option value="auto">
            {t('loginForm.wordLanguageApp', { language: BIP39_WORDLIST_LABELS[appWordlistLang ?? 'en'] })}
          </option>
          {BIP39_WORDLIST_LANGS.map((lang) => (
            <option key={lang} value={lang}>{BIP39_WORDLIST_LABELS[lang]}</option>
          ))}
        </Select>
      </div>
    </div>
  );

  const renderHero = (forTab: GeneratorTab, active: boolean) => {
    const heroIsIdentity = forTab === 'username' || forTab === 'alias';
    const heroIsPhrase = forTab === 'passphrase';
    const lockedTeaser = heroIsPhrase && !unlocked;
    return (
      <div className="rounded-lg border border-divider bg-track px-3 py-2">
        <div className="flex items-center gap-2.5">
          {active ? (
            <>
              {hasPreview ? (
                <div className="flex-1 min-w-0 min-h-[3.25rem] flex items-center">
                  <div
                    key={turnKey}
                    dir="ltr"
                    onCopy={lockedTeaser ? (e) => e.preventDefault() : undefined}
                    className={`w-full font-mono text-title leading-snug ${lockedTeaser ? 'select-none' : 'select-all'} origin-center ${passphrase ? 'break-words' : 'break-all'}${turnKey > 0 ? ' pn-gen-fresh' : ''}`}
                    /* rtl-ok: a generated code or address is never reordered */
                  >
                    <span className="min-w-0">{isIdentity ? <span className="text-pn font-medium">{preview}</span> : <PasswordText value={preview} />}</span>
                  </div>
                </div>
              ) : (
                <div className="flex-1 min-w-0 min-h-[3.25rem] flex items-center text-small text-pn-muted">
                  {gen.aliasStyle === 'plus' ? t('loginForm.aliasEnterEmail') : t('loginForm.aliasEnterDomain')}
                </div>
              )}
              {/* End-aligned: the icon sits at the end of the row inside a
                  scroll container, and a centred tip hangs past its edge, which
                  gives the modal a horizontal scrollbar. */}
              <HoverLabel label={t('loginForm.regenerate')} position="above-end">
                <button
                  type="button"
                  onClick={regenerate}
                  disabled={!hasPreview}
                  aria-label={t('loginForm.regenerate')}
                  className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-lg border border-divider bg-surface-2 text-pn-soft hover:text-accent hover:border-accent/50 shadow-xs disabled:opacity-40 disabled:pointer-events-none transition"
                >
                  <ArrowsClockwise style={spinStyle} className={spinClass} />
                </button>
              </HoverLabel>
            </>
          ) : (
            <>
              <div className="flex-1 min-w-0 h-[3.25rem]" />
              <div className="shrink-0 w-8 h-8" />
            </>
          )}
        </div>
        {!heroIsIdentity && (
          <StrengthMeter
            bits={active ? bits : 0}
            charCount={heroIsPhrase ? (active ? Array.from(preview).length : 0) : undefined}
            locale={locale}
          />
        )}
      </div>
    );
  };

  const renderTabPane = (forTab: GeneratorTab, active: boolean, body: ReactNode) => (
    <div
      key={forTab}
      aria-hidden={active ? undefined : true}
      inert={active ? undefined : true}
      className={`col-start-1 row-start-1 min-w-0 flex flex-col gap-2${active ? '' : ' invisible pointer-events-none select-none'}`}
    >
      {renderHero(forTab, active)}
      {body}
    </div>
  );

  const activeTab: GeneratorTab = username ? 'username' : alias ? 'alias' : passphrase ? 'passphrase' : 'password';
  const phraseIsTeaser = !unlocked;

  return (
    <div className="p-2.5 flex flex-col gap-2">
      <div role="group" aria-label={t('auth:loginForm.generatePassword')} className={`${SETTINGS_TRACK} items-stretch`}>
        <button
          type="button"
          aria-pressed={activeTab === 'password'}
          onClick={selectPassword}
          className={modeBtn(activeTab === 'password')}
        >
          <Password aria-hidden="true" className={`shrink-0 ${activeTab === 'password' ? 'text-accent' : 'text-pn-muted'}`} />
          <span className="truncate max-w-full text-meta">{t('auth:loginForm.passwordLabel')}</span>
        </button>
        <ProTip pro={!isPro} position="below" className="flex flex-1 min-w-0">
          <button
            type="button"
            aria-pressed={activeTab === 'passphrase'}
            onClick={selectPassphrase}
            className={modeBtn(activeTab === 'passphrase')}
          >
            <Quotes aria-hidden="true" className={`shrink-0 ${activeTab === 'passphrase' ? 'text-accent' : 'text-pn-muted'}`} />
            <span className="inline-flex items-center justify-center gap-0.5 max-w-full text-meta">
              <span className="truncate">{t('security:modal.tabPhraseShort')}</span>
              {!isPro && <span className="shrink-0 inline-flex"><IconUpgrade size={11} /></span>}
            </span>
          </button>
        </ProTip>
        <button
          type="button"
          aria-pressed={activeTab === 'username'}
          onClick={selectUsername}
          className={modeBtn(activeTab === 'username')}
        >
          <User aria-hidden="true" className={`shrink-0 ${activeTab === 'username' ? 'text-accent' : 'text-pn-muted'}`} />
          <span className="truncate max-w-full text-meta">{t('loginForm.modeUsername')}</span>
        </button>
        <button
          type="button"
          aria-pressed={activeTab === 'alias'}
          onClick={selectAlias}
          className={modeBtn(activeTab === 'alias')}
        >
          <EnvelopeSimple aria-hidden="true" className={`shrink-0 ${activeTab === 'alias' ? 'text-accent' : 'text-pn-muted'}`} />
          <span className="truncate max-w-full text-meta">{t('loginForm.modeAlias')}</span>
        </button>
      </div>

      {/* All 4 tab panes share one CSS grid cell so the panel always takes the
          exact natural height of the tallest tab and switching tabs never jumps. */}
      <div className="grid grid-cols-1 min-w-0">
        {renderTabPane(
          'password',
          activeTab === 'password',
          <>
            <div className={`${SETTINGS_GROUP} bg-surface-2`}>
              <CountSlider
                id={activeTab === 'password' ? 'pn-pw-len' : undefined}
                label={t('loginForm.lengthLabel')}
                value={gen.length}
                min={PASSWORD_LENGTH.min}
                max={PASSWORD_LENGTH.max}
                presets={LENGTH_PRESETS}
                decreaseLabel={t('loginForm.decrease')}
                increaseLabel={t('loginForm.increase')}
                onChange={(length) => update({ length })}
              />

              <div className={`${ROW_PAD} flex items-center justify-between gap-3`}>
                <div className="min-w-0">
                  <p className={ROW_TITLE}>{t('loginForm.lettersLabel')}</p>
                  <p className={`${SETTINGS_HELP} mt-0.5`}>{t('loginForm.lettersHint')}</p>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  {/* One letter set always stays on: the fill pool is letters,
                      and a pool with nothing in it has nothing to draw. */}
                  <button
                    type="button"
                    aria-pressed={gen.lowercase}
                    onClick={() => { if (gen.uppercase) update({ lowercase: !gen.lowercase }); }}
                    className={`${settingsChipClass(gen.lowercase)} !px-3 justify-center font-mono`}
                  >
                    a-z
                  </button>
                  <button
                    type="button"
                    aria-pressed={gen.uppercase}
                    onClick={() => { if (gen.lowercase) update({ uppercase: !gen.uppercase }); }}
                    className={`${settingsChipClass(gen.uppercase)} !px-3 justify-center font-mono`}
                  >
                    A-Z
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 divide-x divide-divider">
                <div className={`${ROW_PAD} space-y-1`}>
                  <p className={ROW_TITLE}>{t('loginForm.digitsLabel')}</p>
                  <Stepper
                    value={digits}
                    max={EXACT_COUNT_MAX}
                    onChange={(n) => update({ numbers: n > 0, exactNumbers: n })}
                    decreaseLabel={t('loginForm.decrease')}
                    increaseLabel={t('loginForm.increase')}
                  />
                </div>
                <div className={`${ROW_PAD} space-y-1`}>
                  <p className={ROW_TITLE}>{t('loginForm.symbolsLabel')}</p>
                  <Stepper
                    value={symbols}
                    max={EXACT_COUNT_MAX}
                    onChange={(n) => update({ symbols: n > 0, exactSymbols: n })}
                    decreaseLabel={t('loginForm.decrease')}
                    increaseLabel={t('loginForm.increase')}
                  />
                </div>
              </div>
            </div>
            <div className="space-y-1 -mt-0.5">
              <AmbiguousHint text={t('loginForm.ambiguousHint')} />
              <SafeSymbolsHint text={t('loginForm.safeSymbolsHint', { symbols: SYMBOL_TOKEN })} />
            </div>
          </>,
        )}

        {renderTabPane(
          'passphrase',
          activeTab === 'passphrase',
          <>
            {/* Teasing: the controls stay in view, dimmed and inert, under one
                door that opens the upgrade (UI card rule 4: a Pro control is
                never disabled, it opens the door). */}
            {phraseIsTeaser ? (
              <div className="relative">
                <div className="opacity-50" aria-hidden="true" inert>
                  {renderPassphraseControls(false)}
                </div>
                <button type="button" onClick={onOpenUpgrade} aria-label={t('loginForm.unlockPro')} className="absolute inset-0 rounded-lg cursor-pointer" />
              </div>
            ) : (
              renderPassphraseControls(activeTab === 'passphrase')
            )}
            {phraseIsTeaser && (
              <Callout tone="info" title={t('loginForm.passphraseProTitle')}>{t('loginForm.passphraseProBody')}</Callout>
            )}
          </>,
        )}

        {renderTabPane(
          'username',
          activeTab === 'username',
          <div className={`${SETTINGS_GROUP} bg-surface-2`}>
            <CountSlider
              id={activeTab === 'username' ? 'pn-user-words' : undefined}
              label={t('loginForm.wordsLabel')}
              value={gen.usernameWords}
              min={USERNAME_WORDS.min}
              max={USERNAME_WORDS.max}
              presets={USERNAME_WORD_PRESETS}
              decreaseLabel={t('loginForm.decrease')}
              increaseLabel={t('loginForm.increase')}
              onChange={(usernameWords) => update({ usernameWords })}
            />

            <div className={`${ROW_PAD} space-y-1`}>
              <p className={ROW_TITLE}>{t('loginForm.separatorLabel')}</p>
              <div role="group" aria-label={t('loginForm.separatorLabel')} className={`${SETTINGS_TRACK} items-stretch`}>
                {USERNAME_SEPARATORS.map((sep) => (
                  <button
                    key={sep === '' ? 'none' : sep === ' ' ? 'space' : sep}
                    type="button"
                    aria-pressed={gen.usernameSeparator === sep}
                    aria-label={sep === '' ? t('shell:alerts.none') : sep === ' ' ? t('loginForm.separatorSpace') : undefined}
                    onClick={() => update({ usernameSeparator: sep })}
                    className={segBtn(gen.usernameSeparator === sep)}
                  >
                    {sep === '' ? t('shell:alerts.none') : sep === ' ' ? t('loginForm.separatorSpace') : <span className="font-mono">{sep}</span>}
                  </button>
                ))}
              </div>
            </div>

            <Switch
              className={ROW_PAD}
              labelClassName={ROW_TITLE}
              label={t('loginForm.capitalizeWords')}
              checked={gen.usernameCapitalize}
              onChange={(usernameCapitalize) => update({ usernameCapitalize })}
            />
            <Switch
              className={ROW_PAD}
              labelClassName={ROW_TITLE}
              label={t('loginForm.addNumber')}
              checked={gen.usernameNumber}
              onChange={(usernameNumber) => update({ usernameNumber })}
            />
            <Switch
              className={ROW_PAD}
              labelClassName={ROW_TITLE}
              label={t('loginForm.addSymbol')}
              checked={gen.usernameSymbol}
              onChange={(usernameSymbol) => update({ usernameSymbol })}
            />
          </div>,
        )}

        {renderTabPane(
          'alias',
          activeTab === 'alias',
          <div className={`${SETTINGS_GROUP} bg-surface-2`}>
            <div className={ROW_PAD}>
              <div role="group" aria-label={t('loginForm.usernameAlias')} className={`${SETTINGS_TRACK} items-stretch`}>
                <button
                  type="button"
                  aria-pressed={gen.aliasStyle === 'plus'}
                  onClick={() => update({ aliasStyle: 'plus' })}
                  className={segBtn(gen.aliasStyle === 'plus')}
                >
                  <At aria-hidden="true" className="shrink-0" />
                  <span className="truncate">{t('loginForm.aliasPlus')}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={gen.aliasStyle === 'catchall'}
                  onClick={() => update({ aliasStyle: 'catchall' })}
                  className={segBtn(gen.aliasStyle === 'catchall')}
                >
                  <GlobeSimple aria-hidden="true" className="shrink-0" />
                  <span className="truncate">{t('loginForm.aliasCatchAll')}</span>
                </button>
              </div>
            </div>

            <div className={ROW_PAD}>
              {gen.aliasStyle === 'plus' ? (
                <TextField
                  id={activeTab === 'alias' ? 'pn-alias-email' : undefined}
                  size="sm"
                  type="email"
                  inputMode="email"
                  dir="ltr"
                  autoComplete="off"
                  {...NO_TEXT_ASSIST}
                  maxLength={USERNAME_ALIAS_MAX}
                  label={t('loginForm.aliasEmailLabel')}
                  icon={<At />}
                  hint={t('loginForm.aliasEmailHint')}
                  value={gen.aliasEmail}
                  onChange={(e) => update({ aliasEmail: e.target.value })}
                  placeholder={t('loginForm.aliasEmailPlaceholder')}
                />
              ) : (
                <TextField
                  id={activeTab === 'alias' ? 'pn-alias-domain' : undefined}
                  size="sm"
                  type="text"
                  inputMode="url"
                  dir="ltr"
                  autoComplete="off"
                  {...NO_TEXT_ASSIST}
                  maxLength={USERNAME_ALIAS_MAX}
                  label={t('loginForm.aliasDomainLabel')}
                  icon={<GlobeSimple />}
                  hint={t('loginForm.aliasDomainHint')}
                  value={gen.aliasDomain}
                  onChange={(e) => update({ aliasDomain: e.target.value })}
                  placeholder={t('loginForm.aliasDomainPlaceholder')}
                />
              )}
            </div>

            {siteTag && (
              <Switch
                className={ROW_PAD}
                labelClassName={ROW_TITLE}
                label={t('loginForm.aliasUseSite', { site: siteTag })}
                checked={gen.aliasUseSite}
                onChange={(aliasUseSite) => update({ aliasUseSite })}
              />
            )}
            <Switch
              className={ROW_PAD}
              labelClassName={ROW_TITLE}
              label={t('loginForm.aliasRandom')}
              checked={gen.aliasRandom}
              onChange={(aliasRandom) => update({ aliasRandom })}
            />
          </div>,
        )}
      </div>

      {/* One row of two: Copy and Apply inside a form, Regenerate and Copy
          standalone; the primary is the one that takes the value away. Back
          belongs to the caller (the window's X, the sheet's arrow). While
          teasing nothing can be taken away, so the row is the Pro door. */}
      {teasing ? (
        <Button variant="upgrade" icon={<IconUpgrade size={15} />} onClick={onOpenUpgrade} className="mt-auto w-full">
          {t('loginForm.unlockPro')}
        </Button>
      ) : (
        <ButtonRow className="mt-auto">
          {!onGenerate && (
            <Button
              disabled={!hasPreview}
              icon={<ArrowsClockwise aria-hidden="true" style={spinStyle} className={`shrink-0 ${spinClass}`} />}
              onClick={regenerate}
            >
              {t('loginForm.regenerate')}
            </Button>
          )}
          <Button
            action={copied ? 'done' : 'copy'}
            variant={onGenerate ? 'secondary' : 'primary'}
            disabled={!hasPreview}
            onClick={() => (onCopy
              ? void onCopy(preview, { secret: !isIdentity }).then((ok) => setCopiedThere(ok))
              : copy(preview, 'generated', { secret: !isIdentity }))}
            className={copied ? '[&_svg]:text-success' : undefined}
          >
            {copied ? t('shell:vaultItem.copied') : t('common:actions.copy')}
          </Button>
          {onGenerate && (
            <Button action="apply" disabled={!hasPreview} onClick={() => onGenerate(preview, isIdentity ? 'username' : 'password')}>
              {t('shell:repeat.apply')}
            </Button>
          )}
        </ButtonRow>
      )}
    </div>
  );
}
