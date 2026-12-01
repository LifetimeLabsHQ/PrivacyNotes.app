/**
 * Links, Show in folder, and the Save and Open dialogs in the native apps.
 *
 * The main window holds no grant of the opener or the dialog plugin. These
 * go through app commands of the app's own (src-tauri/src/shell_gate.rs),
 * which the app holds while the prompt for a storage secret is open, so a
 * script cannot put a browser or a dialog that hands text back in front of
 * it (docs/contrib/own-storage.md, PR 4, rule 13). They take the arguments
 * and give the answers of the plugins' functions, for the part of them the
 * app uses. The About window keeps the opener plugin itself.
 */
import { invoke } from '@tauri-apps/api/core';

/** Opens a link with the system's handler, or on iOS in the in-app sheet. */
export async function openUrl(url: string, openWith?: 'inAppBrowser'): Promise<void> {
  await invoke('open_url', { url, with: openWith ?? null });
}

/** Desktop: shows a file in the file manager. */
export async function revealItemInDir(path: string): Promise<void> {
  await invoke('reveal_item_in_dir', { path });
}

export interface DialogFilter {
  name: string;
  extensions: string[];
}

/** The system's Save dialog. The chosen path, or null on a cancel. */
export async function save(options: { defaultPath?: string; title?: string; filters?: DialogFilter[] } = {}): Promise<string | null> {
  return invoke<string | null>('save_dialog', { options });
}

/** Desktop: the system's dialog for one file or one folder. The chosen path, or null on a cancel. */
export async function open(
  options: { directory?: boolean; recursive?: boolean; defaultPath?: string; title?: string; filters?: DialogFilter[] } = {},
): Promise<string | null> {
  return invoke<string | null>('open_dialog', { options });
}
