import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { ConfirmModal } from './ConfirmModal';
import { HelpChip } from './HelpChip';
import { openExternal } from './openExternal';
import { isDemoMode, proUnlocked } from './demo';
import type { UserSettings } from './userSettings';
import type { LeakResults } from './userSettingsShape';
import { DetailGroup, DetailRow } from './detailPane';
import { ArrowSquareOut, CaretDown, ShieldCheck } from './icons';
import { intlLocale } from './languages';
import { liveAccount, signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';
import { leakResultOf, pwnedCount, recordLeakCheck } from './passwordLeaks';
import { formatInstant, formatRelative } from './intlFormat';
import { IconUpgrade } from './proMark';
import { ReusedLoginsContext } from './reusedLogins';
import { LinkedLoginButton } from './vaultItem/viewParts';
import { ATTACKS, subscribeWeakLogins, weakLoginsVersion, type Attack, type CrackTime, type PartKind, type PasswordPart, type PasswordRating, type StrengthTip, type StrengthWarning } from './passwordStrength';
import { TIER_FILL, TIER_SEGMENTS, TIER_TEXT, usePasswordRating, useStrengthNames } from './PasswordStrengthLine';
import { Button, Checkbox, Switch } from './ui';

/* A login's password strength in view mode, everything zxcvbn-ts says about
 * it: the line under the password (the tier and the time to crack it), and
 * the Password strength section below the fields (why, how to fix it, what it
 * is made of, the time to crack it in each attack case, the guesses, and the
 * leak check). */

/** The words for each reason, tip and part, as literal keys. */
const WARNING_KEYS: Record<StrengthWarning, string> = {
  straightRow: 'loginForm.strengthWarning.straightRow',
  keyPattern: 'loginForm.strengthWarning.keyPattern',
  simpleRepeat: 'loginForm.strengthWarning.simpleRepeat',
  extendedRepeat: 'loginForm.strengthWarning.extendedRepeat',
  sequences: 'loginForm.strengthWarning.sequences',
  recentYears: 'loginForm.strengthWarning.recentYears',
  dates: 'loginForm.strengthWarning.dates',
  topTen: 'loginForm.strengthWarning.topTen',
  topHundred: 'loginForm.strengthWarning.topHundred',
  common: 'loginForm.strengthWarning.common',
  similarToCommon: 'loginForm.strengthWarning.similarToCommon',
  wordByItself: 'loginForm.strengthWarning.wordByItself',
  namesByThemselves: 'loginForm.strengthWarning.namesByThemselves',
  commonNames: 'loginForm.strengthWarning.commonNames',
  userInputs: 'loginForm.strengthWarning.userInputs',
};
const TIP_KEYS: Record<StrengthTip, string> = {
  l33t: 'loginForm.strengthTip.l33t',
  reverseWords: 'loginForm.strengthTip.reverseWords',
  allUppercase: 'loginForm.strengthTip.allUppercase',
  capitalization: 'loginForm.strengthTip.capitalization',
  dates: 'loginForm.strengthTip.dates',
  recentYears: 'loginForm.strengthTip.recentYears',
  associatedYears: 'loginForm.strengthTip.associatedYears',
  sequences: 'loginForm.strengthTip.sequences',
  repeated: 'loginForm.strengthTip.repeated',
  longerKeyboardPattern: 'loginForm.strengthTip.longerKeyboardPattern',
  anotherWord: 'loginForm.strengthTip.anotherWord',
  useWords: 'loginForm.strengthTip.useWords',
  noNeed: 'loginForm.strengthTip.noNeed',
};
const PART_KEYS: Record<PartKind, string> = {
  commonPassword: 'loginForm.partCommonPassword',
  word: 'loginForm.partWord',
  yours: 'loginForm.partYours',
  keyboard: 'loginForm.partKeyboard',
  repeat: 'loginForm.partRepeat',
  sequence: 'loginForm.partSequence',
  recentYear: 'loginForm.partRecentYear',
  date: 'notes:noteRow.date',
  random: 'loginForm.partRandom',
  separator: 'loginForm.separatorLabel',
  words: 'loginForm.partWords',
};
const ATTACK_KEYS: Record<Attack, string> = {
  onlineThrottled: 'loginForm.attackOnlineThrottled',
  online: 'loginForm.attackOnline',
  offlineSlow: 'loginForm.attackOfflineSlow',
  offlineFast: 'loginForm.attackOfflineFast',
};

/** A part's tint: what gives a password away first in the danger tone. */
const PART_TINT: Record<PartKind, string> = {
  commonPassword: 'bg-danger/15',
  yours: 'bg-danger/15',
  word: 'bg-warning/15',
  keyboard: 'bg-warning/15',
  repeat: 'bg-warning/15',
  sequence: 'bg-warning/15',
  recentYear: 'bg-warning/15',
  date: 'bg-warning/15',
  words: 'bg-warning/15',
  random: 'bg-pn/5',
  separator: 'bg-pn/5',
};

const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹';

/** A span of time in the reader's language: "54 minutes", "Instantly". */
function useTimeText(time: CrackTime): string {
  const { t } = useTranslation('auth');
  if (time.unit === 'instant') return t('loginForm.timeInstant');
  if (time.unit === 'centuries') return t('loginForm.timeCenturies');
  return new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: time.unit, unitDisplay: 'long' }).format(time.count);
}

/** "Could be cracked in 54 minutes", for the line under the password. */
function useCrackSentence(time: CrackTime): string {
  const { t } = useTranslation('auth');
  const span = useTimeText(time);
  if (time.unit === 'instant') return t('loginForm.crackTimeInstant');
  if (time.unit === 'centuries') return t('loginForm.crackTimeCenturies');
  return t('loginForm.crackTime', { time: span });
}

/** The line under a login's masked password in view mode: the four
 *  segments, the tier and the time to crack it. */
export function LoginStrength({ password, username, url }: { password: string; username: string; url: string }) {
  const rating = usePasswordRating(password, username, url);
  return rating ? <RatingLine rating={rating} /> : null;
}

function RatingLine({ rating: { strength, crackTime } }: { rating: PasswordRating }) {
  const names = useStrengthNames();
  const crack = useCrackSentence(crackTime);
  return (
    <span className="mt-1.5 flex flex-col gap-0.5 text-meta" dir="auto">
      <span className="flex items-center gap-x-2">
        <span aria-hidden="true" className="flex w-16 shrink-0 gap-0.5">
          {[1, 2, 3, 4].map((n) => (
            <span key={n} className={`flex-1 h-1 rounded-full ${n <= TIER_SEGMENTS[strength] ? TIER_FILL[strength] : 'bg-pn/10'}`} />
          ))}
        </span>
        <span className={`font-medium ${TIER_TEXT[strength]}`}>{names[strength]}</span>
      </span>
      <span className="text-pn-muted">{crack}</span>
    </span>
  );
}

/* Remember an explicit choice across the form and view on this device (#1295). */
const HEALTH_FOLDED_KEY = 'privacynotes.passwordHealthFolded';
function readHealthFolded(): boolean {
  try { return localStorage.getItem(HEALTH_FOLDED_KEY) !== '0'; } catch { return true; }
}
function writeHealthFolded(folded: boolean): void {
  try {
    localStorage.setItem(HEALTH_FOLDED_KEY, folded ? '1' : '0');
  } catch { /* private mode: the fold lasts until the view closes */ }
}

/** The Password strength section of a login in view mode. `revealed`
 *  (the eye, or the peek key) lets the parts show the password's own text. */
export function PasswordHealth({ password, username, url, revealed, note }: { password: string; username: string; url: string; revealed: boolean; note?: { id: string; updatedAt: string } }) {
  const { t } = useTranslation('auth');
  const rating = usePasswordRating(password, username, url);
  const [open, setOpen] = useState(() => !readHealthFolded());
  if (!rating) return null;
  const weak = rating.strength === 'weak' || rating.strength === 'fair';
  const fold = { open, onOpenChange: (next: boolean) => { setOpen(next); writeHealthFolded(!next); } };
  return (
    <DetailGroup heading={t('loginForm.healthHeading')} fold={fold}>
      {weak && rating.warning && (
        <DetailRow label={t('loginForm.healthWhy')}>
          <span className={TIER_TEXT[rating.strength]}>{t(WARNING_KEYS[rating.warning])}</span>
        </DetailRow>
      )}
      {rating.tips.length > 0 && (
        <DetailRow label={t('loginForm.healthTips')} multiline>
          <ul className="flex flex-col gap-0.5">
            {rating.tips.map((tip) => <li key={tip}>{t(TIP_KEYS[tip])}</li>)}
          </ul>
        </DetailRow>
      )}
      <DetailRow label={t('loginForm.healthParts')} multiline>
        <span className="flex flex-wrap gap-x-3 gap-y-2">
          {rating.parts.map((part) => <Part key={`${part.start}-${part.end}`} part={part} text={revealed ? password.slice(part.start, part.end) : null} />)}
        </span>
      </DetailRow>
      <DetailRow label={t('loginForm.healthCrack')} multiline>
        <span className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 text-small">
          {ATTACKS.map((a) => <AttackRow key={a} attack={a} time={rating.attacks[a]} />)}
        </span>
      </DetailRow>
      <DetailRow label={t('loginForm.healthGuesses')}>
        <Guesses log10={rating.guessesLog10} />
      </DetailRow>
      {!isDemoMode() && <LeaksRow password={password} note={note} />}
    </DetailGroup>
  );
}

const REUSE_PAGE = 20;

export function ReusedLogins({ note, openNote }: { note: { id: string; updatedAt: string }; openNote: (id: string) => void }) {
  const { t } = useTranslation('auth');
  const matches = useContext(ReusedLoginsContext);
  const { id, updatedAt } = note;
  const others = useMemo(() => matches({ id, updatedAt }), [matches, id, updatedAt]);
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(REUSE_PAGE);
  if (!others.length) return null;
  return (
    <DetailGroup heading={t('loginForm.reusedBy', { count: others.length })} fold={{ open, onOpenChange: setOpen }}>
      {open && others.slice(0, limit).map((login) => (
        <LinkedLoginButton key={login.id} login={login} openNote={openNote} />
      ))}
      {others.length > limit && (
        <Button variant="secondary" icon={<CaretDown />} className="w-full" onClick={() => setLimit(limit + REUSE_PAGE)}>
          {t('notes:graph.showMoreRows', { count: Math.min(REUSE_PAGE, others.length - limit) })}
        </Button>
      )}
    </DetailGroup>
  );
}

/** One part: its text while the password shows, and what zxcvbn took it for. */
function Part({ part, text }: { part: PasswordPart; text: string | null }) {
  const { t } = useTranslation('auth');
  const caption = [
    t(PART_KEYS[part.kind], { rank: part.rank }),
    part.reversed ? t('loginForm.partReversed') : '',
    part.swaps?.length ? t('loginForm.partSwaps', { swaps: part.swaps.join(' ') }) : '',
  ].filter(Boolean).join(' · ');
  return (
    <span className="inline-flex flex-col items-start gap-0.5 min-w-0">
      {text !== null && (
        <span dir="ltr" className={`font-mono rounded px-1.5 text-pn break-all ${PART_TINT[part.kind]}`} /* rtl-ok: a secret is a code, never reordered */>{text}</span>
      )}
      <span className={`text-meta ${text === null ? `rounded px-1.5 ${PART_TINT[part.kind]} text-pn` : 'text-pn-muted'}`}>{caption}</span>
    </span>
  );
}

function AttackRow({ attack, time }: { attack: Attack; time: CrackTime }) {
  const { t } = useTranslation('auth');
  const span = useTimeText(time);
  return (
    <>
      <span className="text-pn-muted min-w-0">{t(ATTACK_KEYS[attack])}</span>
      <span className="text-pn font-medium text-end tabular-nums">{span}</span>
    </>
  );
}

/** "About 32 million", or "About 10³¹" past what words say well. */
function Guesses({ log10 }: { log10: number }) {
  const { t } = useTranslation('auth');
  const count = log10 < 15
    ? new Intl.NumberFormat(intlLocale(), { notation: 'compact', compactDisplay: 'long', maximumFractionDigits: 0 }).format(10 ** log10)
    : `10${String(Math.round(log10)).split('').map((d) => SUPERSCRIPT[Number(d)]).join('')}`;
  return <span className="tabular-nums">{t('loginForm.guessesAbout', { count })}</span>;
}

type Leak = { state: 'idle' } | { state: 'asking' } | { state: 'checking' } | { state: 'done'; count: number } | { state: 'failed' };

/** The leak check is Pro: without `pro` the window is a teaser that opens
 *  the upgrade window. `ask` is `confirmLeakCheck` ("Don't ask again" calls
 *  `stopAsking`), `enabled` is `leakChecks` (the Leaks row's switch calls
 *  `setEnabled`). Given by the Vault item's pane; without one it is locked. */
export const LeakCheckAsk = createContext<{ pro: boolean; onUpgrade?: () => void; ask: boolean; stopAsking?: () => void; save?: (r: LeakResults) => void; enabled: boolean; setEnabled?: (on: boolean) => void }>({ pro: false, ask: true, enabled: true });

/** The `LeakCheckAsk` value, for the Vault item pane and the Vault list. */
export function leakCheckAskValue({ isPro, pubkey }: { isPro: boolean; pubkey: string }, settings: UserSettings, mutateSettings: (f: (prev: UserSettings) => UserSettings, since?: SignInStamp) => void, setShowUpgrade: (next: { trigger: 'leakCheck' }) => void) {
  const since = { ...signInStamp(), stillCurrent: () => liveAccount() === pubkey };
  return {
    pro: proUnlocked(isPro),
    onUpgrade: () => setShowUpgrade({ trigger: 'leakCheck' }),
    ask: settings.confirmLeakCheck,
    stopAsking: () => mutateSettings((prev) => ({ ...prev, confirmLeakCheck: false })),
    save: (leakResults: LeakResults) => {
      if (!signedOutSince(since)) mutateSettings((prev) => prev.leakChecks ? { ...prev, leakResults } : prev, since);
    },
    enabled: settings.leakChecks,
    setEnabled: (leakChecks: boolean) => mutateSettings((prev) => ({ ...prev, leakChecks })),
  };
}

/** The Pro rocket, as the confirm button's glyph for a free account. */
export function RocketGlyph() {
  return <IconUpgrade size={16} />;
}

const HIBP = 'https://haveibeenpwned.com';

/** haveibeenpwned.com, opened outside the app, with the mark that says so.
 *  It writes its own text: a domain is never translated, and Trans does not
 *  hand a component the text between its tags. */
function HibpLink() {
  return (
    <a
      href={HIBP}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => { e.preventDefault(); openExternal(HIBP); }}
      className="inline-flex items-center gap-0.5 whitespace-nowrap text-accent hover:underline"
    >
      haveibeenpwned.com
      <ArrowSquareOut aria-hidden="true" />
    </a>
  );
}

/** What a check sends, in one sentence for one login or for `count` of them. */
function LeakCheckWhat({ count }: { count: number }) {
  return (
    <Trans
      i18nKey={count === 1 ? 'auth:loginForm.leakWhatOne' : 'auth:loginForm.leakWhatAll'}
      count={count}
      values={{ count }}
      components={{ link: <HibpLink /> }}
    />
  );
}

/** The window before a leak check, like the Trash's: what is sent, the help
 *  answer, and "Don't ask again". `count` is 1 for a login, more for all. */
export function LeakCheckConfirm({ count, onConfirm, onClose }: { count: number; onConfirm: () => void; onClose: () => void }) {
  const { t } = useTranslation('auth');
  const { pro, onUpgrade, stopAsking } = useContext(LeakCheckAsk);
  const [skip, setSkip] = useState(false);
  return (
    <ConfirmModal
      title={count === 1 ? t('loginForm.leakCheck') : t('loginForm.leakCheckAllRow')}
      confirmLabel={count === 1 ? t('loginForm.leakCheck') : t('loginForm.leakCheckAll', { count })}
      variant="info"
      titleIcon={ShieldCheck}
      confirmIcon={pro ? ShieldCheck : RocketGlyph}
      enterConfirms
      onConfirm={() => {
        if (!pro) { onUpgrade?.(); return; }
        if (skip) stopAsking?.();
        onConfirm();
      }}
      onClose={onClose}
    >
      <LeakCheckWhat count={count} />
      <HelpChip surface="leakCheck" className="mt-3" />
      {pro && stopAsking && (
        <Checkbox
          label={t('notes:bulkTrash.dontAskAgain')}
          checked={skip}
          onChange={(e) => setSkip(e.target.checked)}
          className="mt-4 !text-pn-muted"
        />
      )}
    </ConfirmModal>
  );
}

/** Keep the synced switch with its label and the per-login action in the value column. */
function LeaksRow({ password, note }: { password: string; note?: { id: string; updatedAt: string } }) {
  const { t } = useTranslation('auth');
  const { enabled, setEnabled } = useContext(LeakCheckAsk);
  const label = setEnabled ? (
    <Switch
      label={t('loginForm.leakChecksLabel')}
      labelClassName="text-small"
      className="!gap-2 @min-[24rem]/row:min-h-8"
      checked={enabled}
      onChange={setEnabled}
    />
  ) : t('loginForm.healthLeaks');
  return (
    <DetailRow label={label} multiline>
      <HelpChip surface="leakCheck" className="justify-center mb-1 @min-[24rem]/row:min-h-9" />
      {enabled ? <LeakCheck password={password} note={note} /> : (
        <span className="text-small text-pn-muted">{t('loginForm.leakChecksOff')}</span>
      )}
    </DetailRow>
  );
}

/** Check for leaks (Pro): one Pwned Passwords range lookup, only on a press,
 *  after the window that says what is sent unless "Don't ask again" was
 *  ticked. A free account always gets the window, as the Pro teaser. A saved
 *  login shows its last result (its own check or Check all) with when it
 *  ran, and a Check again button. */
function LeakCheck({ password, note }: { password: string; note?: { id: string; updatedAt: string } }) {
  const { t } = useTranslation('auth');
  const { pro, ask, save } = useContext(LeakCheckAsk);
  const [leak, setLeak] = useState<Leak>({ state: 'idle' });
  const version = useSyncExternalStore(subscribeWeakLogins, weakLoginsVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- version: results land later
  const stored = useMemo(() => (note ? leakResultOf(note) : null), [note?.id, note?.updatedAt, version]);
  useEffect(() => setLeak({ state: 'idle' }), [password, note?.id]);
  // What the field holds now: an answer that lands after the password or the
  // login changed is about another password, so it never shows here.
  const shown = useRef({ password, id: note?.id });
  shown.current = { password, id: note?.id };
  const check = () => {
    setLeak({ state: 'checking' });
    const since = signInStamp();
    const asked = { password, note };
    const current = () => shown.current.password === asked.password && shown.current.id === asked.note?.id;
    pwnedCount(password).then(
      (count) => {
        // A saved login's result is kept for the version that was checked.
        if (signedOutSince(since)) return;
        const saved = asked.note ? recordLeakCheck(asked.note, count) : null;
        if (saved) save?.(saved);
        if (current()) setLeak(asked.note ? { state: 'idle' } : { state: 'done', count });
      },
      () => { if (current()) setLeak({ state: 'failed' }); },
    );
  };
  const result = leak.state === 'done' ? { count: leak.count, on: null } : stored;
  const ask1 = () => (ask || !pro ? setLeak({ state: 'asking' }) : check());
  return (
    <span className="flex flex-col items-start gap-1.5">
      <span className="text-meta text-pn-muted"><LeakCheckWhat count={1} /></span>
      {result && (
        <span className={result.count > 0 ? 'text-danger font-medium' : 'text-success font-medium'}>
          {result.count > 0 ? t('auth:loginForm.leakFound', { count: result.count, times: new Intl.NumberFormat(intlLocale()).format(result.count) }) : t('auth:loginForm.leakNone')}
        </span>
      )}
      {result?.on && (
        <span className="text-meta text-pn-muted" title={formatInstant(result.on, 'dateTime')}>{t('auth:loginForm.leakCheckedWhen', { when: formatRelative(result.on) })}</span>
      )}
      {(!result || note) && (
        <Button icon={<ShieldCheck aria-hidden="true" />} onClick={ask1} disabled={leak.state === 'checking'}>
          {leak.state === 'checking' ? t('auth:loginForm.leakChecking') : result ? t('auth:loginForm.leakCheckAgain') : t('auth:loginForm.leakCheck')}
        </Button>
      )}
      {leak.state === 'failed' && <span className="text-meta text-danger">{t('auth:loginForm.leakFailed')}</span>}
      {/* The window closes after its confirm too: only a cancel goes back to idle. */}
      {leak.state === 'asking' && <LeakCheckConfirm count={1} onConfirm={check} onClose={() => setLeak((l) => (l.state === 'asking' ? { state: 'idle' } : l))} />}
    </span>
  );
}
