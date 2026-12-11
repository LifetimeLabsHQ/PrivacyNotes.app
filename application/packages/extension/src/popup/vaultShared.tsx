import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import type { CopyEntry, LoginCopyEntry } from '@notes/shared/extension';
import { Textbox } from '@web/icons';
import { Button } from '@web/ui/Button';
import { Callout } from '@web/ui/feedback';
import type { ContextMenuItem } from '@web/ContextMenu';
import { allEntries, dismissNotSaved, isUnlocked, lockLogins, pull, pullInFlight, ROWS_KEY, SESSION_KEY, type OrganizerData } from '../logins';
import { DROPPED_KEY, PENDING_KEY, type NotSavedEdit, type PendingSyncState } from '../pending';
import { QUEUE_KEY } from '../queue';
import { faviconOf } from '../favicon';
import type { FillOutcome } from '../fill/types';
import type { TypeFilter } from '../prefs';
import type { Notice } from '../../entrypoints/popup/Footer';
import { useViewPrefs } from '../../entrypoints/popup/SettingsView';

export type OpenMenu = (e: { clientX: number; clientY: number }, items: ContextMenuItem[]) => void;

export interface Vault {
  /** null until the session storage was read. */
  unlocked: boolean | null;
  entries: CopyEntry[];
  /** Synced folders and unlocked tags from the single organizer copy row. */
  organizer: OrganizerData | null;
  pro: boolean;
  /** The copy was read at least once since the unlock. */
  loaded: boolean;
  /** A delta pull runs behind the list. */
  pulling: boolean;
  /** Login edits the Vault never got, shown until dismissed. */
  notSaved: NotSavedEdit[];
  /** Per-item pending sync state (`'saving'` while in local upload queue,
   *  `'waiting'` once in the server inbox waiting for PrivacyNotes to adopt). */
  pendingStates: Readonly<Record<string, PendingSyncState>>;
  dismissNotSaved: (row: string) => Promise<void>;
  refresh: () => void;
  onUnlocked: () => void;
  lock: () => Promise<void>;
}

/** The copy, kept in step with the session (the idle lock runs in the
 *  background) and with the rows a pull writes. */
export function useVault(enabled: boolean): Vault {
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const [data, setData] = useState<{ entries: CopyEntry[]; organizer: OrganizerData | null; pro: boolean; notSaved?: NotSavedEdit[]; pendingStates?: Record<string, PendingSyncState> } | null>(null);
  const [pulling, setPulling] = useState(false);

  const load = useCallback(async () => {
    const got = await allEntries();
    if (!got) {
      setUnlocked(false);
      setData(null);
      return;
    }
    setData(got);
  }, []);

  const refresh = useCallback(() => {
    setPulling(true);
    void pull()
      .then(async (r) => {
        if (r === 'locked' || r === 'disconnected') {
          setUnlocked(false);
          setData(null);
        } else if (r === 'ok') {
          // Reload decrypted rows before clearing `pulling` so PasskeyUseView
          // never observes `rows.length === 0 && !pulling` ahead of storage.onChanged.
          await load();
        }
      })
      .finally(() => setPulling(false));
  }, [load]);

  useEffect(() => {
    if (!enabled) return;
    void isUnlocked().then((u) => {
      setUnlocked(u);
      if (u) {
        void load();
        refresh();
      }
    });
    const onChange = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => {
      if (area === 'session' && SESSION_KEY in changes) {
        if (!changes[SESSION_KEY]?.newValue) {
          setUnlocked(false);
          setData(null);
        } else if (!changes[SESSION_KEY]?.oldValue) {
          setUnlocked(true);
          void load();
          refresh();
        }
      }
      if (area === 'local' && (ROWS_KEY in changes || PENDING_KEY in changes || DROPPED_KEY in changes || QUEUE_KEY in changes)) void load();
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, [enabled, load, refresh]);

  return {
    unlocked,
    entries: data?.entries ?? [],
    organizer: data?.organizer ?? null,
    pro: data?.pro ?? false,
    loaded: data !== null,
    pulling: pulling || pullInFlight(),
    notSaved: data?.notSaved ?? [],
    pendingStates: data?.pendingStates ?? {},
    dismissNotSaved: async (row) => {
      await dismissNotSaved(row);
      await load();
    },
    refresh,
    onUnlocked: () => {
      setUnlocked(true);
      void load();
      // The unlock started the pull: join it, so the status line shows.
      refresh();
    },
    lock: async () => {
      await lockLogins();
      setUnlocked(false);
      setData(null);
    },
  };
}

export function filterByType(entries: readonly CopyEntry[], filter: TypeFilter): CopyEntry[] {
  return filter === 'all' ? [...entries] : entries.filter((e) => e.kind === filter);
}

export function openUrl(url: string): void {
  void browser.tabs.create({ url });
}

/** Inline confirmation before filling a login whose saved domains do not match
 *  the active page. Shared between list rows and the detail sheet. */
export function MismatchFillCallout({
  site,
  savedSite,
  busy,
  onConfirm,
  onCancel,
}: {
  site: string;
  savedSite: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('extension');
  return (
    <Callout
      look="card"
      tone="warning"
      title={t('fill.mismatchTitle', { site })}
      action={
        <>
          <Button variant="primary" icon={<Textbox aria-hidden="true" />} disabled={busy} onClick={onConfirm}>
            {t('fill.fillAnyway')}
          </Button>
          <Button action="cancel" disabled={busy} onClick={onCancel} />
        </>
      }
    >
      {savedSite ? t('fill.mismatchBody', { saved: savedSite, site }) : t('fill.mismatchBodyNoUrl', { site })}
    </Callout>
  );
}

/** Whether a login carries any credential Autofill can write into a page. */
export function hasLoginFillValues(login: LoginCopyEntry): boolean {
  return Boolean(login.username || login.password || login.totp);
}

/** What the footer says when a fill wrote nothing, or not all of the login. */
export function fillNotice(outcome: FillOutcome, t: (k: string) => string, kind: 'login' | 'identity' = 'login'): Notice {
  switch (outcome) {
    case 'usernameOnly':
      return { title: t('fill.usernameOnly'), detail: t('fill.usernameOnlyNext') };
    case 'signup':
      return { tone: 'danger', title: t('fill.notFilled'), detail: t('fill.signup') };
    case 'insecure':
      return { tone: 'danger', title: t('fill.notFilled'), detail: t('fill.insecure') };
    case 'otherAccount':
      return { tone: 'danger', title: t('fill.notFilled'), detail: t('fill.otherAccount') };
    case 'tooLong':
      return { tone: 'danger', title: t('fill.notFilled'), detail: t('fill.tooLong') };
    case 'readonly':
    case 'refused':
      return { tone: 'danger', title: t('fill.couldNot'), detail: t('fill.copyInstead') };
    case 'pageChanged':
      return { tone: 'danger', title: t('fill.notFilled'), detail: t('fill.pageChanged') };
    default:
      return { tone: 'danger', title: t('fill.notFilled'), detail: t(kind === 'identity' ? 'fill.nothingIdentity' : 'fill.nothing') };
  }
}

/** A row's tile: the site's favicon, or a letter or glyph. The Clip tab's
 *  page card and the passkey prompt's head use it with no `url`, a letter:
 *  only a vault row asks the favicon proxy. */
export function Tile({ url, letter, glyph }: { url?: string; letter: string; glyph?: ReactNode }) {
  const { favicons } = useViewPrefs();
  const icon = url && favicons ? faviconOf(url) : null;
  const [state, setState] = useState<{ src: string; status: 'ok' | 'err' } | null>(null);
  const status = icon && state?.src === icon ? state.status : 'loading';
  const showImg = !!icon && status !== 'err';
  return (
    <span className="relative inline-flex w-7 h-7 shrink-0 items-center justify-center rounded-md border border-divider/80 bg-surface-0 text-pn-soft text-small font-semibold overflow-hidden">
      {(!showImg || status !== 'ok') && (
        <span aria-hidden="true">{glyph ?? (letter || '?').slice(0, 1).toUpperCase()}</span>
      )}
      {showImg && (
        <img
          src={icon}
          alt=""
          className={`absolute inset-0 w-7 h-7 rounded-md object-cover ${status === 'ok' ? '' : 'opacity-0'}`}
          ref={(img) => {
            if (img && img.complete && img.naturalWidth > 0 && status === 'loading') {
              setState({ src: icon, status: 'ok' });
            }
          }}
          onLoad={() => setState({ src: icon, status: 'ok' })}
          onError={() => setState({ src: icon, status: 'err' })}
        />
      )}
    </span>
  );
}
