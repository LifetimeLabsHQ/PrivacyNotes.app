/**
 * In-place subpage helpers (filtering, header, search bar, keyboard nav, focus
 * restoration) shared by NewMenuList and FloatingNewMenu.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { FIELD_CLASS, NO_TEXT_ASSIST } from './formFields';
import { ArrowLeft, MagnifyingGlass, X } from './icons';
import type { NewMenuOption } from './NewButton';
import { CloseButton, IconButton } from './ui';
import { useEscapeToClose } from './useEscapeToClose';

/** Filter subpage options while preserving section headings on the first surviving row of each section. */
export function filterSubpageOptions(options: NewMenuOption[], rawQuery: string): NewMenuOption[] {
  const q = rawQuery.trim().toLowerCase();
  const terms = q ? q.split(/\s+/).filter(Boolean) : [];
  const out: NewMenuOption[] = [];
  let currentSection: string | undefined;
  let emittedSection: string | undefined;
  for (const opt of options) {
    if (opt.sectionBefore !== undefined) currentSection = opt.sectionBefore;
    if (!q && opt.searchOnly) continue;
    if (terms.length > 0) {
      const hay = `${opt.label} ${opt.searchText ?? ''}`.toLowerCase();
      if (!terms.every((term) => hay.includes(term))) continue;
    }
    const needsHeader = currentSection !== undefined && currentSection !== emittedSection;
    if (needsHeader) emittedSection = currentSection;
    out.push(needsHeader ? { ...opt, sectionBefore: currentSection } : { ...opt, sectionBefore: undefined });
  }
  return out;
}

export function NewMenuHeading({ title, onBack, onClose }: { title: string; onBack?: () => void; onClose: () => void }) {
  const { t } = useTranslation('common');
  return (
    <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-divider bg-surface-2 ps-2 pe-2 py-1">
      <div className="flex items-center gap-1 min-w-0">
        {onBack && (
          <IconButton label={t('actions.back')} onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
          </IconButton>
        )}
        <h2 className={`text-body font-semibold text-pn truncate ${onBack ? '' : 'ps-1'}`}>{title}</h2>
      </div>
      <CloseButton onClick={onClose} />
    </div>
  );
}

export function SubpageSearchBar({
  query,
  placeholder,
  inputRef,
  onChange,
  onJumpFirst,
}: {
  query: string;
  placeholder: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onChange: (next: string) => void;
  onJumpFirst: () => void;
}) {
  const { t } = useTranslation('editor');
  return (
    <div className="bg-surface-2 px-2.5 py-2 border-b border-divider">
      <div className="relative flex items-center">
        <MagnifyingGlass size={14} aria-hidden="true" className="pointer-events-none absolute start-2.5 text-pn-muted" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              onJumpFirst();
            }
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          autoComplete="off"
          {...NO_TEXT_ASSIST}
          className={`${FIELD_CLASS} !py-1.5 !ps-8 !pe-7 text-small`}
        />
        {query && (
          <button
            type="button"
            aria-label={t('doodle.clear')}
            onClick={() => { onChange(''); inputRef.current?.focus(); }}
            className="absolute end-1.5 inline-flex items-center justify-center w-6 h-6 rounded text-pn-muted hover:text-pn cursor-pointer"
          >
            <X size={13} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

export function menuKeys(e: KeyboardEvent<HTMLDivElement>, onBack?: () => void) {
  const target = e.target as HTMLElement | null;
  const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
  const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
  if (onBack && !inInput && ((rtl && e.key === 'ArrowRight') || (!rtl && e.key === 'ArrowLeft'))) {
    e.preventDefault();
    onBack();
    return;
  }
  if (inInput || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  if (!rows.length) return;
  e.preventDefault();
  const index = rows.indexOf(document.activeElement as HTMLButtonElement);
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1
    : e.key === 'ArrowDown' ? (index + 1) % rows.length : index <= 0 ? rows.length - 1 : index - 1;
  rows[next]?.focus();
}

/** Shared root/subpage state for both NewMenuList and FloatingNewMenu. */
export function useNewMenuPages(
  options: readonly NewMenuOption[],
  panelRef: RefObject<HTMLDivElement | null>,
  isPhone: boolean,
) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);
  const returningKeyRef = useRef<string | null>(null);

  // Resolve the active subpage from live options on every render so PIN lock
  // expiry, section lock, or Space changes update an already-open submenu.
  const activePage = activeKey ? options.find((opt) => opt.key === activeKey)?.subpage ?? null : null;
  const active = activeKey && activePage ? { triggerKey: activeKey, page: activePage } : null;
  const activeTriggerKey = active?.triggerKey ?? null;
  const activeSearchable = active?.page.searchable ?? false;

  const openSubpage = (opt: NewMenuOption) => {
    if (!opt.subpage) return;
    returningKeyRef.current = null;
    setQuery('');
    setActiveKey(opt.key);
  };

  const goBack = () => {
    returningKeyRef.current = activeTriggerKey;
    setQuery('');
    setActiveKey(null);
  };

  useEscapeToClose(() => {
    if (query) setQuery('');
    else goBack();
  }, active !== null);

  useEffect(() => {
    if (activeTriggerKey) {
      if (activeSearchable && !isPhone) searchRef.current?.focus();
      else if (!activeSearchable) panelRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
      return;
    }
    if (activeKey !== null) {
      setActiveKey(null);
      setQuery('');
      if (panelRef.current && !panelRef.current.contains(document.activeElement)) {
        panelRef.current.focus();
      }
      return;
    }
    const returning = returningKeyRef.current;
    if (returning) {
      returningKeyRef.current = null;
      panelRef.current?.querySelector<HTMLButtonElement>(`[data-new-subpage="${returning}"]`)?.focus();
    }
  }, [activeKey, activeTriggerKey, activeSearchable, isPhone, panelRef]);

  const jumpFirst = () => {
    panelRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  };

  return { active, query, setQuery, searchRef, openSubpage, goBack, jumpFirst };
}
