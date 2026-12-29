import { readFileSync } from 'node:fs';

type FeatureGroup =
  | 'Passwords'
  | 'Privacy'
  | 'Sync & portability'
  | 'Plugins'
  | 'Search & organization'
  | 'Journal & wellness'
  | 'Files & capture'
  | 'Writing'
  | 'Planning'
  | 'Tools & design';

type FeaturePlan = 'Free' | 'Pro' | 'Free + Pro';
type HomeSection = 'find' | 'plan' | 'control';

export const THREAT_MODELS = ['physical', 'phishing', 'server', 'offline'] as const;
export type ThreatModel = (typeof THREAT_MODELS)[number];

export const DEFENSE_SPOTLIGHTS = [
  'duress-pin',
  'lookalike-site-warning',
  'inactivity-deletion',
  'untrusted-device-mode',
  'review-unexpected-deletions',
  'burn-notes',
] as const;

export const HOME_TEASER_FEATURES = [
  'side-by-side-editing',
  'markdown',
  'pdf-editing',
  'duress-pin',
  'inactivity-deletion',
  'lookalike-site-warning',
] as const;

export const HOME_MORE_DEFENSES = [
  'form-destination-warning',
  'alternate-app-icons',
  'screen-capture-protection',
  'add-only-automation',
  'bring-your-own-storage',
  'generated-personas',
  'clipboard-clearing',
  'private-reminder-titles',
  'anonymous-sync',
  'translate-notes-offline',
] as const;

interface FeatureMeta {
  id: string;
  group: FeatureGroup;
  plan: FeaturePlan;
  help: string;
  home?: HomeSection;
  plugin?: string;
  threats?: readonly ThreatModel[];
  standout?: true;
}

interface Feature extends FeatureMeta {
  name: string;
  description: string;
  intro?: string;
  threats: readonly ThreatModel[];
}

const GROUPS = new Set<string>([
  'Passwords',
  'Privacy',
  'Sync & portability',
  'Plugins',
  'Search & organization',
  'Journal & wellness',
  'Files & capture',
  'Writing',
  'Planning',
  'Tools & design',
]);

const PLANS = new Set<string>(['Free', 'Pro', 'Free + Pro']);
const THREATS = new Set<string>(THREAT_MODELS);

// Features whose display title reuses an existing app or landing catalog key.
export const SHARED_FEATURE_NAMES: Record<string, string> = {
  'app-lock': 'security:biometricTab.appLockHeading',
  rewind: 'stats:rewind.title',
  'blind-drop': 'shell:mobileWidgets.blindDropTitle',
  bookmarks: 'shell:tagsRail.bookmarks',
  'clear-formatting': 'editor:bodyMenu.clearFormatting',
  'connected-accounts': 'security:connectedAccounts.title',
  'credential-exchange': 'importExport:sourceLabel.cxf',
  'custom-trackers': 'trackers:config.customTrackers',
  'doctor-pdf': 'meds.chipDoctor',
  'duress-pin': 'security:duressPin.heading',
  'edit-creation-date': 'shell:noteOptionsMenu.editCreatedDate',
  'eisenhower-matrix': 'editor:callout.types.matrix',
  'end-to-end-encryption': 'auth:chooseMode.trustEncrypted',
  'find-and-replace': 'common:palette.commands.findReplace',
  'format-painter': 'editor:toolbar.formatPainter',
  footnotes: 'editor:footnote.ariaSection',
  'icon-weight': 'settings:appearance.iconWeightTitle',
  'keyboard-shortcuts': 'common:palette.commands.help',
  'music-notation': 'editor:toolbar.music',
  'nested-folders': 'billing:upgrade.features.folders',
  'on-this-day': 'shell:dashboard.w.onThisDay.name',
  'password-generator': 'common:ninja.features.generator.label',
  'pause-sync': 'settings:syncPanel.pauseSync',
  'phone-autofill': 'security:phoneAutofill.heading',
  'places-map': 'common:ninja.features.placesMap.label',
  'quick-add': 'shell:quickAdd.label',
  'mobile-widgets': 'shell:mobileWidgets.settingsTitle',
  'quick-capture': 'shell:dashboard.w.quickCapture.name',
  'replace-across-notes': 'notes:search.replaceAcross',
  'search-inside-files': 'notes:search.files.title',
  'settings-backup': 'importExport:settingsBackup.label',
  'sleep-tracking': 'extras.sleepTracking',
  'smart-views': 'notes:smartViews.title',
  spaces: 'settings:appearance.spacesTitle',
  'spell-check': 'shell:noteOptionsMenu.spellCheck',
  'storage-breakdown': 'settings:storage.usage.barLabel',
  'suggested-connections': 'notes:connections.related',
  'tag-and-folder-suggestions': 'settings:plugins.smart.suggestions',
  tags: 'shell:tagsRail.tags',
  'tell-a-friend': 'landing:rate.shareHeading',
  templates: 'notes:templates.title',
  'text-in-pictures': 'settings:plugins.ocr.title',
  'two-factor-sign-in': 'security:twoFactor.title',
  'voice-notes': 'sweep.catVoice',
  'web-clipper': 'shell:extensionConnect.clips',
  'website-icons': 'settings:appearance.faviconsTitle',
  'week-in-review': 'notes:weekReview.title',
  'widget-mood-and-streak': 'shell:mobileWidgets.streakMoodName',
  'widget-pinned-note': 'shell:mobileWidgets.pinnedNoteName',
  'widget-todays-tasks': 'shell:mobileWidgets.tasksName',
  'year-in-pixels': 'common:ninja.features.yearInPixels.label',
  'zen-mode': 'common:palette.commands.zen',
};

// Single source of truth for shipped feature metadata (ordered by priority).
// English titles, descriptions and homepage intros live in packages/web/src/locales/en/website.json
// (or the shared app key in SHARED_FEATURE_NAMES).
const FEATURES: readonly FeatureMeta[] = [
  { id: "password-manager", group: "Passwords", plan: "Free", help: "vault", home: "control" },
  { id: "local-only-vault", group: "Privacy", plan: "Free", help: "local-only", home: "control", threats: ["offline", "server"], standout: true },
  { id: "shared-spaces", group: "Sync & portability", plan: "Pro", help: "shared-spaces", home: "plan" },
  { id: "anonymous-sync", group: "Privacy", plan: "Free", help: "need-email", threats: ["server", "phishing"], standout: true },
  { id: "duress-pin", group: "Privacy", plan: "Free", help: "duress-pin", threats: ["physical"], standout: true },
  { id: "inactivity-deletion", group: "Privacy", plan: "Free", help: "dead-mans-switch", threats: ["server"], standout: true },
  { id: "imports", group: "Sync & portability", plan: "Free", help: "import-from-other-apps", home: "control" },
  { id: "smart-connections", group: "Plugins", plan: "Pro", help: "smart-connections", home: "find", plugin: "smartConnections", threats: ["offline"] },
  { id: "choice-of-key-custody", group: "Privacy", plan: "Free", help: "threat-model-levels", threats: ["server"] },
  { id: "phone-autofill", group: "Passwords", plan: "Free", help: "phone-autofill" },
  { id: "space-autofill", group: "Passwords", plan: "Pro", help: "browser-extension" },
  { id: "lookalike-site-warning", group: "Passwords", plan: "Free", help: "extension-warnings", threats: ["phishing"], standout: true },
  { id: "form-destination-warning", group: "Passwords", plan: "Free", help: "extension-warnings", threats: ["phishing"], standout: true },
  { id: "ninja", group: "Search & organization", plan: "Free", help: "ninja", home: "find" },
  { id: "spaces", group: "Search & organization", plan: "Pro", help: "spaces" },
  { id: "graph-view", group: "Search & organization", plan: "Free", help: "graph-view" },
  { id: "private-health-sync", group: "Journal & wellness", plan: "Free", help: "health-sync" },
  { id: "voice-to-text", group: "Plugins", plan: "Free", help: "voice-notes", home: "find", plugin: "voice", threats: ["offline"], standout: true },
  { id: "lifetime-pro", group: "Sync & portability", plan: "Pro", help: "one-time-pricing" },
  { id: "quick-notes-while-locked", group: "Files & capture", plan: "Free", help: "quick-note-shortcut", threats: ["physical"], standout: true },
  { id: "translate-notes-offline", group: "Plugins", plan: "Pro", help: "translate-notes", plugin: "translate", threats: ["offline"], standout: true },
  { id: "backup-verification", group: "Sync & portability", plan: "Free", help: "backup-checked", threats: ["server", "offline"], standout: true },
  { id: "encrypted-backup-and-restore", group: "Sync & portability", plan: "Free", help: "restore-backup", threats: ["offline", "server"] },
  { id: "end-to-end-encryption", group: "Privacy", plan: "Free", help: "what-can-you-see", threats: ["server"] },
  { id: "browser-form-filling", group: "Passwords", plan: "Free", help: "browser-extension" },
  { id: "burn-notes", group: "Privacy", plan: "Free", help: "burn-notes", threats: ["phishing", "physical"], standout: true },
  { id: "markdown", group: "Writing", plan: "Free", help: "markdown-folder", threats: ["offline"] },
  { id: "tabs", group: "Writing", plan: "Free", help: "tabs" },
  { id: "side-by-side-editing", group: "Writing", plan: "Free", help: "side-by-side" },
  { id: "table-formulas", group: "Writing", plan: "Pro", help: "table-formulas" },
  { id: "vim-keys", group: "Writing", plan: "Pro", help: "vim-mode" },
  { id: "replace-across-notes", group: "Writing", plan: "Pro", help: "replace-across-notes" },
  { id: "mood-patterns", group: "Journal & wellness", plan: "Free + Pro", help: "what-moves-mood" },
  { id: "review-unexpected-deletions", group: "Privacy", plan: "Free", help: "unexpected-deletions", threats: ["server"], standout: true },
  { id: "section-locks", group: "Privacy", plan: "Free", help: "protect-section", threats: ["physical"], standout: true },
  { id: "standalone-tasks", group: "Planning", plan: "Free + Pro", help: "tasks" },
  { id: "untrusted-device-mode", group: "Privacy", plan: "Free", help: "shared-computer", threats: ["physical"], standout: true },
  { id: "website-passkeys", group: "Passwords", plan: "Free", help: "vault-passkeys" },
  { id: "encrypted-contacts", group: "Planning", plan: "Free", help: "contacts" },
  { id: "pdf-editing", group: "Files & capture", plan: "Pro", help: "edit-pdf" },
  { id: "restore-from-your-own-storage", group: "Sync & portability", plan: "Free", help: "restore-own-storage", threats: ["server", "offline"] },
  { id: "search-inside-files", group: "Search & organization", plan: "Free", help: "search-notes" },
  { id: "automatic-encrypted-backups", group: "Sync & portability", plan: "Free", help: "automatic-backups", threats: ["offline", "server"] },
  { id: "custom-home-dashboard", group: "Search & organization", plan: "Free + Pro", help: "home-widgets" },
  { id: "doctor-pdf", group: "Journal & wellness", plan: "Pro", help: "doctor-pdf" },
  { id: "password-manager-imports", group: "Sync & portability", plan: "Free", help: "import-from-other-apps" },
  { id: "text-in-pictures", group: "Plugins", plan: "Pro", help: "ocr", plugin: "ocr", threats: ["offline"] },
  { id: "vault-health", group: "Passwords", plan: "Free + Pro", help: "vault-health" },
  { id: "bring-your-own-storage", group: "Sync & portability", plan: "Pro", help: "own-storage", threats: ["server", "offline"], standout: true },
  { id: "document-imports", group: "Sync & portability", plan: "Free", help: "import-documents" },
  { id: "encrypted-files", group: "Files & capture", plan: "Free", help: "files" },
  { id: "lunatask-import", group: "Sync & portability", plan: "Free", help: "import-from-other-apps" },
  { id: "journal-imports", group: "Sync & portability", plan: "Free", help: "import-from-other-apps" },
  { id: "sync-verification", group: "Sync & portability", plan: "Free", help: "sync-status", threats: ["server"], standout: true },
  { id: "wellness-trackers", group: "Journal & wellness", plan: "Free", help: "choose-trackers" },
  { id: "vault-totp", group: "Passwords", plan: "Free", help: "vault-totp" },
  { id: "cross-tracker-exploration", group: "Journal & wellness", plan: "Free + Pro", help: "explore-next-day" },
  { id: "custom-vault-items", group: "Passwords", plan: "Free", help: "custom-vault-items" },
  { id: "offline-editing", group: "Sync & portability", plan: "Free", help: "offline", threats: ["offline"] },
  { id: "quick-add", group: "Planning", plan: "Free", help: "ninja-quick-add" },
  { id: "storage-integrity-check", group: "Sync & portability", plan: "Pro", help: "own-storage-backup", threats: ["server"] },
  { id: "tag-and-folder-suggestions", group: "Plugins", plan: "Pro", help: "smart-connections" },
  { id: "tasks-across-notes", group: "Planning", plan: "Free", help: "tasks" },
  { id: "version-history", group: "Sync & portability", plan: "Pro", help: "note-history", home: "plan" },
  { id: "custom-trackers", group: "Journal & wellness", plan: "Pro", help: "custom-trackers" },
  { id: "desktop-ninja-hotkey", group: "Search & organization", plan: "Free", help: "ninja" },
  { id: "device-sync", group: "Sync & portability", plan: "Free + Pro", help: "add-second-device" },
  { id: "duplicate-finder", group: "Plugins", plan: "Pro", help: "duplicate-finder" },
  { id: "interactive-gps-route-maps", group: "Files & capture", plan: "Free", help: "gpx-tracks" },
  { id: "replaced-text-recovery", group: "Sync & portability", plan: "Free", help: "sync-conflicts" },
  { id: "rich-text-and-markdown", group: "Writing", plan: "Free", help: "markdown-support" },
  { id: "save-and-update-logins", group: "Passwords", plan: "Free", help: "save-new-logins" },
  { id: "workout-charts-and-splits", group: "Files & capture", plan: "Free", help: "gpx-tracks" },
  { id: "custodial-sign-in-alerts", group: "Privacy", plan: "Free", help: "threat-model-levels", threats: ["server"], standout: true },
  { id: "markdown-html-and-pdf-export", group: "Sync & portability", plan: "Free", help: "export" },
  { id: "medication-reminders-and-refills", group: "Journal & wellness", plan: "Pro", help: "medication-reminders" },
  { id: "password-strength-analyzer", group: "Passwords", plan: "Free + Pro", help: "vault-health" },
  { id: "payment-cards", group: "Passwords", plan: "Free + Pro", help: "vault" },
  { id: "places-map", group: "Search & organization", plan: "Pro", help: "places-map" },
  { id: "vault-score-widget", group: "Passwords", plan: "Pro", help: "vault-health" },
  { id: "add-only-automation", group: "Tools & design", plan: "Pro", help: "command-line", threats: ["server"], standout: true },
  { id: "cli", group: "Tools & design", plan: "Pro", help: "command-line" },
  { id: "theme-builder", group: "Tools & design", plan: "Pro", help: "custom-themes" },
  { id: "health-readings", group: "Journal & wellness", plan: "Free", help: "health-sync" },
  { id: "location-imports", group: "Sync & portability", plan: "Free", help: "gpx-tracks" },
  { id: "wellness", group: "Journal & wellness", plan: "Free", help: "add-medication" },
  { id: "music-notation", group: "Writing", plan: "Free", help: "music-notation" },
  { id: "remove-noise-from-recordings", group: "Plugins", plan: "Pro", help: "remove-noise", plugin: "cleanup", threats: ["offline"] },
  { id: "search-filters", group: "Search & organization", plan: "Free", help: "search-notes" },
  { id: "spreadsheet-imports", group: "Sync & portability", plan: "Free", help: "import-spreadsheets" },
  { id: "suggested-connections", group: "Search & organization", plan: "Free + Pro", help: "connections" },
  { id: "web-desktop-and-mobile", group: "Sync & portability", plan: "Free", help: "platforms" },
  { id: "word-export", group: "Sync & portability", plan: "Free", help: "export" },
  { id: "calendar", group: "Planning", plan: "Free", help: "calendar" },
  { id: "generated-personas", group: "Passwords", plan: "Free + Pro", help: "personas", threats: ["phishing"], standout: true },
  { id: "kanban", group: "Planning", plan: "Free + Pro", help: "kanban" },
  { id: "eisenhower-matrix", group: "Planning", plan: "Free + Pro", help: "kanban" },
  { id: "medication-schedules", group: "Journal & wellness", plan: "Free", help: "change-dose" },
  { id: "sign-out-safety-checks", group: "Privacy", plan: "Free", help: "sign-out", threats: ["server"] },
  { id: "unreadable-synced-note-recovery", group: "Sync & portability", plan: "Free", help: "sync-conflicts" },
  { id: "rewind", group: "Journal & wellness", plan: "Free", help: "statistics" },
  { id: "writing-and-mood-rhythm", group: "Journal & wellness", plan: "Free", help: "statistics" },
  { id: "canvas", group: "Writing", plan: "Free", help: "canvas", home: "plan" },
  { id: "convert-an-item", group: "Writing", plan: "Free", help: "organize" },
  { id: "drawing-imports", group: "Sync & portability", plan: "Free", help: "import-from-other-apps" },
  { id: "recovery-phrase-changes", group: "Privacy", plan: "Free", help: "phrase-compromised", threats: ["server"] },
  { id: "save-page-as-note", group: "Files & capture", plan: "Free", help: "save-page-as-note" },
  { id: "app-lock", group: "Privacy", plan: "Free", help: "app-lock", threats: ["physical"] },
  { id: "credential-exchange", group: "Sync & portability", plan: "Free", help: "credential-exchange" },
  { id: "interactive-demo", group: "Tools & design", plan: "Free", help: "try-before-signup" },
  { id: "passkey-sign-in", group: "Privacy", plan: "Free", help: "passkey-sign-in", threats: ["server"] },
  { id: "picture-privacy", group: "Files & capture", plan: "Free", help: "image-quality", threats: ["phishing"], standout: true },
  { id: "authenticator-imports", group: "Passwords", plan: "Free", help: "vault-totp" },
  { id: "daily-check-in", group: "Journal & wellness", plan: "Free", help: "daily-check-in" },
  { id: "local-file-compatibility", group: "Writing", plan: "Free", help: "markdown-folder" },
  { id: "local-reminders", group: "Planning", plan: "Pro", help: "reminders" },
  { id: "markdown-folder-import", group: "Sync & portability", plan: "Free", help: "import-from-other-apps" },
  { id: "medication-timeline", group: "Journal & wellness", plan: "Pro", help: "dose-lens" },
  { id: "ninja-quick-actions", group: "Search & organization", plan: "Free", help: "ninja" },
  { id: "per-device-plugin-controls", group: "Plugins", plan: "Free + Pro", help: "plugins" },
  { id: "mobile-widgets", group: "Files & capture", plan: "Free", help: "platforms" },
  { id: "blind-drop", group: "Privacy", plan: "Free", help: "platforms", threats: ["physical"] },
  { id: "widget-mood-and-streak", group: "Journal & wellness", plan: "Free", help: "platforms" },
  { id: "widget-todays-tasks", group: "Planning", plan: "Free", help: "platforms" },
  { id: "widget-pinned-note", group: "Search & organization", plan: "Free", help: "platforms" },
  { id: "quick-capture", group: "Files & capture", plan: "Free", help: "home-widgets" },
  { id: "screen-capture-protection", group: "Privacy", plan: "Free", help: "screen-capture", threats: ["physical"], standout: true },
  { id: "ssh-keys", group: "Passwords", plan: "Free", help: "ssh-keys" },
  { id: "tracker-history", group: "Journal & wellness", plan: "Free", help: "log-missed-day" },
  { id: "calendar-wellness-mark", group: "Planning", plan: "Free", help: "calendar" },
  { id: "filter-by-note-contents", group: "Search & organization", plan: "Free", help: "search-notes" },
  { id: "large-attachments", group: "Files & capture", plan: "Free + Pro", help: "attachment-limits" },
  { id: "recurring-tasks", group: "Planning", plan: "Free", help: "repeating-tasks" },
  { id: "add-to-a-list-from-ninja", group: "Search & organization", plan: "Free", help: "ninja-add-to-list" },
  { id: "automatic-conflict-merging", group: "Sync & portability", plan: "Free", help: "sync-conflicts" },
  { id: "templates", group: "Writing", plan: "Free + Pro", help: "templates" },
  { id: "tracker-exports", group: "Journal & wellness", plan: "Free", help: "tracker-json-csv" },
  { id: "web-clipper", group: "Files & capture", plan: "Free + Pro", help: "save-page-as-note" },
  { id: "dated-notes", group: "Planning", plan: "Free", help: "calendar" },
  { id: "emotions-and-steps-tracking", group: "Journal & wellness", plan: "Free", help: "choose-trackers" },
  { id: "help-inside-ninja", group: "Tools & design", plan: "Free", help: "ninja" },
  { id: "kanban-task-sync", group: "Planning", plan: "Free", help: "kanban" },
  { id: "multilingual-writing", group: "Tools & design", plan: "Free", help: "languages" },
  { id: "open-source-encryption", group: "Privacy", plan: "Free", help: "open-source", threats: ["server"] },
  { id: "recovery-phrase-backup", group: "Privacy", plan: "Free", help: "twelve-word-phrase", threats: ["physical"] },
  { id: "task-and-bookmark-imports", group: "Sync & portability", plan: "Free", help: "import-from-other-apps" },
  { id: "desktop-file-previews", group: "Files & capture", plan: "Free", help: "desktop-file-viewer" },
  { id: "links-from-other-items", group: "Planning", plan: "Free", help: "bookmarks" },
  { id: "mood-factors", group: "Journal & wellness", plan: "Free + Pro", help: "factors" },
  { id: "note-links", group: "Writing", plan: "Free", help: "note-links" },
  { id: "offline-pro-access", group: "Sync & portability", plan: "Pro", help: "pro-offline", threats: ["offline"] },
  { id: "private-reminder-titles", group: "Privacy", plan: "Free + Pro", help: "notification-privacy", threats: ["physical"], standout: true },
  { id: "save-browser-tabs", group: "Files & capture", plan: "Free + Pro", help: "browser-extension" },
  { id: "task-scheduling", group: "Planning", plan: "Free", help: "task-due-dates" },
  { id: "website-icons", group: "Privacy", plan: "Free", help: "website-icons", threats: ["phishing"] },
  { id: "wi-fi-sharing", group: "Passwords", plan: "Free", help: "wifi-sharing" },
  { id: "automatic-text-direction", group: "Writing", plan: "Free", help: "languages" },
  { id: "drawings-and-doodles", group: "Writing", plan: "Free", help: "canvas" },
  { id: "explore-your-graph", group: "Search & organization", plan: "Free", help: "graph-view" },
  { id: "home-layouts-by-space", group: "Tools & design", plan: "Pro", help: "home-widgets" },
  { id: "password-generator", group: "Passwords", plan: "Free + Pro", help: "password-generator" },
  { id: "smart-views", group: "Search & organization", plan: "Free", help: "smart-views" },
  { id: "vault-expiration-dates", group: "Passwords", plan: "Free + Pro", help: "vault-health" },
  { id: "browser-vault-lock", group: "Passwords", plan: "Free", help: "browser-extension-security", threats: ["physical"] },
  { id: "clip-page-sections", group: "Files & capture", plan: "Free", help: "save-page-as-note" },
  { id: "custom-login-fields", group: "Passwords", plan: "Free", help: "vault" },
  { id: "scan-documents", group: "Files & capture", plan: "Free + Pro", help: "scan-documents" },
  { id: "personal-statistics", group: "Journal & wellness", plan: "Free", help: "statistics" },
  { id: "sync-status", group: "Sync & portability", plan: "Free", help: "sync-status" },
  { id: "tasks-from-text", group: "Planning", plan: "Free", help: "checklists" },
  { id: "inline-icons-and-logos", group: "Writing", plan: "Free + Pro", help: "slash-commands" },
  { id: "note-image-export", group: "Sync & portability", plan: "Free", help: "export" },
  { id: "note-pin", group: "Privacy", plan: "Pro", help: "locked-vs-protected", threats: ["physical"] },
  { id: "pin-recovery", group: "Privacy", plan: "Free", help: "forgot-pin" },
  { id: "qr-setup", group: "Privacy", plan: "Free", help: "add-second-device" },
  { id: "email-alias-generator", group: "Passwords", plan: "Free", help: "email-alias", threats: ["phishing"] },
  { id: "extension-keyboard-shortcuts", group: "Passwords", plan: "Free", help: "browser-extension" },
  { id: "guided-password-changes", group: "Passwords", plan: "Free", help: "save-new-logins" },
  { id: "home-layout-presets", group: "Tools & design", plan: "Free", help: "home-widgets" },
  { id: "password-manager-export", group: "Sync & portability", plan: "Free", help: "export" },
  { id: "remote-sign-out", group: "Privacy", plan: "Free", help: "remove-device", threats: ["physical"] },
  { id: "today-summary-strip", group: "Planning", plan: "Free", help: "daily-check-in" },
  { id: "two-factor-sign-in", group: "Privacy", plan: "Free", help: "enable-2fa", threats: ["server"] },
  { id: "voice-notes", group: "Files & capture", plan: "Free", help: "voice-notes" },
  { id: "calendar-subscriptions", group: "Planning", plan: "Free + Pro", help: "calendar-subscribe" },
  { id: "habit-tracking", group: "Journal & wellness", plan: "Free + Pro", help: "habits" },
  { id: "identity-cards", group: "Passwords", plan: "Free", help: "vault" },
  { id: "settings-search", group: "Search & organization", plan: "Free", help: "ninja" },
  { id: "smart-file-import-prompts", group: "Files & capture", plan: "Free", help: "files" },
  { id: "split-a-long-note", group: "Writing", plan: "Free", help: "note-size-limit" },
  { id: "week-in-review", group: "Journal & wellness", plan: "Pro", help: "week-in-review" },
  { id: "year-in-pixels", group: "Journal & wellness", plan: "Free", help: "statistics" },
  { id: "calendar-import-and-export", group: "Sync & portability", plan: "Free", help: "calendar" },
  { id: "capture-page-area", group: "Files & capture", plan: "Free", help: "save-page-as-note" },
  { id: "file-cleanup", group: "Files & capture", plan: "Free", help: "files" },
  { id: "linked-canvas-cards", group: "Writing", plan: "Free", help: "canvas" },
  { id: "sleep-tracking", group: "Journal & wellness", plan: "Free", help: "choose-trackers" },
  { id: "dated-journal", group: "Journal & wellness", plan: "Free", help: "journal" },
  { id: "location-tagging", group: "Search & organization", plan: "Free", help: "places-map" },
  { id: "multi-column-notes", group: "Writing", plan: "Free + Pro", help: "multi-column" },
  { id: "password-history", group: "Passwords", plan: "Pro", help: "note-history" },
  { id: "phone-share-sheet", group: "Files & capture", plan: "Free", help: "share-into-app" },
  { id: "support-diagnostic-report", group: "Tools & design", plan: "Free", help: "contact-support" },
  { id: "task-attachments", group: "Planning", plan: "Free", help: "tasks" },
  { id: "vault-attachments", group: "Passwords", plan: "Pro", help: "custom-vault-items" },
  { id: "vault-search-from-the-address-bar", group: "Passwords", plan: "Free", help: "browser-extension" },
  { id: "all-items-view", group: "Search & organization", plan: "Free", help: "organize" },
  { id: "backlinks", group: "Search & organization", plan: "Free", help: "connections" },
  { id: "link-cleanup", group: "Search & organization", plan: "Free", help: "graph-view" },
  { id: "reading-position-and-jump-pills", group: "Writing", plan: "Free", help: "tabs" },
  { id: "saved-graph-views", group: "Search & organization", plan: "Free", help: "graph-view" },
  { id: "search-result-navigation", group: "Search & organization", plan: "Free", help: "search-notes" },
  { id: "security-questions", group: "Passwords", plan: "Free", help: "vault" },
  { id: "sign-in-provider-records", group: "Passwords", plan: "Free", help: "vault" },
  { id: "slash-commands", group: "Writing", plan: "Free", help: "slash-commands" },
  { id: "app-updates-and-release-floor", group: "Tools & design", plan: "Free", help: "desktop-updates" },
  { id: "background-text-extraction", group: "Plugins", plan: "Free + Pro", help: "plugins" },
  { id: "numbered-drawing-steps", group: "Writing", plan: "Free", help: "markdown-support" },
  { id: "plain-text-preview", group: "Files & capture", plan: "Free", help: "desktop-file-viewer" },
  { id: "text-formatting", group: "Writing", plan: "Free", help: "format-bar" },
  { id: "code-and-math", group: "Writing", plan: "Free", help: "markdown-syntax" },
  { id: "large-note-imports", group: "Sync & portability", plan: "Free", help: "note-size-limit" },
  { id: "move-between-spaces", group: "Search & organization", plan: "Pro", help: "spaces" },
  { id: "pause-sync", group: "Sync & portability", plan: "Free", help: "pause-sync" },
  { id: "repeating-events", group: "Planning", plan: "Free", help: "calendar" },
  { id: "storage-breakdown", group: "Sync & portability", plan: "Free + Pro", help: "storage-usage" },
  { id: "list-and-grid-layouts", group: "Search & organization", plan: "Free", help: "sort-and-group" },
  { id: "folder-groups", group: "Search & organization", plan: "Free", help: "sort-and-group" },
  { id: "nested-folders", group: "Search & organization", plan: "Free + Pro", help: "folders" },
  { id: "task-completion-effects", group: "Planning", plan: "Free", help: "tasks" },
  { id: "usage-counter", group: "Journal & wellness", plan: "Pro", help: "statistics" },
  { id: "block-gap-helper", group: "Writing", plan: "Free", help: "markdown-support" },
  { id: "calendar-default-alerts", group: "Planning", plan: "Free + Pro", help: "reminders" },
  { id: "clipboard-clearing", group: "Privacy", plan: "Free", help: "clear-clipboard", threats: ["physical"], standout: true },
  { id: "configurable-home-widgets", group: "Tools & design", plan: "Free", help: "home-widgets" },
  { id: "mermaid-diagrams", group: "Writing", plan: "Free", help: "markdown-syntax" },
  { id: "on-this-day", group: "Journal & wellness", plan: "Free", help: "home-widgets" },
  { id: "tags", group: "Search & organization", plan: "Free", help: "tags" },
  { id: "touch-gestures-and-pull-to-sync", group: "Tools & design", plan: "Free", help: "platforms" },
  { id: "account-and-device-cleanup", group: "Privacy", plan: "Free", help: "delete-account" },
  { id: "birthdays-and-anniversaries", group: "Planning", plan: "Free", help: "contacts" },
  { id: "click-to-copy-inline-code", group: "Writing", plan: "Free", help: "markdown-syntax" },
  { id: "markdown-file-opener", group: "Writing", plan: "Free", help: "desktop-file-viewer" },
  { id: "settings-backup", group: "Sync & portability", plan: "Free", help: "settings-backup" },
  { id: "site-specific-clips", group: "Files & capture", plan: "Free", help: "save-page-as-note" },
  { id: "toolbar-layout", group: "Writing", plan: "Free + Pro", help: "format-bar" },
  { id: "video-playback", group: "Files & capture", plan: "Free", help: "video-playback" },
  { id: "checklist-cleanup", group: "Planning", plan: "Free", help: "checklists" },
  { id: "docked-panels", group: "Tools & design", plan: "Free", help: "side-by-side" },
  { id: "edit-creation-date", group: "Search & organization", plan: "Free", help: "date-format" },
  { id: "outline-and-folding", group: "Writing", plan: "Free", help: "markdown-support" },
  { id: "plain-json-export", group: "Sync & portability", plan: "Free", help: "export" },
  { id: "reading-layout", group: "Writing", plan: "Free", help: "zen-mode" },
  { id: "restore-store-purchases", group: "Sync & portability", plan: "Free", help: "store-purchases" },
  { id: "web-search-from-notes", group: "Search & organization", plan: "Free", help: "ninja" },
  { id: "upload-manager", group: "Files & capture", plan: "Free", help: "files" },
  { id: "wellness-prompt", group: "Journal & wellness", plan: "Pro", help: "ai-prompt" },
  { id: "archive-and-trash", group: "Search & organization", plan: "Free", help: "archive" },
  { id: "bulk-actions", group: "Search & organization", plan: "Free", help: "organize" },
  { id: "heading-sizes", group: "Writing", plan: "Free", help: "note-font" },
  { id: "ninja-calculator", group: "Tools & design", plan: "Free", help: "ninja" },
  { id: "saved-email-viewer", group: "Files & capture", plan: "Free", help: "desktop-file-viewer" },
  { id: "spoilers-and-copy-boxes", group: "Writing", plan: "Free", help: "spoiler-text" },
  { id: "export-details", group: "Sync & portability", plan: "Free", help: "export" },
  { id: "find-and-replace", group: "Writing", plan: "Free + Pro", help: "find-in-note" },
  { id: "image-captions-and-links", group: "Files & capture", plan: "Free", help: "image-toolbar" },
  { id: "bookmarks", group: "Planning", plan: "Free", help: "bookmarks" },
  { id: "note-shortcuts", group: "Search & organization", plan: "Free", help: "note-links" },
  { id: "picture-and-pdf-viewer", group: "Files & capture", plan: "Free", help: "edit-pdf" },
  { id: "footnotes", group: "Writing", plan: "Free", help: "footnotes" },
  { id: "help-center", group: "Tools & design", plan: "Free", help: "ask-an-ai" },
  { id: "large-type", group: "Passwords", plan: "Free", help: "vault" },
  { id: "line-numbers-and-invisible-characters", group: "Writing", plan: "Free", help: "note-font" },
  { id: "pins-and-favorites", group: "Search & organization", plan: "Free", help: "organize" },
  { id: "resume-where-you-left-off", group: "Search & organization", plan: "Free", help: "tabs" },
  { id: "zen-mode", group: "Writing", plan: "Pro", help: "zen-mode" },
  { id: "copy-and-paste-formats", group: "Writing", plan: "Free", help: "copy-paste-format" },
  { id: "custom-icons-and-colors", group: "Search & organization", plan: "Free + Pro", help: "appearance" },
  { id: "sidebar-controls", group: "Search & organization", plan: "Free", help: "hide-sections" },
  { id: "icon-weight", group: "Tools & design", plan: "Free", help: "appearance" },
  { id: "light-and-dark-modes", group: "Tools & design", plan: "Free", help: "appearance" },
  { id: "open-in-reading-mode", group: "Writing", plan: "Free", help: "zen-mode" },
  { id: "seasonal-themes", group: "Tools & design", plan: "Free", help: "custom-themes" },
  { id: "storage-allowance", group: "Sync & portability", plan: "Free + Pro", help: "free-vs-pro" },
  { id: "theme-gallery", group: "Tools & design", plan: "Free + Pro", help: "custom-themes" },
  { id: "badges-and-callouts", group: "Writing", plan: "Free + Pro", help: "slash-commands" },
  { id: "date-titles-and-timestamps", group: "Writing", plan: "Free", help: "date-format" },
  { id: "full-screen-reading", group: "Writing", plan: "Free", help: "zen-mode" },
  { id: "page-numbering", group: "Writing", plan: "Free", help: "print" },
  { id: "day-counter", group: "Planning", plan: "Free + Pro", help: "statistics" },
  { id: "desktop-navigation", group: "Tools & design", plan: "Free", help: "tabs" },
  { id: "keyboard-shortcuts", group: "Tools & design", plan: "Free", help: "keyboard-shortcuts" },
  { id: "read-only-items", group: "Writing", plan: "Pro", help: "locked-vs-protected" },
  { id: "sort-selected-lines", group: "Writing", plan: "Free", help: "markdown-support" },
  { id: "spell-check", group: "Writing", plan: "Free", help: "spell-check" },
  { id: "alternate-app-icons", group: "Privacy", plan: "Free", help: "app-icon", threats: ["physical"], standout: true },
  { id: "delete-and-archive-confirmations", group: "Tools & design", plan: "Free", help: "archive" },
  { id: "link-controls", group: "Writing", plan: "Free", help: "markdown-syntax" },
  { id: "note-covers", group: "Writing", plan: "Free", help: "note-covers" },
  { id: "connected-accounts", group: "Privacy", plan: "Free", help: "connected-logins" },
  { id: "editor-typography", group: "Writing", plan: "Free", help: "note-font" },
  { id: "wi-fi-uploads", group: "Sync & portability", plan: "Free", help: "wifi-only" },
  { id: "word-counts", group: "Writing", plan: "Free", help: "statistics" },
  { id: "synced-item-limits", group: "Sync & portability", plan: "Free + Pro", help: "storage-usage" },
  { id: "window-zoom", group: "Tools & design", plan: "Free", help: "window-zoom" },
  { id: "desktop-startup-and-tray", group: "Tools & design", plan: "Free", help: "platforms" },
  { id: "clear-formatting", group: "Writing", plan: "Free", help: "copy-paste-format" },
  { id: "format-painter", group: "Writing", plan: "Free", help: "format-bar" },
  { id: "date-time-and-measurement-units", group: "Tools & design", plan: "Free", help: "date-format" },
  { id: "nested-list-numbering", group: "Writing", plan: "Free", help: "appearance" },
  { id: "tell-a-friend", group: "Tools & design", plan: "Free", help: "contact-support" },
  { id: "lorem-ipsum-generator", group: "Writing", plan: "Free", help: "slash-commands" },
  { id: "random-item", group: "Search & organization", plan: "Free", help: "ninja" },
  { id: "automatic-symbols", group: "Writing", plan: "Free", help: "markdown-syntax" },
];

function catalogLookup(dir: URL) {
  const cache = new Map<string, Record<string, unknown>>();
  return (key: string): string | undefined => {
    const colon = key.indexOf(':');
    const ns = colon === -1 ? 'landing' : key.slice(0, colon);
    const path = colon === -1 ? key : key.slice(colon + 1);
    let root = cache.get(ns);
    if (!root) {
      root = JSON.parse(readFileSync(new URL(ns + '.json', dir), 'utf8')) as Record<string, unknown>;
      if (ns === 'landing') {
        Object.assign(root, JSON.parse(readFileSync(new URL('website.json', dir), 'utf8')) as Record<string, unknown>);
      }
      cache.set(ns, root);
    }
    let cur: unknown = root;
    for (const part of path.split('.')) {
      if (cur == null || typeof cur !== 'object' || !(part in cur)) return undefined;
      cur = (cur as Record<string, unknown>)[part];
    }
    return typeof cur === 'string' ? cur : undefined;
  };
}

export function readFeatures(
  registry = readFileSync(new URL('../src/plugins/registry.ts', import.meta.url), 'utf8'),
): Feature[] {
  const plugins = registry.split('export const PLUGINS:')[1]?.split('];')[0] ?? '';
  const plans = new Map(Array.from(plugins.matchAll(/\bid:\s*['"](\w+)['"](?:(?!\bid:)[\s\S])*?\bpro:\s*(true|false)/g),
    m => [m[1]!, m[2] === 'true' ? 'Pro' : 'Free']));
  if (!plans.size || plans.size !== (plugins.match(/\bid:/g) ?? []).length) throw new Error('Cannot read plugin plans');

  const readEn = catalogLookup(new URL('../src/locales/en/', import.meta.url));
  const query = readEn('alpineExamples.smart.query') ?? '';
  const ids = new Set<string>();
  const out: Feature[] = [];

  for (const row of FEATURES) {
    const { id, group, plan, help, home, plugin, standout } = row;
    const threats = row.threats ?? [];
    if (!id || !/^[a-z][a-z0-9-]*$/.test(id) || ids.has(id) || !help || !/^[a-z0-9-]+$/.test(help) ||
        !GROUPS.has(group) || !PLANS.has(plan)) {
      throw new Error('Invalid feature or duplicate ID in inventory.ts: ' + id);
    }
    if (threats.some(t => !THREATS.has(t)) || new Set(threats).size !== threats.length) {
      throw new Error('Invalid or duplicate threat model in inventory.ts: ' + id);
    }
    if (standout && !threats.length) {
      throw new Error('Standout defense needs a threat model in inventory.ts: ' + id);
    }
    ids.add(id);
    if (plugin) {
      if (plans.get(plugin) !== plan || group !== 'Plugins') {
        throw new Error('Check the plugin and plan in inventory.ts: ' + id);
      }
      plans.delete(plugin);
    }
    const tourName = 'alpineTour.name.' + id;
    const nameKey = SHARED_FEATURE_NAMES[id] ?? (readEn(tourName) !== undefined ? tourName : 'alpineFeatures.name.' + id);
    const name = readEn(nameKey);
    const description = readEn('alpineFeatures.description.' + id);
    const intro = home ? readEn('alpineTour.intro.' + id)?.replace('{{query}}', query) : undefined;
    if (!name || !description || (home && !intro)) {
      throw new Error('Missing English copy for feature: ' + id);
    }
    out.push({ id, name, group, description, plan, help, home, intro, threats, ...(standout ? { standout } : {}), ...(plugin ? { plugin } : {}) });
  }
  for (const ref of [...DEFENSE_SPOTLIGHTS, ...HOME_TEASER_FEATURES, ...HOME_MORE_DEFENSES]) {
    if (!ids.has(ref)) throw new Error('Unknown defense spotlight ID in inventory.ts: ' + ref);
  }
  if (plans.size) throw new Error('Missing plugins in inventory.ts: ' + [...plans.keys()].join(', '));
  return out;
}
