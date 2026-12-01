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
import { ArrowsClockwise, At, EnvelopeSimple, GlobeSimple, MinusCircle, Password, PlusCircle, Quotes, Shuffle, User, type Icon } from './icons';
import { HoverLabel, ProTip } from './HoverLabel';
import { useCopyToClipboard } from './clipboard';
import { proUnlocked } from './demo';
import { PasswordText } from './PasswordText';
import { isImeComposing } from './imeComposing';
// Leaf imports rather than the ./ui barrel: the browser extension imports this
// panel and packs only the modules it reaches into its Firefox source archive.
import { Button } from './ui/Button';
import { Checkbox } from './ui/Checkbox';
import { Callout } from './ui/feedback';
import { Select } from './ui/fields';
import { RangeSlider } from './ui/RangeSlider';
import { FIELD_CLASS } from './formFields';
import { IconUpgrade } from './proMark';
import { SETTINGS_TRACK, settingsChipClass, settingsSegClass } from './settingsUI';
import {
  EXACT_COUNT_MAX,
  PASSPHRASE_CAPITALIZE_MODES,
  PASSPHRASE_WORDS,
  PASSWORD_LENGTH,
  SEPARATORS,
  USERNAME_ALIAS_MAX,
  USERNAME_SEPARATORS,
  USERNAME_WORDS,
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
 * The password & username generator: one modal, three modes.
 *
 * The password mode builds from letters, exact counts of digits and
 * symbols; the passphrase mode draws words from the BIP-39 list the
 * recovery phrase already ships with (plus lazy-loaded BIP-39 lists for
 * other supported languages); the username mode builds either random
 * words or an email alias (+ plus address or catch-all domain) using
 * the synced base email/domain.
 *
 * The passphrase mode is Pro. The toggle stays visible to a free account
 * with the rocket on it, and a tap shows the teaser: a real passphrase
 * that regenerates, the controls dimmed behind one Pro door, and no Copy
 * or Apply. Password and Username are free on every account. The stored
 * password-gen mode stays password until Pro. The demo unlocks it
 * through `proUnlocked` like every other client-side gate.
 * Spec: docs/internal/pro-features.md (passphrase generator)
 * ──────────────────────────────────────────────────────────────── */

const generateSecret = (g: PwGen, list: readonly string[]) => generateFrom(g, list);
const generateUser = (g: PwGen, siteHint?: string) => generateUsername(usernameOptions(g), BIP39_WORDS, siteHint);

/** Shared glyphs for the three generator modes (tabs + modal/sheet header). */
export const GENERATOR_TAB_ICONS: Record<GeneratorTab, Icon> = {
  password: Password,
  passphrase: Quotes,
  username: User,
};

/** Translation key for the modal/sheet header title of each generator mode. */
export const GENERATOR_TAB_TITLES: Record<GeneratorTab, 'auth:loginForm.generatePassword' | 'auth:loginForm.generatePassphrase' | 'auth:loginForm.generateUsername'> = {
  password: 'auth:loginForm.generatePassword',
  passphrase: 'auth:loginForm.generatePassphrase',
  username: 'auth:loginForm.generateUsername',
};

export function initialGeneratorTab(initialMode: GeneratorTab | undefined, initial: PwGen, unlocked: boolean): GeneratorTab {
  if (initialMode === 'username') return 'username';
  if (initialMode === 'passphrase') return unlocked ? 'passphrase' : 'password';
  if (initialMode === 'password') return 'password';
  return unlocked ? initial.mode : 'password';
}

const LENGTH_PRESETS = [12, 16, 20, 32, 64, 128];
const WORD_PRESETS = [4, 8, 12, 16, 20];
const USERNAME_WORD_PRESETS = [1, 2, 3, 4];

/** A small round chip under a slider that jumps it to one value. */
function Preset({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`${settingsChipClass(active)} !rounded-full !px-2 !py-0.5 !text-meta tabular-nums`}
    >
      {children}
    </button>
  );
}

const ICON_BTN = 'rounded p-1 text-pn-muted hover:text-accent disabled:opacity-30 disabled:hover:text-pn-muted transition';
const LABEL = 'text-small text-pn-muted';

/**
 * A slider with a typed twin. The field keeps its own text while it is
 * being edited, so a value that passes through an out-of-range number on
 * the way to a valid one (typing 12 starts at 1) is not thrown out on the
 * first keystroke; the commit happens for every in-range value as it is
 * typed, and the blur snaps whatever is left to the nearest bound.
 */
function CountSlider({ label, value, min, max, onChange }: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const commitDraft = () => {
    if (draft === null) return;
    const n = Number.parseInt(draft, 10);
    onChange(Number.isFinite(n) ? clamp(n) : value);
    setDraft(null);
  };
  return (
    <div className="flex items-center gap-2">
      <label className={`${LABEL} w-14 shrink-0`}>{label}</label>
      <RangeSlider
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        className="flex-1 min-w-0"
      />
      {/* A text field with a numeric keyboard, the same as the PIN and card
          fields: a number input draws the platform's spin buttons, which
          look foreign in the app's field style, and the presets and the
          slider already do that job. */}
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        value={draft ?? value}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = Number.parseInt(e.target.value, 10);
          if (n >= min && n <= max) onChange(n);
        }}
        onBlur={commitDraft}
        onKeyDown={(e) => { if (e.key === 'Enter' && !isImeComposing(e)) commitDraft(); }}
        aria-label={label}
        className={`${FIELD_CLASS} !w-14 shrink-0 !text-small text-center tabular-nums !px-1.5 !py-1 !bg-surface-0`}
      />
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
    <div className="flex items-center justify-between rounded-md border border-divider px-1.5 py-0.5">
      <button type="button" onClick={() => onChange(value - 1)} disabled={value <= 0} aria-label={decreaseLabel} className={ICON_BTN}>
        <MinusCircle />
      </button>
      <span className="text-body tabular-nums" aria-live="polite">{value}</span>
      <button type="button" onClick={() => onChange(value + 1)} disabled={value >= max} aria-label={increaseLabel} className={ICON_BTN}>
        <PlusCircle />
      </button>
    </div>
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

function StrengthMeter({ bits }: { bits: number }) {
  const { t } = useTranslation('auth');
  const tier = strengthOf(bits);
  const names: Record<Strength, string> = {
    weak: t('loginForm.strengthWeak'),
    fair: t('loginForm.strengthFair'),
    strong: t('loginForm.strengthStrong'),
    veryStrong: t('loginForm.strengthVeryStrong'),
  };
  return (
    <div className="mt-1.5 flex items-center gap-2.5">
      <div className="flex-1 flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={`flex-1 h-1 rounded-full ${n <= TIER_SEGMENTS[tier] ? TIER_FILL[tier] : 'bg-pn/10'}`} />
        ))}
      </div>
      <span className={`text-meta tabular-nums whitespace-nowrap ${TIER_TEXT[tier]}`}>
        {names[tier]} · {t('loginForm.strengthBits', { count: Math.round(bits) })}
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
  /** Start on a specific tab (e.g. 'username' when opened from Username / email). */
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
  // A stored passphrase mode belongs to a Pro device; a free account opens
  // on the password tab unless asked for username, and stores nothing until it changes something.
  const [gen, setGen] = useState<PwGen>(() => (unlocked ? initial : { ...initial, mode: 'password' }));
  const [tab, setTab] = useState<GeneratorTab>(() => initialGeneratorTab(initialMode, initial, unlocked));
  useEffect(() => {
    onTabChange?.(tab);
  }, [tab]);
  // A free account's look at the passphrase mode: shown, never stored.
  const [teasing, setTeasing] = useState(false);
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
  const makeFor = (nextTab: GeneratorTab, nextGen: PwGen, list: readonly string[] = wordListRef.current) =>
    nextTab === 'username'
      ? generateUser(nextGen, siteHint)
      : generateSecret(nextTab === 'passphrase' ? { ...nextGen, mode: 'passphrase' } : { ...nextGen, mode: 'password' }, list);
  const [preview, setPreview] = useState(() => makeFor(tab, gen));
  // Counts the regenerates: a new key on the arrows and the preview text
  // restarts their turn and pop.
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

  const username = !teasing && tab === 'username';
  const passphrase = teasing || tab === 'passphrase';
  const bits = useMemo(
    () => (passphrase ? passphraseBits(passphraseOptions(shown), wordList.length) : passwordBits(passwordOptions(shown))),
    [shown, passphrase, wordList.length],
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
    setPreview(generateUser(gen, siteHint));
  };
  const turnClass = turnKey > 0 ? ' pn-turn' : '';
  const hasPreview = preview.length > 0;
  const segBtn = (on: boolean) =>
    `${settingsSegClass(on, true)} !px-2 min-w-0 leading-tight text-center inline-flex items-center justify-center gap-1`;

  const capLabel: Record<PassphraseCapitalize, string> = {
    none: t('shell:alerts.none'),
    one: t('loginForm.capitalizeOne'),
    all: t('loginForm.capitalizeAll'),
  };

  // The passphrase controls, live for Pro and dimmed behind the door for the teaser.
  const passphraseControls = (
    <>
      <div className="space-y-1">
        <CountSlider
          label={t('loginForm.wordsLabel')}
          value={gen.words}
          min={PASSPHRASE_WORDS.min}
          max={PASSPHRASE_WORDS.max}
          onChange={(words) => update({ words })}
        />
        <div className="flex gap-1.5 ps-16">
          {WORD_PRESETS.map((n) => (
            <Preset key={n} active={gen.words === n} onClick={() => update({ words: n })}>{n}</Preset>
          ))}
        </div>
      </div>

      <div>
        <p className={`${LABEL} mb-1`}>{t('loginForm.separatorLabel')}</p>
        <div role="group" aria-label={t('loginForm.separatorLabel')} className={SETTINGS_TRACK}>
          {SEPARATORS.map((sep) => (
            <button
              key={sep}
              type="button"
              aria-pressed={gen.separator === sep}
              aria-label={sep === ' ' ? t('loginForm.separatorSpace') : undefined}
              onClick={() => update({ separator: sep })}
              className={`${settingsSegClass(gen.separator === sep, true)} inline-flex items-center justify-center`}
            >
              {sep === ' ' ? t('loginForm.separatorSpace') : <span className="font-mono">{sep}</span>}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className={`${LABEL} mb-1`}>{t('loginForm.capitalizeLabel')}</p>
        <div role="group" aria-label={t('loginForm.capitalizeLabel')} className={`${SETTINGS_TRACK} items-stretch`}>
          {PASSPHRASE_CAPITALIZE_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={gen.passphraseCapitalize === mode}
              onClick={() => update({ passphraseCapitalize: mode, capitalize: mode !== 'none' })}
              className={segBtn(gen.passphraseCapitalize === mode)}
            >
              {capLabel[mode]}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className={`${LABEL} mb-1`}>{t('loginForm.digitsLabel')}</p>
          <Stepper
            value={gen.passphraseNumbers}
            max={EXACT_COUNT_MAX}
            onChange={(n) => update({ passphraseNumbers: n, addNumber: n > 0 })}
            decreaseLabel={t('loginForm.decrease')}
            increaseLabel={t('loginForm.increase')}
          />
        </div>
        <div>
          <p className={`${LABEL} mb-1`}>{t('loginForm.symbolsLabel')}</p>
          <Stepper
            value={gen.passphraseSymbols}
            max={EXACT_COUNT_MAX}
            onChange={(n) => update({ passphraseSymbols: n, addSymbol: n > 0 })}
            decreaseLabel={t('loginForm.decrease')}
            increaseLabel={t('loginForm.increase')}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 items-center">
        <label htmlFor="pn-passphrase-lang" className={LABEL}>{t('loginForm.wordLanguageLabel')}</label>
        <Select
          id="pn-passphrase-lang"
          size="sm"
          value={gen.passphraseLanguage}
          onChange={(e) => update({ passphraseLanguage: e.target.value as PassphraseWordlistLang })}
          className="w-full"
        >
          <option value="auto">
            {t('loginForm.wordLanguageApp', { language: BIP39_WORDLIST_LABELS[appWordlistLang ?? 'en'] })}
          </option>
          {BIP39_WORDLIST_LANGS.map((lang) => (
            <option key={lang} value={lang}>{BIP39_WORDLIST_LABELS[lang]}</option>
          ))}
        </Select>
      </div>
    </>
  );

  const previewBox = (
    <div className="bg-surface-0 rounded px-3 py-2">
      <div className="flex items-center gap-2">
        {hasPreview ? (
          <div className={`flex-1 min-w-0 ${username ? '' : 'h-[3.25rem] overflow-y-auto'}`}>
            <div key={turnKey} dir="ltr" className={`min-h-full flex items-center font-mono text-title leading-snug select-all ${passphrase ? 'break-words' : 'break-all'}${turnKey > 0 ? ' pn-pop' : ''}`} /* rtl-ok: a secret is a code, never reordered */>
              <span className="min-w-0">{username ? preview : <PasswordText value={preview} />}</span>
            </div>
          </div>
        ) : (
          <div className={`flex-1 min-w-0 text-small text-pn-muted ${username ? '' : 'h-[3.25rem] flex items-center'}`}>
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
            className="group shrink-0 -me-1 inline-flex items-center justify-center w-8 h-8 rounded-md border border-divider bg-surface-2 text-pn-muted hover:text-accent hover:border-accent disabled:opacity-40 disabled:pointer-events-none transition"
          >
            {/* A half turn on hover like the storage refresh; a click adds
                one full turn, and the animation wins over the hover
                transform while it runs. */}
            <ArrowsClockwise key={turnKey} className={`transition-transform duration-300 group-hover:rotate-180${turnClass}`} />
          </button>
        </HoverLabel>
      </div>
      {!username && <StrengthMeter bits={bits} />}
    </div>
  );

  return (
    <div className="p-3 flex flex-col gap-2.5 min-h-[28.5rem]">
      <div role="group" aria-label={t('auth:loginForm.generatePassword')} className={`${SETTINGS_TRACK} items-stretch`}>
        <button
          type="button"
          aria-pressed={!passphrase && !username}
          onClick={selectPassword}
          className={segBtn(!passphrase && !username)}
        >
          <Password aria-hidden="true" className="shrink-0" />
          <span className="truncate">{t('auth:loginForm.passwordLabel')}</span>
        </button>
        <ProTip pro={!isPro} position="below" className="flex flex-1 min-w-0">
          <button
            type="button"
            aria-pressed={passphrase}
            onClick={selectPassphrase}
            className={segBtn(passphrase)}
          >
            <Quotes aria-hidden="true" className="shrink-0" />
            <span className="truncate">{t('security:modal.tabPhraseShort')}</span>
            {!isPro && <IconUpgrade size={12} />}
          </button>
        </ProTip>
        <button
          type="button"
          aria-pressed={username}
          onClick={selectUsername}
          className={segBtn(username)}
        >
          <User aria-hidden="true" className="shrink-0" />
          <span className="truncate">{t('loginForm.modeUsername')}</span>
        </button>
      </div>

      {!username && previewBox}

      {username ? (
        <>
          <div role="group" aria-label={t('loginForm.modeUsername')} className={`${SETTINGS_TRACK} items-stretch`}>
            <button
              type="button"
              aria-pressed={gen.usernameKind === 'words'}
              onClick={() => update({ usernameKind: 'words' })}
              className={segBtn(gen.usernameKind === 'words')}
            >
              <Shuffle aria-hidden="true" className="shrink-0" />
              <span className="truncate">{t('loginForm.usernameWords')}</span>
            </button>
            <button
              type="button"
              aria-pressed={gen.usernameKind === 'alias'}
              onClick={() => update({ usernameKind: 'alias' })}
              className={segBtn(gen.usernameKind === 'alias')}
            >
              <EnvelopeSimple aria-hidden="true" className="shrink-0" />
              <span className="truncate">{t('loginForm.usernameAlias')}</span>
            </button>
          </div>

          {gen.usernameKind === 'words' ? (
            <>
              {previewBox}
              <div className="space-y-1.5">
                <CountSlider
                  label={t('loginForm.wordsLabel')}
                  value={gen.usernameWords}
                  min={USERNAME_WORDS.min}
                  max={USERNAME_WORDS.max}
                  onChange={(usernameWords) => update({ usernameWords })}
                />
                <div className="flex gap-1.5 ps-16">
                  {USERNAME_WORD_PRESETS.map((n) => (
                    <Preset key={n} active={gen.usernameWords === n} onClick={() => update({ usernameWords: n })}>{n}</Preset>
                  ))}
                </div>
              </div>

              <div>
                <p className={`${LABEL} mb-1`}>{t('loginForm.separatorLabel')}</p>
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

              <div>
                <p className={`${LABEL} mb-1`}>{t('loginForm.optionsLabel')}</p>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                  {([
                    ['usernameCapitalize', t('loginForm.capitalizeWords')],
                    ['usernameNumber', t('loginForm.addNumber')],
                    ['usernameSymbol', t('loginForm.addSymbol')],
                  ] as const).map(([key, label]) => (
                    <Checkbox
                      key={key}
                      checked={gen[key]}
                      onChange={(e) => update({ [key]: e.target.checked })}
                      label={label}
                    />
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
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

              {gen.aliasStyle === 'plus' ? (
                <div>
                  <label htmlFor="pn-alias-email" className={`${LABEL} block mb-1`}>{t('loginForm.aliasEmailLabel')}</label>
                  <input
                    id="pn-alias-email"
                    type="email"
                    inputMode="email"
                    dir="ltr"
                    autoComplete="off"
                    {...NO_TEXT_ASSIST}
                    maxLength={USERNAME_ALIAS_MAX}
                    value={gen.aliasEmail}
                    onChange={(e) => update({ aliasEmail: e.target.value })}
                    placeholder={t('loginForm.aliasEmailPlaceholder')}
                    className={`${FIELD_CLASS} !bg-surface-0`}
                  />
                  <p className="mt-1 text-meta text-pn-muted">{t('loginForm.aliasEmailHint')}</p>
                </div>
              ) : (
                <div>
                  <label htmlFor="pn-alias-domain" className={`${LABEL} block mb-1`}>{t('loginForm.aliasDomainLabel')}</label>
                  <input
                    id="pn-alias-domain"
                    type="text"
                    inputMode="url"
                    dir="ltr"
                    autoComplete="off"
                    {...NO_TEXT_ASSIST}
                    maxLength={USERNAME_ALIAS_MAX}
                    value={gen.aliasDomain}
                    onChange={(e) => update({ aliasDomain: e.target.value })}
                    placeholder={t('loginForm.aliasDomainPlaceholder')}
                    className={`${FIELD_CLASS} !bg-surface-0`}
                  />
                  <p className="mt-1 text-meta text-pn-muted">{t('loginForm.aliasDomainHint')}</p>
                </div>
              )}

              <Checkbox
                checked={gen.aliasRandom}
                onChange={(e) => update({ aliasRandom: e.target.checked })}
                label={t('loginForm.aliasRandom')}
              />

              {previewBox}
            </>
          )}
        </>
      ) : passphrase ? (
        <>
          {/* Teasing: the controls stay in view, dimmed and inert, under one
              door that opens the upgrade (UI card rule 4: a Pro control is
              never disabled, it opens the door). */}
          {teasing ? (
            <div className="relative">
              <div className="space-y-3 opacity-50" aria-hidden="true" inert>
                {passphraseControls}
              </div>
              <button type="button" onClick={onOpenUpgrade} aria-label={t('loginForm.unlockPro')} className="absolute inset-0 rounded-md cursor-pointer" />
            </div>
          ) : (
            passphraseControls
          )}
          {teasing && (
            <Callout tone="info" title={t('loginForm.passphraseProTitle')}>{t('loginForm.passphraseProBody')}</Callout>
          )}
        </>
      ) : (
        <>
          <div className="space-y-1.5">
            <CountSlider
              label={t('loginForm.lengthLabel')}
              value={gen.length}
              min={PASSWORD_LENGTH.min}
              max={PASSWORD_LENGTH.max}
              onChange={(length) => update({ length })}
            />
            <div className="flex gap-1.5 ps-16">
              {LENGTH_PRESETS.map((n) => (
                <Preset key={n} active={gen.length === n} onClick={() => update({ length: n })}>{n}</Preset>
              ))}
            </div>
          </div>

          <div>
            <p className={`${LABEL} mb-1`}>{t('loginForm.lettersLabel')}</p>
            <div className="flex gap-1.5">
              {/* One letter set always stays on: the fill pool is letters,
                  and a pool with nothing in it has nothing to draw. */}
              <button
                type="button"
                aria-pressed={gen.lowercase}
                onClick={() => { if (gen.uppercase) update({ lowercase: !gen.lowercase }); }}
                className={`${settingsChipClass(gen.lowercase)} flex-1 min-w-0 justify-center font-mono`}
              >
                a-z
              </button>
              <button
                type="button"
                aria-pressed={gen.uppercase}
                onClick={() => { if (gen.lowercase) update({ uppercase: !gen.uppercase }); }}
                className={`${settingsChipClass(gen.uppercase)} flex-1 min-w-0 justify-center font-mono`}
              >
                A-Z
              </button>
            </div>
            <p className="mt-1 text-meta text-pn-muted">{t('loginForm.lettersHint')}</p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className={`${LABEL} mb-1`}>{t('loginForm.digitsLabel')}</p>
              <Stepper
                value={digits}
                max={EXACT_COUNT_MAX}
                onChange={(n) => update({ numbers: n > 0, exactNumbers: n })}
                decreaseLabel={t('loginForm.decrease')}
                increaseLabel={t('loginForm.increase')}
              />
            </div>
            <div>
              <p className={`${LABEL} mb-1`}>{t('loginForm.symbolsLabel')}</p>
              <Stepper
                value={symbols}
                max={EXACT_COUNT_MAX}
                onChange={(n) => update({ symbols: n > 0, exactSymbols: n })}
                decreaseLabel={t('loginForm.decrease')}
                increaseLabel={t('loginForm.increase')}
              />
            </div>
          </div>
          <p className="text-meta text-pn-muted -mt-1.5">{t('loginForm.ambiguousHint')}</p>
        </>
      )}

      {/* One row of two: Copy and Apply inside a form, Regenerate and Copy
          standalone; the primary is the one that takes the value away. Back
          belongs to the caller (the window's X, the sheet's arrow). While
          teasing nothing can be taken away, so the row is the Pro door. */}
      {teasing ? (
        <Button variant="upgrade" icon={<IconUpgrade size={15} />} onClick={onOpenUpgrade} className="mt-auto w-full">
          {t('loginForm.unlockPro')}
        </Button>
      ) : (
        <div className="mt-auto grid grid-cols-2 gap-2">
          {!onGenerate && (
            /* The glyph is the regenerate action's own, passed by hand so a
               new key can restart its turn. */
            <Button
              disabled={!hasPreview}
              icon={<ArrowsClockwise key={turnKey} aria-hidden="true" className={`shrink-0${turnClass}`} />}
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
              ? void onCopy(preview, { secret: !username }).then((ok) => setCopiedThere(ok))
              : copy(preview, 'generated', { secret: !username }))}
            className={copied ? '[&_svg]:text-success' : undefined}
          >
            {copied ? t('shell:vaultItem.copied') : t('common:actions.copy')}
          </Button>
          {onGenerate && (
            <Button action="apply" disabled={!hasPreview} onClick={() => onGenerate(preview, username ? 'username' : 'password')}>
              {t('shell:repeat.apply')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
