import { lazyPart } from '../chunkLoad';

// The team and custom theme cards and the paste field: a lazy chunk with
// the theme code module, so none of it is on the boot path.
export const ExtraThemeCards = lazyPart(() => import('../customThemeUI').then((m) => m.ExtraThemeCards));
export const ThemePasteField = lazyPart(() => import('../customThemeUI').then((m) => m.ThemePasteField));
