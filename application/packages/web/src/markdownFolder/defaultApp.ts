// The OS owns file associations. Share each read across Settings and the
// Markdown surfaces, and read again after returning from system settings.
import { useSyncExternalStore } from 'react';
import { detectPlatform } from '../devices';

export type AssocKind =
  | 'markdown' | 'text'
  | 'pdf' | 'docx' | 'odt' | 'rtf' | 'eml' | 'csv' | 'tsv'
  | 'log' | 'json' | 'yaml' | 'xml' | 'excalidraw' | 'canvas' | 'ics' | 'vcf'
  | 'pnbackup' | 'pnbackupz';

export type MarkdownAssoc = {
  platform: 'macos' | 'windows' | 'linux';
  settable: boolean;
  owner: 'ours' | 'other' | 'none' | 'unknown';
  otherName: string | null;
  finderOnly: boolean;
};

type RawAssoc = {
  kind?: string;
  platform: string;
  settable: boolean;
  owner: string;
  other_name: string | null;
  finder_only?: boolean;
};

export function markdownDefaultAppSupported(): boolean {
  return detectPlatform() === 'desktop';
}

function assocArgs(kind: AssocKind) {
  return kind === 'markdown' || kind === 'text' ? undefined : { kind };
}

async function invokeStatus(kind: AssocKind): Promise<MarkdownAssoc | null> {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const args = assocArgs(kind);
    const raw = await invoke<RawAssoc | null>(kind === 'markdown' ? 'markdown_assoc_status' : 'text_assoc_status', args);
    // An older shell ignores kind and returns .txt. Never offer a claim
    // for another type unless the shell confirms which type it read.
    if (!raw || (args && raw.kind !== kind)) return null;
    const { platform, owner } = raw;
    if (platform !== 'macos' && platform !== 'windows' && platform !== 'linux') return null;
    return {
      platform,
      settable: platform !== 'windows' && raw.settable === true,
      owner: owner === 'ours' || owner === 'other' || owner === 'none' ? owner : 'unknown',
      otherName: raw.other_name ?? null,
      finderOnly: raw.finder_only === true,
    };
  } catch {
    return null;
  }
}

function createStore(kind: AssocKind) {
  const listeners = new Set<() => void>();
  let state = { assoc: undefined as MarkdownAssoc | null | undefined, busy: false, failed: false };
  let inFlight: Promise<void> | undefined;

  function update(change: Partial<typeof state>) {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  }

  function refresh() {
    return inFlight ??= invokeStatus(kind).then(assoc => {
      update({ assoc, failed: state.failed && state.assoc?.owner === assoc?.owner });
    }).finally(() => { inFlight = undefined; });
  }

  function subscribe(listener: () => void) {
    if (!markdownDefaultAppSupported()) return () => {};
    listeners.add(listener);
    if (listeners.size === 1) {
      void refresh();
      window.addEventListener('focus', refresh);
    }
    return () => {
      listeners.delete(listener);
      if (!listeners.size) window.removeEventListener('focus', refresh);
    };
  }

  // macOS returns before the dialog is answered, even when declined.
  // The dialog may never take focus, so poll until the OS reports a change.
  async function watchClaim(before: MarkdownAssoc['owner']) {
    for (let i = 0; i < 60 && state.assoc?.owner === before; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      await refresh();
    }
  }

  // The chip and every Markdown surface share the pending action. Changing
  // selection cannot start a second claim while the OS is deciding the first.
  async function run() {
    const { assoc, busy } = state;
    if (!assoc || busy) return;
    update({ busy: true, failed: false });
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      if (assoc.platform === 'windows') {
        await invoke('markdown_assoc_open_os_settings');
      } else if (assoc.settable && !assoc.finderOnly && assoc.owner !== 'ours') {
        await invoke(kind === 'markdown' ? 'markdown_assoc_claim' : 'text_assoc_claim', assocArgs(kind));
        if (assoc.platform === 'macos') await watchClaim(assoc.owner);
        else {
          // A read started before xdg-mime finished can still report the old owner.
          await inFlight;
          await refresh();
        }
      }
    } catch {
      update({ failed: true });
    } finally {
      update({ busy: false });
    }
  }

  return { subscribe, read: () => state, run };
}

const stores: Partial<Record<AssocKind, ReturnType<typeof createStore>>> = {};

export function useDefaultAppAction(kind: AssocKind = 'markdown') {
  const store = stores[kind] ??= createStore(kind);
  const state = useSyncExternalStore(store.subscribe, store.read);
  return { ...state, run: store.run };
}

export function useDefaultApp(kind: AssocKind) {
  return useDefaultAppAction(kind).assoc;
}
