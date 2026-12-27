import { loadChunkNoReload } from '../chunkLoad';
import { vimPlatformOk } from './vimAllowed';
import { readVimrc, setVimrc, subscribeVimPrefs, vimKeysOn, vimWriteSeq } from './vimPrefs';
import { isVimBlankHeld, registerVimWipe, releaseVimBlank } from './vimWipe';

type VimChunk = typeof import('./chunk');

/** The vimrc text the chunk last applied; null until the first load. */
let applied: string | null = null;
let initialized = false;
let seenWriteSeq = 0;

/** Applies the stored vimrc when it differs from the one applied last. A
 *  vimrc that fails to apply never keeps vim from loading. */
function applyStored(m: VimChunk): void {
  if (isVimBlankHeld()) return;
  const text = readVimrc();
  if (text === applied) return;
  applied = text;
  try {
    m.applyVimrc(m.parseVimrc(text));
  } catch (err) {
    console.error(err);
  }
}

/**
 * Loads the lazy vim chunk without reloading the page; applies stored vimrc
 * and registers wipe on first load. Guard must stay a literal `__PN_BUILD_PLATFORM__`
 * check so phone builds strip it (`pnpm check:vim-phone`).
 */
export function loadVimChunk(): Promise<VimChunk | null> {
  if (__PN_BUILD_PLATFORM__ !== 'ios' && __PN_BUILD_PLATFORM__ !== 'android') {
    return loadChunkNoReload(() => import('./chunk')).then((m) => {
      if (m) {
        if (!initialized) {
          initialized = true;
          seenWriteSeq = vimWriteSeq();
          subscribeVimPrefs(() => {
            const seq = vimWriteSeq();
            if (seq !== seenWriteSeq) {
              seenWriteSeq = seq;
              releaseVimBlank();
            }
            applyStored(m);
          });
          registerVimWipe((vimrc) => {
            applied = vimrc;
            m.wipeAll(vimrc);
          });
        }
        seenWriteSeq = vimWriteSeq();
        releaseVimBlank();
        applyStored(m);
      }
      return m;
    });
  }
  return Promise.resolve(null);
}

/** What Settings > Hotkeys takes from the vim boot modules. */
export type VimSettings = {
  subscribe: typeof subscribeVimPrefs;
  on: typeof vimKeysOn;
  vimrc: typeof readVimrc;
  setVimrc: typeof setVimrc;
  load: typeof loadVimChunk;
};

/**
 * Vim prefs and chunk loader where `vimPlatformOk()`, else undefined; handed
 * into Settings > Hotkeys so the lazy pane never splits boot chunks.
 */
export function vimSettings(): VimSettings | undefined {
  return vimPlatformOk() ? VIM_SETTINGS : undefined;
}

/** One object, so the pane's effects keep it across renders. */
const VIM_SETTINGS: VimSettings = { subscribe: subscribeVimPrefs, on: vimKeysOn, vimrc: readVimrc, setVimrc, load: loadVimChunk };
