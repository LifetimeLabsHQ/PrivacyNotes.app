import { useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CaretDown, Check, SignIn, X } from './icons';
import { HoverLabel } from './HoverLabel';
import { RowChip } from './ui/RowChip';
import { ProviderLogo, ProviderName } from './ProviderName';
import { FieldLabel } from './formFields';
import { isImeComposing } from './imeComposing';
import { ListSearchInput } from './ListSearchInput';
import { SectionEyebrow, SETTINGS_TRACK, settingsSegClass } from './settingsUI';
import { textMatcher } from './textMatch';
import { Popover } from './ui/misc';
import { SIGN_IN_NAMES, type SignInProvider } from './loginExtras';
import { signInChips, signInGroups, SignInUseContext } from './signInUse';

/* "Signed in with": the account a login uses instead of a password, set by
 * hand. A "Sign in with Google" button never submits a password, so the
 * extension has nothing to detect (#1293). */

export function SignInChip({ value, expanded, onToggle }: {
  value?: SignInProvider | null;
  expanded: boolean;
  onToggle?: () => void;
}) {
  const { t } = useTranslation('auth');
  const label = t('loginForm.signInChip');
  return (
    <HoverLabel label={label} position="below" className="inline-flex shrink-0">
      <RowChip
        icon={value ? <ProviderLogo provider={value} /> : <SignIn aria-hidden="true" className="shrink-0" />}
        empty={!value}
        label={value ? `${label} (${SIGN_IN_NAMES[value]})` : label}
        expanded={expanded}
        onClick={onToggle}
        trailing={onToggle && <CaretDown size={9} className={`shrink-0 opacity-70 ${expanded ? 'rotate-180' : ''}`} />}
      >
        {value ? SIGN_IN_NAMES[value] : t('loginForm.oauth')}
      </RowChip>
    </HoverLabel>
  );
}

export function SignInField({ value, locked, onChange, providers }: {
  providers?: readonly SignInProvider[];
  value: SignInProvider | null;
  locked: boolean;
  onChange: (next: SignInProvider | null) => void;
}) {
  const { t } = useTranslation('auth');
  const appProviders = useContext(SignInUseContext);
  const inUse = providers ?? appProviders;
  const [picking, setPicking] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  function close() {
    setPicking(false);
    anchor.current?.focus({ preventScroll: true });
  }
  return (
    <div className="@container">
      <FieldLabel icon={<SignIn />}>{t('loginForm.signInChip')}</FieldLabel>
      <div role="group" aria-label={t('loginForm.signInChip')} className={`${SETTINGS_TRACK} flex-wrap items-center [&>button]:px-2`}>
        {signInChips(inUse, value).map((p) => (
          <button
            key={p}
            type="button"
            disabled={locked}
            aria-pressed={value === p}
            aria-label={value === p ? t('loginForm.signInRemove') + ' (' + SIGN_IN_NAMES[p] + ')' : SIGN_IN_NAMES[p]}
            className={`${settingsSegClass(value === p, true)} !flex-auto gap-1.5`}
            onClick={() => onChange(value === p ? null : p)}
          >
            <ProviderName provider={p} />
            {value === p && <X aria-hidden="true" className="shrink-0" />}
          </button>
        ))}
        <button
          ref={anchor}
          type="button"
          disabled={locked}
          aria-haspopup="dialog"
          aria-expanded={picking}
          className={`${settingsSegClass(false, true)} !flex-auto gap-1.5 whitespace-nowrap`}
          onClick={() => setPicking(!picking)}
        >
          {t('loginForm.signInMore')}<CaretDown aria-hidden="true" />
        </button>
      </div>
      <Popover open={picking} anchorRef={anchor} align="end" onClose={close} label={t('loginForm.signInMore')}>
        <ProviderList inUse={inUse} value={value} onPick={(p) => { close(); onChange(p); }} onEscape={close} />
      </Popover>
    </div>
  );
}

/** Every provider by region, with a search: the Font picker's listbox. */
function ProviderList({ inUse, value, onPick, onEscape }: { inUse: readonly SignInProvider[]; value: SignInProvider | null; onPick: (p: SignInProvider) => void; onEscape: () => void }) {
  const { t } = useTranslation('auth');
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { searchRef.current?.focus(); }, []);
  const q = query.trim();
  const match = q ? textMatcher(q) : null;
  const ranked = signInGroups(inUse);
  const groups = ranked
    .map(([group, ids]) => [group, ids.filter((p) => !match || match(SIGN_IN_NAMES[p]))] as const)
    .filter(([, ids]) => ids.length > 0);
  const list = useRef<HTMLDivElement>(null);
  return (
    <div onKeyDown={(event) => {
      if (isImeComposing(event)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onEscape();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      event.stopPropagation();
      const options = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[role=option]') ?? []);
      const index = options.findIndex((option) => option === document.activeElement);
      const next = index < 0 && event.key === 'ArrowUp' ? options.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1);
      (options[next] ?? searchRef.current)?.focus();
    }}>
      <ListSearchInput
        compact
        value={query}
        onChange={setQuery}
        inputRef={searchRef}
        ariaLabel={t('loginForm.signInFind')}
        placeholder={t('loginForm.signInFind')}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || isImeComposing(e)) return;
          e.preventDefault();
          e.stopPropagation();
          // The shared search field debounces its updates. Use the actual text for a fast Enter.
          const text = e.currentTarget.value.trim();
          const matchNow = text && textMatcher(text);
          const first = ranked.flatMap(([, ids]) => ids).find((p) => !matchNow || matchNow(SIGN_IN_NAMES[p]));
          if (first) onPick(first);
        }}
      />
      <div ref={list} role="listbox" aria-label={t('loginForm.signInMore')} className="mt-1 max-h-64 overflow-y-auto overscroll-contain">
        {groups.length === 0 && <p className="px-2 py-1.5 text-small text-pn-muted">{t('loginForm.signInNoMatch')}</p>}
        {groups.map(([group, ids]) => (
          <div key={group}>
            <SectionEyebrow className="px-2 pt-2 pb-0.5">{t(`loginForm.signInGroup.${group}`)}</SectionEyebrow>
            {ids.map((p) => (
              <button
                key={p}
                type="button"
                role="option"
                aria-selected={p === value}
                aria-label={SIGN_IN_NAMES[p]}
                onClick={() => onPick(p)}
                className={`w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-start text-body ${p === value ? 'bg-accent/10 text-accent-strong' : 'text-pn [@media(hover:hover)]:hover:bg-pn/5 active:bg-pn/5'}`}
              >
                <span className="min-w-0 flex-1"><ProviderName provider={p} /></span>
                {p === value && <Check className="shrink-0" aria-hidden="true" />}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
