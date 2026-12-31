/** The index of the settings search: one entry per setting a reader can look
 * for, pointing at the catalog keys (`namespace:path`) its pane already shows,
 * so nothing here is translated. `id` is also the `data-setting` marker on the
 * rendered row; A test holds the two lists together.
 */
import { passkeysReleased } from '../passkeysRelease';

export type SectionId =
  | 'stats'
  | 'templates'
  | 'import'
  | 'backup'
  | 'plan'
  | 'storage'
  | 'security'
  | 'me'
  | 'design'
  | 'editor'
  | 'tasks'
  | 'formatBar'
  | 'lists'
  | 'spaces'
  | 'trackers'
  | 'language'
  | 'date'
  | 'ninja'
  | 'hotkeys'
  | 'system'
  | 'autofill'
  | 'downloads'
  | 'plugins'
  | 'extension'
  | 'commandLine'
  | 'about'
  | 'help';

export type SettingEntry = {
  id: string;
  section: SectionId;
  /** The inner tab the row lives on, handed to the pane as its first tab. */
  tab?: string;
  label: string;
  /** A label that is a product name and reads the same in every language. */
  brand?: true;
  options?: readonly string[];
  /** The entry has a list under `settingsSearch:keywords.<id with dots as underscores>`. */
  keywords?: true;
  /** The pane's own rule for a row some devices never show; read through `isShown` in SettingsSearchResults.tsx, which keeps this file data. */
  shownOn?: 'wide' | 'storeBuild' | 'keyboard' | 'realAccount' | 'desktopApp' | 'appSize' | 'captureBlock' | 'clearClipboard' | 'localAccess' | 'commandLine' | 'phoneApp' | 'phoneAutofill' | 'healthSync' | 'wifiOnly' | 'plugins' | 'ownStorageOpen' | 'vim';
  /** An entry for a whole section: it opens the pane and flashes nothing. */
  isSection?: true;
};

/** Each section's name, the key the rail already shows. */
export const SECTION_LABEL: Record<SectionId, string> = {
  stats: 'notes:settings.statsLabel',
  templates: 'notes:templates.title',
  import: 'notes:settings.importLabel',
  backup: 'notes:settings.backupLabel',
  plan: 'notes:settings.planLabel',
  storage: 'notes:settings.storageLabel',
  security: 'notes:settings.securityLabel',
  me: 'notes:settings.accountLabel',
  design: 'common:palette.groups.themes',
  editor: 'notes:settings.editorLabel',
  tasks: 'shell:tagsRail.tasks',
  formatBar: 'notes:settings.formatBarLabel',
  lists: 'notes:settings.listsLabel',
  spaces: 'settings:appearance.spacesTitle',
  trackers: 'notes:settings.trackersLabel',
  language: 'notes:settings.languageLabel',
  date: 'notes:settings.calendarLabel',
  ninja: 'common:quickSwitcher.jumpTo',
  hotkeys: 'landing:about.tabs.hotkeys',
  system: 'settings:system.railLabel',
  autofill: 'security:phoneAutofill.heading',
  downloads: 'settings:downloads.appsTab',
  plugins: 'notes:settings.pluginsLabel',
  extension: 'settings:devices.browser',
  commandLine: 'shell:cli.railLabel',
  about: 'notes:settings.aboutLabel',
  help: 'notes:settings.helpLabel',
};

/** The label of each inner tab, shown after a result's name. */
export const TAB_LABEL: Record<string, string> = {
  'stats/wellness': 'notes:settings.trackersLabel',
  'stats/writing': 'stats:tabs.writing',
  'stats/medication': 'stats:wellness.subTabs.medication',
  'stats/mood': 'stats:wellness.mood.heading',
  'import/import': 'importExport:shell.tabImport',
  'import/export': 'importExport:shell.tabExport',
  'backup/manual': 'importExport:shell.tabManual',
  'backup/automatic': 'importExport:shell.tabAutomatic',
  'backup/restore': 'importExport:shell.tabRestore',
  'import/wellness': 'notes:settings.trackersLabel',
  'security/vault': 'settings:overview.privacyTab',
  'security/pin': 'security:modal.tabPin',
  'security/biometric': 'security:modal.tabBiometricShort',
  'security/phrase': 'security:modal.tabPhrase',
  'security/twoFactor': passkeysReleased() ? 'security:modal.tabTwoFactorPasskeys' : 'security:modal.tabTwoFactor',
  'plan/connectedAccounts': 'auth:loginForm.oauth',
  'plan/keyCustody': 'security:accountTabs.keyCustody',
  'plan/overview': 'security:accountTabs.overview',
  'storage/usage': 'settings:storage.usage.tab',
  'storage/images': 'notes:settings.imagesLabel',
  'date/format': 'notes:settings.dateLabel',
  'date/calendar': 'settings:appearance.listsTabGeneral',
  'editor/display': 'settings:appearance.editorTabDisplay',
  'editor/behavior': 'settings:appearance.editorTabBehavior',
  'lists/general': 'settings:appearance.listsTabGeneral',
  'lists/sidebar': 'settings:appearance.listsTabSidebar',
  'spaces/private': 'shell:spaces.privateSpaces',
  'spaces/shared': 'settings:appearance.spacesTabShared',
  'trackers/trackers': 'settings:appearance.listsTabGeneral',
  'trackers/questions': 'settings:appearance.listsTabGeneral',
  'trackers/checkIn': 'settings:appearance.listsTabGeneral',
  'trackers/health': 'settings:appearance.listsTabGeneral',
  'trackers/factors': 'trackers:labels.factors',
  'trackers/medications': 'trackers:labels.medication',
  'trackers/custom': 'trackers:config.tabCustom',
  'about/about': 'landing:about.tabs.about',
  'ninja/overview': 'stats:tabs.overview',
  'ninja/tasks': 'settings:ninjaGuide.tasksTab',
  'ninja/events': 'settings:ninjaGuide.eventsTab',
  'formatBar/typing': 'settings:appearance.toolbarTabTyping',
  'formatBar/drawing': 'notes:newMenu.drawing',
  'hotkeys/typing': 'settings:appearance.toolbarTabTyping',
  'hotkeys/drawing': 'notes:newMenu.drawing',
  'about/rating': 'landing:about.tabs.rating',
};

// A topic may name a pane after the action it opens. Reuse those exact translations.
const SECTION_OPTIONS: Partial<Record<SectionId, string[]>> = {
  design: ['notes:settings.appearanceLabel', 'settings:overview.appearance'],
  editor: ['stats:tabs.writing'],
  plan: ['settings:overview.planBilling', 'settings:overview.billing'],
  me: ['settings:overview.syncOptions'],
  tasks: ['settings:overview.taskOptions'],
  language: ['settings:overview.languageRegion'],
  downloads: ['shell:tagsRail.downloads', 'settings:overview.apps'],
  plugins: ['settings:overview.managePlugins'],
  extension: ['shell:apps.title', 'shell:apps.railLabel'],
};

const SECTION_ENTRIES: SettingEntry[] = (Object.keys(SECTION_LABEL) as SectionId[]).map((section) => ({
  id: `section.${section}`,
  section,
  label: SECTION_LABEL[section],
  options: SECTION_OPTIONS[section],
  keywords: true,
  isSection: true,
  // Touch-only devices have no Hotkeys pane.
  ...(section === 'hotkeys' ? { shownOn: 'keyboard' as const } : {}),
  // Settings > System holds native app settings (desktop startup/tray + native App icon).
  ...(section === 'system' ? { shownOn: 'appSize' as const } : {}),
  // Settings > Phone autofill shows on iOS & Android builds only.
  ...(section === 'autofill' ? { shownOn: 'phoneAutofill' as const } : {}),
  // Settings > Plugins shows where on-device plugins are available.
  ...(section === 'plugins' ? { shownOn: 'plugins' as const } : {}),
  // Settings > Command line shows where `privacynotes` can be installed (cliRelease.ts).
  ...(section === 'commandLine' ? { shownOn: 'commandLine' as const } : {}),
}));

/** An importer row, named by its product. */
const importer = (id: string, name: string): SettingEntry => ({
  id: `import.source.${id}`,
  section: 'import',
  tab: 'import',
  label: name,
  brand: true,
});

/** An importer row whose name is translated. */
const keyedImporter = (id: string, key: string): SettingEntry => ({
  id: `import.source.${id}`,
  section: 'import',
  tab: 'import',
  label: key,
});

const ROW_ENTRIES: SettingEntry[] = [
  // Statistics
  { id: 'stats.writing', section: 'stats', tab: 'writing', label: 'stats:tabs.writing', keywords: true },
  { id: 'stats.streak', section: 'stats', label: 'stats:writing.currentStreak', options: ['stats:writing.longestStreak'], keywords: true },
  { id: 'stats.milestones', section: 'stats', label: 'stats:milestones.heading', keywords: true },
  { id: 'stats.wellness', section: 'stats', tab: 'wellness', label: 'stats:home.trackers', keywords: true },
  { id: 'stats.rewind', section: 'stats', label: 'stats:rewind.title' },
  { id: 'stats.overview', section: 'stats', label: 'stats:tabs.overview', keywords: true },
  { id: 'stats.medication', section: 'stats', tab: 'medication', label: 'stats:wellness.subTabs.medication', keywords: true },
  { id: 'stats.patterns', section: 'stats', tab: 'wellness', label: 'stats:home.standsOut', keywords: true },
  { id: 'stats.moodTrend', section: 'stats', tab: 'wellness', label: 'stats:wellness.mood.heading' },
  { id: 'stats.yearInPixels', section: 'stats', tab: 'mood', label: 'common:ninja.features.yearInPixels.label' },

  // Journals
  { id: 'journals.titles', section: 'date', tab: 'format', label: 'settings:journals.titlesTitle', keywords: true },
  { id: 'journals.suffix', section: 'date', tab: 'format', label: 'settings:journals.suffixTitle', keywords: true },

  // Import & Export
  { id: 'import.import', section: 'import', tab: 'import', label: 'importExport:shell.tabImport', options: ['settings:overview.importData'] },
  keyedImporter('browser-bookmarks', 'importExport:sourceLabel.browserBookmarks'),
  importer('raindrop', 'Raindrop.io'),
  keyedImporter('vcard', 'importExport:sourceLabel.vcard'),
  importer('anytype', 'Anytype'),
  importer('apple-journal', 'Apple Journal'),
  importer('apple-notes', 'Apple Notes'),
  importer('bear', 'Bear'),
  importer('capacities', 'Capacities'),
  importer('craft', 'Craft'),
  importer('day-one', 'Day One'),
  importer('daylio', 'Daylio'),
  importer('diaro', 'Diaro'),
  importer('diarium', 'Diarium'),
  { ...keyedImporter('documents', 'importExport:sourceLabel.documents'), keywords: true },
  importer('evernote', 'Evernote'),
  importer('excalidraw', 'Excalidraw'),
  importer('google-calendar', 'Google Calendar'),
  { id: 'import.webcal', section: 'import', tab: 'import', label: 'importExport:webcal.title' },
  importer('google-keep', 'Google Keep'),
  importer('google-maps', 'Google Maps'),
  keyedImporter('gpx', 'importExport:sourceLabel.gpx'),
  importer('ia-writer', 'iA Writer'),
  importer('joplin', 'Joplin'),
  keyedImporter('kml-geojson', 'importExport:sourceLabel.kmlGeoJson'),
  importer('lunatask', 'Lunatask'),
  keyedImporter('markdown-folder', 'importExport:sourceLabel.markdownFolder'),
  importer('microsoft-to-do', 'Microsoft To Do'),
  importer('nextcloud-notes', 'Nextcloud Notes'),
  importer('notesnook', 'Notesnook'),
  importer('notion', 'Notion'),
  importer('obsidian', 'Obsidian'),
  importer('obsidian-canvas', 'Obsidian Canvas'),
  importer('onenote', 'OneNote'),
  importer('organic-maps', 'Organic Maps'),
  importer('google-journal', 'Google Journal'),
  importer('samsung-notes', 'Samsung Notes'),
  importer('simplenote', 'Simplenote'),
  importer('siyuan', 'SiYuan'),
  { ...keyedImporter('spreadsheets', 'importExport:sourceLabel.spreadsheets'), keywords: true },
  importer('standard-notes', 'Standard Notes'),
  importer('strava', 'Strava'),
  importer('todoist', 'Todoist'),
  importer('typora', 'Typora'),
  importer('upnote', 'UpNote'),
  importer('zettlr', 'Zettlr'),
  { id: 'import.export', section: 'import', tab: 'export', label: 'importExport:shell.tabExport', keywords: true, options: ['importExport:shell.exportTitle'] },
  { id: 'export.zipBackup', section: 'backup', tab: 'manual', label: 'importExport:export.zipBackupTitle', keywords: true },
  { id: 'export.encryptedZip', section: 'backup', tab: 'manual', label: 'importExport:export.encryptedZipBackupTitle' },
  { id: 'export.encryptedBackup', section: 'backup', tab: 'manual', label: 'importExport:export.encryptedBackupTitle' },
  { id: 'export.settingsBackup', section: 'backup', tab: 'manual', label: 'importExport:export.settingsBackupTitle', keywords: true },
  { id: 'export.notesMarkdown', section: 'import', tab: 'export', label: 'importExport:export.notesMarkdownTitle' },
  { id: 'export.htmlArchive', section: 'import', tab: 'export', label: 'importExport:export.htmlArchiveTitle' },
  { id: 'export.docxArchive', section: 'import', tab: 'export', label: 'importExport:export.docxArchiveTitle', keywords: true },
  { id: 'export.textBackup', section: 'import', tab: 'export', label: 'importExport:export.textBackupTitle' },
  { id: 'export.bookmarks', section: 'import', tab: 'export', label: 'importExport:export.bookmarksExportTitle' },
  { id: 'export.contacts', section: 'import', tab: 'export', label: 'importExport:export.contactsExportTitle' },
  { id: 'export.calendar', section: 'import', tab: 'export', label: 'importExport:export.calendarExportTitle' },
  { id: 'export.drawings', section: 'import', tab: 'export', label: 'importExport:export.drawingsExportTitle' },
  { id: 'export.places', section: 'import', tab: 'export', label: 'importExport:export.placesExportTitle' },
  { id: 'export.vault', section: 'import', tab: 'export', label: 'importExport:export.vaultExportTitle', keywords: true },
  { id: 'backup.manual', section: 'backup', tab: 'manual', label: 'importExport:shell.tabManual', options: ['settings:overview.manualBackup'] },
  { id: 'import.automatic', section: 'backup', tab: 'automatic', label: 'importExport:auto.title', keywords: true },
  { id: 'import.restore', section: 'backup', tab: 'restore', label: 'importExport:shell.tabRestore', options: ['settings:overview.restoreBackup'] },
  { id: 'restore.fullBackup', section: 'backup', tab: 'restore', label: 'importExport:restorePick.fullBackupTitle' },
  { id: 'restore.encryptedBackup', section: 'backup', tab: 'restore', label: 'importExport:restorePick.encryptedBackupTitle' },
  { id: 'restore.settingsBackup', section: 'backup', tab: 'restore', label: 'importExport:restorePick.settingsBackupTitle', keywords: true },
  { id: 'restore.resetSettings', section: 'backup', tab: 'restore', label: 'importExport:restorePick.resetSettingsTitle', keywords: true },
  { id: 'import.wellness', section: 'import', tab: 'wellness', label: 'stats:wellness.export.openExport', keywords: true },
  { id: 'wellness.aiPrompt', section: 'import', tab: 'wellness', label: 'stats:wellness.export.copyAIPrompt' },
  { id: 'wellness.doctorReport', section: 'import', tab: 'wellness', label: 'stats:wellness.export.doctorPDF' },
  { id: 'wellness.json', section: 'import', tab: 'wellness', label: 'stats:wellness.export.downloadJSON' },
  { id: 'wellness.csv', section: 'import', tab: 'wellness', label: 'stats:wellness.export.downloadCSV' },
  importer('1password', '1Password'),
  importer('2fas', '2FAS Auth'),
  importer('aegis', 'Aegis Authenticator'),
  importer('aliasvault', 'AliasVault'),
  importer('bitwarden-authenticator', 'Bitwarden Authenticator'),
  importer('ente-auth', 'Ente Auth'),
  importer('google-authenticator', 'Google Authenticator'),
  importer('proton-authenticator', 'Proton Authenticator'),
  keyedImporter('otpauth', 'importExport:importPick.textCodes'),
  importer('bitwarden', 'Bitwarden'),
  { ...keyedImporter('cxf', 'importExport:sourceLabel.cxf'), keywords: true },
  importer('dashlane', 'Dashlane'),
  importer('enpass', 'Enpass'),
  importer('keepass', 'KeePass'),
  importer('keepassxc', 'KeePassXC'),
  importer('lastpass', 'LastPass'),
  importer('msecure', 'mSecure'),
  importer('nordpass', 'NordPass'),
  importer('proton-pass', 'Proton Pass'),
  // The Passwords tab's search words live on this row.
  { ...keyedImporter('browser-passwords', 'importExport:sourceLabel.browserPasswords'), keywords: true },

  // Account (the plan pane)
  { id: 'plan.devices', section: 'plan', label: 'settings:devices.heading', keywords: true },
  { id: 'plan.upgrade', section: 'plan', label: 'settings:plan.upgradeToPro', keywords: true },
  { id: 'plan.restorePurchases', section: 'plan', label: 'settings:plan.restore.heading', shownOn: 'storeBuild' },
  { id: 'plan.signOut', section: 'plan', label: 'settings:account.signOut', keywords: true, shownOn: 'realAccount' },
  { id: 'plan.dangerZone', section: 'plan', label: 'settings:danger.heading', keywords: true },

  // Storage
  { id: 'storage.quota', section: 'storage', label: 'settings:storage.quotaLabel', keywords: true, options: ['settings:overview.storageSpace'] },
  { id: 'storage.addon', section: 'storage', label: 'settings:storage.addonHeading', keywords: true },
  { id: 'storage.usage', section: 'storage', tab: 'usage', label: 'settings:storage.usage.tab', keywords: true, options: ['settings:storage.seeBreakdown'] },

  // Images, a tab of Storage.
  { id: 'storage.images', section: 'storage', tab: 'images', label: 'notes:settings.imagesLabel', keywords: true },
  { id: 'images.spaceSaver', section: 'storage', tab: 'images', label: 'settings:images.spaceSaverTitle', keywords: true },
  { id: 'images.compression', section: 'storage', tab: 'images', label: 'settings:images.compressionTitle', options: ['settings:images.level.standard', 'settings:images.level.small', 'settings:images.level.tiny'], keywords: true },
  { id: 'images.contactPhotos', section: 'storage', tab: 'images', label: 'settings:images.contactTitle' },
  { id: 'images.photoLocation', section: 'storage', tab: 'images', label: 'settings:images.photoLocationTitle', keywords: true },
  { id: 'images.removeLocation', section: 'storage', tab: 'images', label: 'settings:images.removeLocationTitle', keywords: true },
  // Own storage, a tab of Storage shown once the server switch opens (or when the account already has a record);
  // found under S3, bucket, NAS, WebDAV, Nextcloud, Synology and self-hosting (own-storage.md, O7).
  { id: 'storage.own', section: 'storage', tab: 'own', label: 'settings:ownStorage.title', keywords: true, shownOn: 'ownStorageOpen' },

  { id: 'account.connectedAccounts', section: 'plan', tab: 'connectedAccounts', label: 'security:connectedAccounts.title', options: ['auth:loginForm.oauth', 'security:connectedAccounts.providers.google', 'security:connectedAccounts.providers.apple', 'security:connectedAccounts.providers.github'], shownOn: 'realAccount' },

  // Security
  { id: 'security.vault', section: 'security', tab: 'vault', label: 'settings:overview.privacyTab' },
  { id: 'appearance.leakChecks', section: 'security', tab: 'vault', label: 'auth:loginForm.leakChecksLabel', keywords: true },
  { id: 'appearance.confirmLeakCheck', section: 'security', tab: 'vault', label: 'settings:appearance.confirmLeakCheckTitle', keywords: true },
  { id: 'security.pin', section: 'security', tab: 'pin', label: 'security:modal.tabPin', keywords: true },
  { id: 'security.duressPin', section: 'security', tab: 'pin', label: 'security:duressPin.heading', options: ['security:duressPin.headingPasscode'], keywords: true },
  { id: 'security.setPin', section: 'security', tab: 'pin', label: 'security:pinTab.setPin', options: ['security:pinTab.updatePin'] },
  { id: 'security.removePin', section: 'security', tab: 'pin', label: 'security:pinTab.removePin' },
    { id: 'security.biometric', section: 'security', tab: 'biometric', label: 'security:modal.tabBiometricShort', keywords: true },
  { id: 'security.enableBiometric', section: 'security', tab: 'biometric', label: 'security:biometricTab.enable' },
  { id: 'security.biometricSetUpAgain', section: 'security', tab: 'biometric', label: 'security:biometricTab.setUpAgain' },
  { id: 'security.appLock', section: 'security', tab: 'biometric', label: 'security:biometricTab.lockOnOpen', keywords: true },
  { id: 'security.relockAfter', section: 'security', tab: 'biometric', label: 'security:biometricTab.relockAgainAfter', keywords: true },
  { id: 'security.reaskAfter', section: 'security', tab: 'biometric', label: 'security:biometricTab.reaskAfter', keywords: true },
  { id: 'security.blockCapture', section: 'security', tab: 'biometric', label: 'security:biometricTab.blockCapture', keywords: true, shownOn: 'captureBlock' },
  { id: 'security.clearClipboard', section: 'security', tab: 'biometric', label: 'security:biometricTab.clearClipboard', keywords: true, shownOn: 'clearClipboard' },
  { id: 'security.phoneAutofill', section: 'autofill', label: 'security:phoneAutofill.toggleLabel', keywords: true, shownOn: 'phoneAutofill' },
  { id: 'security.phrase', section: 'security', tab: 'phrase', label: 'security:modal.tabPhrase', keywords: true },
  // The Passkeys tab exists only while the release switch is on, so its row
  // does too.
  ...(passkeysReleased() ? [{ id: 'security.passkeys', section: 'security' as const, tab: 'twoFactor', label: 'notes:vaultFilter.passkeys', keywords: true as const }] : []),
  { id: 'security.twoFactor', section: 'security', tab: 'twoFactor', label: 'security:modal.tabTwoFactor', options: ['security:twoFactor.title', 'security:twoFactor.backupKey', 'security:twoFactor.start'], shownOn: 'realAccount' },
  { id: 'security.qrCode', section: 'security', tab: 'phrase', label: 'security:phraseView.showQr', options: ['security:phraseView.saveQr'] },
  { id: 'security.copyPhrase', section: 'security', tab: 'phrase', label: 'security:phraseView.copyPhrase' },
  { id: 'security.custody', section: 'plan', tab: 'keyCustody', label: 'security:accountTabs.keyCustody', keywords: true, shownOn: 'realAccount' },

  // ID & Sync
  { id: 'me.thisDevice', section: 'me', label: 'settings:devices.thisDevice', options: ['settings:syncPanel.syncNow'] },
  { id: 'me.pauseSync', section: 'me', label: 'settings:syncPanel.pauseSync', keywords: true },
  { id: 'me.filesWifiOnly', section: 'me', label: 'settings:syncPanel.filesWifiOnly', keywords: true, shownOn: 'wifiOnly' },
  { id: 'me.where', section: 'me', label: 'settings:syncPanel.whereTitle', keywords: true },
  { id: 'me.accountId', section: 'me', label: 'settings:accountId.heading', keywords: true },
  { id: 'me.activity', section: 'me', label: 'settings:syncPanel.activity', keywords: true },
  { id: 'me.dms', section: 'me', tab: 'dms', label: 'settings:dms.tab', keywords: true },

  // Appearance
  { id: 'appearance.reopenLastOpen', section: 'lists', label: 'settings:appearance.reopenLastOpenTitle', keywords: true },
  { id: 'appearance.openInTabs', section: 'lists', label: 'settings:appearance.openInTabsTitle', keywords: true },
  { id: 'appearance.mode', section: 'design', label: 'settings:appearance.modeTitle', options: ['settings:appearance.modeAuto', 'settings:appearance.light', 'settings:appearance.dark'], keywords: true },
  { id: 'appearance.theme', section: 'design', label: 'settings:appearance.lightThemes', options: ['settings:appearance.darkThemes'], keywords: true },
  { id: 'appearance.customThemes', section: 'design', label: 'settings:appearance.custom.builderNew', options: ['settings:appearance.custom.pasteCode', 'settings:appearance.themeSearch', 'settings:appearance.madeBy.more'], keywords: true },
  { id: 'appearance.appZoom', section: 'design', label: 'settings:appearance.appZoomTitle', keywords: true, shownOn: 'appSize' },
  { id: 'appearance.iconWeight', section: 'design', label: 'settings:appearance.iconWeightTitle', options: ['settings:appearance.iconWeightThin', 'settings:appearance.iconWeightLight', 'settings:appearance.iconWeightRegular', 'settings:appearance.iconWeightBold'], keywords: true },
  { id: 'appearance.themeIcons', section: 'design', label: 'settings:appearance.themeIconsTitle', keywords: true },
  { id: 'appearance.tintNotes', section: 'design', label: 'settings:appearance.noteColorsTitle', options: ['settings:appearance.custom.seed.background', 'settings:appearance.noteColorsAccent', 'settings:appearance.noteColorsOff'], keywords: true },
  { id: 'appearance.textSize', section: 'editor', label: 'settings:appearance.textSizeTitle', options: ['settings:appearance.textSizeSmallest', 'settings:appearance.textSizeSmall', 'settings:appearance.textSizeDefault', 'settings:appearance.textSizeLarge', 'settings:appearance.textSizeLargest'], keywords: true },
  { id: 'appearance.lineSpacing', section: 'editor', label: 'settings:appearance.lineSpacingTitle', options: ['settings:appearance.lineSpacingTight', 'settings:appearance.lineSpacingCompact', 'settings:appearance.lineSpacingNormal'], keywords: true },
  { id: 'appearance.contentWidth', section: 'editor', shownOn: 'wide', label: 'settings:appearance.contentWidthTitle', options: ['settings:appearance.contentWidthWide', 'settings:appearance.contentWidthFull'], keywords: true },
  { id: 'appearance.editor', section: 'editor', label: 'notes:settings.editorLabel', options: ['settings:appearance.editorFormatted', 'settings:appearance.editorMarkdown'], keywords: true },
  { id: 'appearance.openReadOnly', section: 'editor', tab: 'behavior', label: 'settings:appearance.openReadOnlyTitle', keywords: true },
  { id: 'appearance.copyFormat', section: 'editor', tab: 'behavior', label: 'settings:appearance.copyFormatTitle', options: ['settings:appearance.copyFormatMarkdown', 'settings:appearance.copyFormatPlain'], keywords: true },
  { id: 'appearance.pasteFormat', section: 'editor', tab: 'behavior', label: 'settings:appearance.pasteFormatTitle', options: ['settings:appearance.pasteFormatFormatted', 'settings:appearance.copyFormatPlain'], keywords: true },
  { id: 'appearance.invisibles', section: 'editor', label: 'settings:appearance.invisiblesTitle', keywords: true },
  { id: 'appearance.lineNumbers', section: 'editor', label: 'settings:appearance.lineNumbersTitle', keywords: true },
  { id: 'appearance.pageNumbers', section: 'editor', label: 'settings:appearance.pageNumbersTitle', options: ['settings:appearance.pageNumbersLeft', 'settings:appearance.pageNumbersCenter', 'settings:appearance.pageNumbersRight'], keywords: true },
  { id: 'appearance.showLinks', section: 'editor', tab: 'behavior', label: 'settings:appearance.showLinksTitle', keywords: true, options: ['settings:overview.linkSettings'] },
  { id: 'appearance.linkModifier', section: 'editor', tab: 'behavior', label: 'settings:appearance.linkModifierTitle', keywords: true },
  { id: 'appearance.typedSymbols', section: 'editor', tab: 'behavior', label: 'settings:appearance.typedSymbolsTitle', keywords: true },
  { id: 'appearance.linkSuggestions', section: 'editor', tab: 'behavior', label: 'notes:connections.related', keywords: true },
  // Behind the release switch in onDeviceAi.ts.
  { id: 'appearance.smartConnectionsLink', section: 'editor', tab: 'behavior', label: 'settings:onDeviceAi.title', shownOn: 'plugins' },
  { id: 'plugins.smartConnections', section: 'plugins', label: 'settings:onDeviceAi.title', keywords: true, shownOn: 'plugins' },
  { id: 'plugins.ocr', section: 'plugins', label: 'settings:plugins.ocr.title', keywords: true, shownOn: 'plugins' },
  { id: 'plugins.searchFiles', section: 'plugins', label: 'notes:search.files.title', keywords: true, shownOn: 'realAccount' },
  { id: 'plugins.translate', section: 'plugins', label: 'settings:plugins.translate.title', keywords: true, shownOn: 'plugins' },
  { id: 'plugins.voice', section: 'plugins', label: 'settings:plugins.voice.title', keywords: true, shownOn: 'plugins' },
  { id: 'plugins.cleanup', section: 'plugins', label: 'settings:plugins.cleanup.title', keywords: true, shownOn: 'plugins' },
  { id: 'plugins.duplicates', section: 'plugins', label: 'settings:plugins.smart.duplicates', keywords: true, shownOn: 'plugins' },
  { id: 'plugins.suggestions', section: 'plugins', label: 'settings:plugins.smart.suggestions', keywords: true, shownOn: 'plugins' },
  { id: 'appearance.noteFont', section: 'editor', label: 'settings:appearance.noteFontTitle', keywords: true },
  { id: 'appearance.nestedNumbers', section: 'editor', label: 'settings:appearance.nestedNumbersTitle', options: ['settings:appearance.nestedNumbersFlat', 'settings:appearance.nestedNumbersOutline'], keywords: true },
  { id: 'appearance.favicons', section: 'security', tab: 'vault', label: 'settings:appearance.faviconsTitle', keywords: true },
  { id: 'appearance.trashRetention', section: 'editor', tab: 'behavior', label: 'notes:trash.autoDelete', keywords: true },
  { id: 'formatBar.typing', section: 'formatBar', tab: 'typing', label: 'settings:appearance.toolbarTabTyping', keywords: true },
  { id: 'formatBar.drawing', section: 'formatBar', tab: 'drawing', label: 'notes:newMenu.drawing', keywords: true },
  { id: 'appearance.formatBar', section: 'formatBar', label: 'notes:settings.formatBarLabel', keywords: true },
  { id: 'appearance.startView', section: 'lists', label: 'settings:appearance.startViewTitle', keywords: true, options: ['settings:overview.startup'] },
  { id: 'appearance.view', section: 'lists', label: 'settings:appearance.viewTitle', options: ['settings:overview.listLayout', 'settings:appearance.viewList', 'settings:appearance.viewGrid'], keywords: true },
  { id: 'appearance.confirmTrash', section: 'editor', tab: 'behavior', label: 'settings:appearance.confirmTrashTitle', keywords: true },
  { id: 'appearance.confirmArchive', section: 'editor', tab: 'behavior', label: 'settings:appearance.confirmArchiveTitle', keywords: true },
  { id: 'appearance.autoLocationNotes', section: 'editor', tab: 'behavior', label: 'settings:appearance.autoLocationTitle', keywords: true, shownOn: 'phoneApp' },
  { id: 'appearance.autoLocationJournal', section: 'editor', tab: 'behavior', label: 'settings:appearance.autoLocationJournal', keywords: true, shownOn: 'phoneApp' },
  { id: 'appearance.taskConfetti', section: 'tasks', label: 'settings:appearance.taskConfettiTitle', keywords: true },
  { id: 'appearance.sinkChecked', section: 'tasks', label: 'settings:appearance.sinkCheckedTitle', options: ['settings:appearance.sinkCheckedKeep', 'settings:appearance.sinkCheckedDown', 'settings:appearance.sinkCheckedGroup'], keywords: true },
  { id: 'appearance.checkedTaskStyle', section: 'tasks', label: 'settings:appearance.checkedTaskStyleTitle', options: ['settings:appearance.checkedTaskStyleFadeStrike', 'settings:appearance.checkedTaskStyleFade', 'settings:appearance.checkedTaskStyleStrike', 'settings:appearance.checkedTaskStyleNone'], keywords: true },
  { id: 'appearance.taskDoneStamp', section: 'tasks', label: 'settings:appearance.taskDoneStampTitle', keywords: true },
  { id: 'appearance.defaultApps', section: 'system', label: 'settings:appearance.defaultAppsTitle', keywords: true, shownOn: 'desktopApp' },
  { id: 'system.openAtLogin', section: 'system', label: 'settings:system.openAtLoginTitle', keywords: true, shownOn: 'desktopApp' },
  { id: 'system.startMinimized', section: 'system', label: 'settings:system.startMinimizedTitle', shownOn: 'desktopApp' },
  { id: 'system.appIcon', section: 'system', label: 'settings:system.appIconTitle', keywords: true, shownOn: 'appSize' },
  { id: 'system.mobileWidgets', section: 'system', label: 'shell:mobileWidgets.settingsTitle', shownOn: 'phoneApp' },
  { id: 'appearance.tray', section: 'system', label: 'settings:appearance.trayTitle', keywords: true, shownOn: 'desktopApp' },
  { id: 'appearance.trayMinimize', section: 'system', label: 'settings:appearance.trayMinimizeTitle', shownOn: 'desktopApp' },
  { id: 'appearance.ninjaKey', section: 'system', label: 'settings:appearance.ninjaKeyTitle', keywords: true, shownOn: 'desktopApp' },
  { id: 'trackers.setup', section: 'trackers', tab: 'trackers', label: 'shell:checkIn.chooseTrackers', keywords: true, options: ['settings:overview.manageTrackers'] },
  { id: 'trackers.habitQuestions', section: 'trackers', tab: 'questions', label: 'trackers:config.habitQuestions', keywords: true },
  { id: 'trackers.ownHabits', section: 'trackers', tab: 'questions', label: 'trackers:config.addHabit' },
  { id: 'trackers.custom', section: 'trackers', tab: 'custom', label: 'trackers:config.customTrackers', keywords: true },
  { id: 'trackers.factors', section: 'trackers', tab: 'factors', label: 'trackers:config.factorsTitle', keywords: true },
  { id: 'trackers.medications', section: 'trackers', tab: 'medications', label: 'trackers:config.medicationsTitle', keywords: true },
  { id: 'trackers.medicationCard', section: 'trackers', tab: 'medications', label: 'trackers:config.medicationCard' },
  { id: 'trackers.healthSync', section: 'trackers', tab: 'health', label: 'trackers:healthSync.searchLabel', keywords: true, shownOn: 'healthSync' },
  { id: 'appearance.spaces', section: 'spaces', tab: 'private', label: 'settings:appearance.spacesTitle', keywords: true },
  { id: 'appearance.spaceTrackers', section: 'spaces', tab: 'private', label: 'shell:spaces.showTrackersIn', keywords: true },
  { id: 'spaces.seats', section: 'spaces', tab: 'shared', label: 'settings:appearance.spacesTabShared', keywords: true },
  { id: 'appearance.sidebar', section: 'lists', tab: 'sidebar', label: 'settings:appearance.sidebarTitle', options: ['settings:appearance.custom.seed.sidebar', 'shell:tagsRail.allItems'], keywords: true },

  // Language
  { id: 'language.spellCheck', section: 'language', label: 'settings:appearance.spellCheckTitle', keywords: true },
  { id: 'language.language', section: 'language', label: 'notes:settings.languageLabel', keywords: true },
  { id: 'language.dateFormat', section: 'date', tab: 'format', label: 'settings:language.dateFormat', options: ['settings:language.dayFirst', 'settings:language.monthFirst', 'settings:language.yearFirst'], keywords: true },
  { id: 'language.clock', section: 'date', tab: 'format', label: 'settings:language.clock', options: ['settings:language.hour24', 'settings:language.hour12'], keywords: true },
  { id: 'language.units', section: 'date', tab: 'format', label: 'settings:language.units', options: ['settings:language.unitsMetric', 'settings:language.unitsImperial'], keywords: true },
  { id: 'language.reportMistake', section: 'language', label: 'settings:language.reportMistake' },

  // Calendar
  { id: 'calendar.alertTimed', section: 'date', tab: 'calendar', label: 'settings:calendar.alertTimed', keywords: true, options: ['settings:calendar.groupReminders'] },
  { id: 'calendar.alertAllDay', section: 'date', tab: 'calendar', label: 'settings:calendar.alertAllDay', keywords: true },
  { id: 'calendar.alertBirthday', section: 'date', tab: 'calendar', label: 'shell:calendar.birthdays', keywords: true },
  { id: 'calendar.alertVaultExpiry', section: 'date', tab: 'calendar', label: 'shell:calendar.kinds.vault', keywords: true },
  { id: 'calendar.reminderTitles', section: 'date', tab: 'calendar', label: 'settings:calendar.reminderTitles', keywords: true },
  { id: 'calendar.where', section: 'date', tab: 'calendar', label: 'settings:calendar.whereTitle', keywords: true },
  { id: 'calendar.checkInReminder', section: 'trackers', tab: 'checkIn', label: 'settings:calendar.checkInReminder', keywords: true },
  { id: 'calendar.weekStart', section: 'date', tab: 'calendar', label: 'settings:calendar.weekStart', keywords: true },
  { id: 'calendar.weekNumbers', section: 'date', tab: 'calendar', label: 'settings:calendar.weekNumbers', keywords: true },
  { id: 'calendar.hours', section: 'date', tab: 'calendar', label: 'settings:calendar.hours', keywords: true },
  // The subscribed calendars, first in the tab; the calendar's gear lands here.
  { id: 'calendar.feeds', section: 'date', tab: 'calendar', label: 'importExport:webcal.subscribed' },

  { id: 'hotkeys.ninja', section: 'ninja', tab: 'overview', label: 'settings:ninjaGuide.overviewTab', keywords: true },
  { id: 'tasks.ninja', section: 'ninja', tab: 'tasks', label: 'settings:ninjaGuide.searchTitle', keywords: true, options: ['settings:ninjaGuide.tasksTab'] },
  { id: 'date.ninja', section: 'ninja', tab: 'events', label: 'settings:ninjaGuide.eventsSearchTitle', keywords: true },

  // Hotkeys
  { id: 'hotkeys.typing', section: 'hotkeys', tab: 'typing', label: 'settings:appearance.toolbarTabTyping', shownOn: 'keyboard' },
  { id: 'hotkeys.singleKeys', section: 'hotkeys', tab: 'typing', label: 'landing:about.singleKeysTitle', keywords: true, shownOn: 'keyboard' },
  { id: 'hotkeys.vimKeys', section: 'hotkeys', tab: 'vim', label: 'editor:vim.settings.title', keywords: true, shownOn: 'vim' },
  { id: 'hotkeys.drawing', section: 'hotkeys', tab: 'drawing', label: 'notes:drawing.hotkeysTitle', shownOn: 'keyboard' },

  // Apps, Browser extension, CLI
  { id: 'browser.install', section: 'extension', label: 'shell:apps.stepInstall', options: ['shell:apps.title'] },
  { id: 'browser.features', section: 'extension', label: 'shell:apps.stepFeatures', options: ['shell:extensionConnect.clips', 'shell:tagsRail.vault'], shownOn: 'realAccount' },
  { id: 'browser.connect', section: 'extension', label: 'shell:apps.makeCode', shownOn: 'realAccount' },
  { id: 'commandLine.setup', section: 'commandLine', label: 'shell:cli.aiSetupTitle', keywords: true, shownOn: 'commandLine' },
  { id: 'commandLine.local', section: 'commandLine', label: 'shell:cli.localTitle', keywords: true, shownOn: 'localAccess' },
  { id: 'downloads.apps', section: 'downloads', label: 'settings:downloads.appsTab', keywords: true },

  // About
  { id: 'about.about', section: 'about', tab: 'about', label: 'landing:about.tabs.about' },
  { id: 'about.version', section: 'about', tab: 'about', label: 'landing:about.versionHeading', keywords: true },
  { id: 'about.roadmap', section: 'about', tab: 'about', label: 'landing:header.roadmap' },
  { id: 'about.openSource', section: 'about', tab: 'about', label: 'landing:trust.openSourceHeading', keywords: true },
  { id: 'about.feedback', section: 'about', tab: 'about', label: 'landing:about.feedbackHeading', keywords: true },
  { id: 'about.dataStorage', section: 'about', tab: 'about', label: 'landing:trust.dataStorageHeading', keywords: true },
  { id: 'about.favicons', section: 'about', tab: 'about', label: 'landing:trust.faviconsHeading' },
  { id: 'about.legal', section: 'about', tab: 'about', label: 'landing:about.legalHeading', options: ['landing:about.privacyPolicy', 'landing:about.termsOfService'] },
  { id: 'about.changelog', section: 'about', tab: 'about', label: 'common:updateToast.changelog', keywords: true },
  { id: 'about.rating', section: 'about', tab: 'rating', label: 'landing:about.tabs.rating', keywords: true },
];

/** Sections first, so a section's own name ties ahead of a row with the same word. */
export const SETTING_ENTRIES: readonly SettingEntry[] = [...SECTION_ENTRIES, ...ROW_ENTRIES];

/** The keyword key of an entry. */
export function keywordKey(entry: SettingEntry): string {
  return `settingsSearch:keywords.${entry.id.replace(/\./g, '_')}`;
}
