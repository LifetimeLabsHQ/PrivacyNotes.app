/**
 * Extension Ninja palette render payload: display metadata only. Never sends
 * vault passwords, TOTP seeds, card numbers, CVVs, government IDs, SSH private
 * keys, or hidden custom fields to the sandboxed frame; a live 2FA code is sent
 * only after the user explicitly opens a login row.
 */
import type { SignInProvider } from '@notes/shared';
import type { InlineTheme, PasswordSegment } from '../inlineTypes';

type PaletteKind = 'login' | 'passkey' | 'card' | 'identity' | 'ssh' | 'custom' | 'bookmark';
export type PaletteRowAction =
  | 'fill'
  | 'copyUsername'
  | 'copyPassword'
  | 'copyCode'
  | 'copyNumber'
  | 'copyPublicKey'
  | 'open'
  | 'openSite';
export type PaletteTool = 'generatePassword' | 'generateAlias' | 'quickNote' | 'clip';

/** The focused page input Ninja opened over, as classified by `palette-mount`. */
export type PaletteField = 'newPassword' | 'alias' | 'other' | null;

export interface PaletteRow {
  itemId: string;
  kind: PaletteKind;
  name: string;
  sub: string;
  faviconUrl: string | null;
  letter: string;
  actions: PaletteRowAction[];
  signIn?: SignInProvider;
  signInName?: string;
  hasTotp?: boolean;
  hasPasskey?: boolean;
}

export interface PaletteLabels {
  title: string;
  placeholder: string;
  forSite: string;
  unlock: string;
  empty: string;
  back: string;
  moveHint: string;
  openHint: string;
  closeHint: string;
  oauthHint: string;
  kinds: Record<PaletteKind, string>;
  actions: Record<PaletteRowAction | 'fillGenerated' | 'copyGenerated' | 'regeneratePassword', string>;
  tools: Record<PaletteTool, string>;
}

export interface PaletteRender {
  theme: InlineTheme;
  dir: 'ltr' | 'rtl';
  locked: boolean;
  query: string;
  siteHost: string;
  rows: PaletteRow[];
  tools: PaletteTool[];
  detail?: { row: PaletteRow; code?: string };
  generated?: { kind: 'password' | 'alias'; value: string; segments?: PasswordSegment[]; canFill: boolean };
  status?: string;
  labels: PaletteLabels;
  guardUntilMs: number;
}

/** Response returned by `palette-mount.ts` when toggling Ninja on frame 0. */
export interface PaletteOpened {
  opened: boolean;
  field: PaletteField;
  targetId: string;
  theme: InlineTheme;
}
