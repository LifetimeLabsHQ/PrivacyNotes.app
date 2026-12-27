import { DESKTOP_APP } from './shortcutMatch';

/**
 * The CLI installer and local access host ship only in the desktop apps.
 */
export function commandLineShown(): boolean {
  return DESKTOP_APP;
}

export { commandLineShown as localAccessShown };
