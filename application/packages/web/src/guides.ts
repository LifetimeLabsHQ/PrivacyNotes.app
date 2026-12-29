/**
 * Import-guide structure: which guides exist and their render order.
 * Ids double as the URL slug under /help/import/<id>/.
 *
 * Strings live in `src/locales/<lng>/guides.json` (namespace `guides`),
 * English first. A guide missing from a locale does NOT stop that locale
 * emitting the page: `loadGuides` (help-page.ts) fills the gap with the
 * English entry and `guideIds` is derived from the English catalog, so an
 * English-only guide ships in every locale, in English, under a translated
 * URL, and `guideHreflang` advertises translations that do not exist. The
 * translation workflow is what prevents that, not the renderer.
 *
 * This module must stay free of imports: help-page.ts transpiles it
 * standalone (esbuild) and evaluates it in Node at build time, exactly
 * like faq.ts.
 *
 * Content ground truth: each guide's export steps must match what the
 * matching importer in `src/import/*.ts` actually accepts (the header
 * comment of each importer documents its expected file shapes). When an
 * importer gains a format, update the guide in the same commit.
 */

/**
 * Bare app name + icon file under public/help/icons/ for each guide, in
 * sidebar render order (alphabetical by app name, A to Z). Brand names,
 * deliberately not translated. Single source of truth for which guides
 * exist: the homepage's import pills (LandingPage.tsx) render straight
 * from this map, so adding a guide here (plus its guides.json strings)
 * updates the homepage in the same commit. Icons: svg preferred, webp
 * when no svg exists.
 */
export const GUIDE_META: Record<string, { name: string; icon?: string; manual?: boolean }> = {
  '1password': { name: '1Password', icon: '1password.webp' },
  '2fas': { name: '2FAS Auth', icon: '2fas.webp' },
  'aegis': { name: 'Aegis Authenticator', icon: 'aegis.webp' },
  aliasvault: { name: 'AliasVault', icon: 'aliasvault.svg' },
  anytype: { name: 'Anytype', icon: 'anytype.webp' },
  'apple-calendar': { name: 'Apple Calendar', icon: 'apple-calendar.webp' },
  'apple-journal': { name: 'Apple Journal', icon: 'apple-journal.webp' },
  'apple-notes': { name: 'Apple Notes', icon: 'apple-notes.svg' },
  'authy': { name: 'Authy', icon: 'authy.webp', manual: true },
  bear: { name: 'Bear', icon: 'bear.webp' },
  bitwarden: { name: 'Bitwarden', icon: 'bitwarden.svg' },
  'bitwarden-authenticator': { name: 'Bitwarden Authenticator', icon: 'bitwarden-authenticator.webp' },
  'browser-bookmarks': { name: 'Browser bookmarks', icon: 'browser-bookmarks.svg' },
  // No icon: no single browser owns the passwords .csv, so no logo is
  // honest. It wears the key the app gives the Vault instead - the
  // phosphor glyph in GUIDE_GLYPH (help-page.ts) and on the homepage pill.
  'browser-passwords': { name: 'Browser passwords' },
  capacities: { name: 'Capacities', icon: 'capacities.svg' },
  // No icon either: a .vcf comes from every address book, so it wears the
  // AddressBook glyph the importer row uses.
  contacts: { name: 'Contacts (vCard)' },
  craft: { name: 'Craft', icon: 'craft.svg' },
  dashlane: { name: 'Dashlane', icon: 'dashlane.svg' },
  'day-one': { name: 'Day One', icon: 'day-one.webp' },
  daylio: { name: 'Daylio', icon: 'daylio.webp' },
  diarium: { name: 'Diarium', icon: 'diarium.webp' },
  diaro: { name: 'Diaro', icon: 'diaro.webp' },
  enpass: { name: 'Enpass', icon: 'enpass.svg' },
  'ente-auth': { name: 'Ente Auth', icon: 'ente-auth.webp' },
  evernote: { name: 'Evernote', icon: 'evernote.svg' },
  excalidraw: { name: 'Excalidraw', icon: 'excalidraw.svg' },
  'google-authenticator': { name: 'Google Authenticator', icon: 'google-authenticator.webp' },
  'google-calendar': { name: 'Google Calendar', icon: 'google-calendar.svg' },
  'google-journal': { name: 'Google Journal', icon: 'google-journal.webp' },
  'google-keep': { name: 'Google Keep', icon: 'google-keep.svg' },
  'google-maps': { name: 'Google Maps', icon: 'google-maps.svg' },
  'ia-writer': { name: 'iA Writer', icon: 'ia-writer.webp' },
  joplin: { name: 'Joplin', icon: 'joplin.svg' },
  keepass: { name: 'KeePass', icon: 'keepass.webp' },
  keepassxc: { name: 'KeePassXC', icon: 'keepassxc.svg' },
  lastpass: { name: 'LastPass', icon: 'lastpass.svg' },
  lunatask: { name: 'Lunatask', icon: 'lunatask.webp' },
  markdown: { name: 'Markdown', icon: 'markdown.svg' },
  'microsoft-authenticator': { name: 'Microsoft Authenticator', icon: 'microsoft-authenticator.webp', manual: true },
  'microsoft-to-do': { name: 'Microsoft To Do', icon: 'microsoft-to-do.svg' },
  msecure: { name: 'mSecure', icon: 'msecure.svg' },
  'nextcloud-notes': { name: 'Nextcloud Notes', icon: 'nextcloud-notes.svg' },
  nordpass: { name: 'NordPass', icon: 'nordpass.webp' },
  notesnook: { name: 'Notesnook', icon: 'notesnook.svg' },
  notion: { name: 'Notion', icon: 'notion.webp' },
  obsidian: { name: 'Obsidian', icon: 'obsidian.svg' },
  'obsidian-canvas': { name: 'Obsidian Canvas', icon: 'obsidian-canvas.svg' },
  onenote: { name: 'OneNote', icon: 'onenote.webp' },
  'organic-maps': { name: 'Organic Maps', icon: 'organic-maps.svg' },
  'proton-authenticator': { name: 'Proton Authenticator', icon: 'proton-authenticator.webp' },
  'proton-pass': { name: 'Proton Pass', icon: 'proton-pass.svg' },
  raindrop: { name: 'Raindrop.io', icon: 'raindrop.svg' },
  'samsung-notes': { name: 'Samsung Notes', icon: 'samsung-notes.webp' },
  simplenote: { name: 'Simplenote', icon: 'simplenote.svg' },
  siyuan: { name: 'SiYuan', icon: 'siyuan.svg' },
  'standard-notes': { name: 'Standard Notes', icon: 'standard-notes.webp' },
  strava: { name: 'Strava', icon: 'strava.svg' },
  todoist: { name: 'Todoist', icon: 'todoist.svg' },
  typora: { name: 'Typora', icon: 'typora.webp' },
  upnote: { name: 'UpNote', icon: 'upnote.svg' },
  zettlr: { name: 'Zettlr', icon: 'zettlr.svg' },
};

/** Sidebar render order, derived from GUIDE_META so the two never drift. */
export const GUIDE_ORDER: readonly string[] = Object.keys(GUIDE_META);
