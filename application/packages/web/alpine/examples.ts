import { escapeHtml as esc } from '../src/escapeHtml.ts';
import { GUIDE_META } from '../src/guides.ts';
import { helpPath } from '../src/localeRoutes.ts';
import { NINJA_SHOTS } from '../src/ninjaShots.ts';
import { arrow, siteCopy } from './shell.ts';
import * as dates from './widgets/calendar.ts';
import * as dashboard from './widgets/custom-home-dashboard.ts';
import * as graph from './widgets/graph-view.ts';
import * as route from './widgets/interactive-gps-route-maps.ts';
import * as generator from './widgets/password-generator.ts';
import * as filters from './widgets/search-filters.ts';
import * as table from './widgets/table-formulas.ts';
import * as pixels from './widgets/year-in-pixels.ts';
import * as canvas from './widgets/canvas.ts';
import * as history from './widgets/version-history.ts';
import * as passwords from './widgets/password-manager.ts';
import * as sharedSpaces from './widgets/shared-spaces.ts';
import * as themeBuilder from './widgets/theme-builder.ts';
import * as ninjaCalculator from './widgets/ninja-calculator.ts';
import * as findAndReplace from './widgets/find-and-replace.ts';
import * as outlineAndFolding from './widgets/outline-and-folding.ts';
import * as recurringTasks from './widgets/recurring-tasks.ts';
import * as habitTracking from './widgets/habit-tracking.ts';
import * as clipPageSections from './widgets/clip-page-sections.ts';
import * as backlinks from './widgets/backlinks.ts';
import * as dayCounter from './widgets/day-counter.ts';
import * as wordCounts from './widgets/word-counts.ts';
import * as automaticSymbols from './widgets/automatic-symbols.ts';
import * as loremIpsumGenerator from './widgets/lorem-ipsum-generator.ts';
import * as spoilersAndCopyBoxes from './widgets/spoilers-and-copy-boxes.ts';
import * as largeType from './widgets/large-type.ts';
import * as usageCounter from './widgets/usage-counter.ts';
import * as medicationRefills from './widgets/medication-reminders-and-refills.ts';
import * as nestedListNumbering from './widgets/nested-list-numbering.ts';
import * as readingLayout from './widgets/reading-layout.ts';
import * as sortSelectedLines from './widgets/sort-selected-lines.ts';
import * as editorTypography from './widgets/editor-typography.ts';
import * as pageNumbering from './widgets/page-numbering.ts';
import * as privateReminderTitles from './widgets/private-reminder-titles.ts';
import * as readOnlyItems from './widgets/read-only-items.ts';
import * as lineNumbersInvisibles from './widgets/line-numbers-and-invisible-characters.ts';
import * as footnotes from './widgets/footnotes.ts';
import * as badgesAndCallouts from './widgets/badges-and-callouts.ts';
import * as multiColumnNotes from './widgets/multi-column-notes.ts';
import * as clearFormatting from './widgets/clear-formatting.ts';
import * as splitALongNote from './widgets/split-a-long-note.ts';
import * as zenMode from './widgets/zen-mode.ts';
import * as slashCommands from './widgets/slash-commands.ts';
import * as dateTimeUnits from './widgets/date-time-and-measurement-units.ts';
import * as checklistCleanup from './widgets/checklist-cleanup.ts';
import * as tasksFromText from './widgets/tasks-from-text.ts';
import * as tasksAcrossNotes from './widgets/tasks-across-notes.ts';
import * as kanbanTaskSync from './widgets/kanban-task-sync.ts';
import * as addToListNinja from './widgets/add-to-a-list-from-ninja.ts';
import * as tagsWidget from './widgets/tags.ts';
import * as nestedFolders from './widgets/nested-folders.ts';
import * as smartViews from './widgets/smart-views.ts';
import * as headingSizes from './widgets/heading-sizes.ts';
import * as fullScreenReading from './widgets/full-screen-reading.ts';
import * as windowZoom from './widgets/window-zoom.ts';
import * as copyAndPasteFormats from './widgets/copy-and-paste-formats.ts';
import * as lightAndDarkModes from './widgets/light-and-dark-modes.ts';
import * as multilingualWriting from './widgets/multilingual-writing.ts';
import * as openInReadingMode from './widgets/open-in-reading-mode.ts';
import * as pauseSync from './widgets/pause-sync.ts';
import * as sleepTracking from './widgets/sleep-tracking.ts';
import * as moodFactors from './widgets/mood-factors.ts';
import * as healthReadings from './widgets/health-readings.ts';
import * as dailyCheckIn from './widgets/daily-check-in.ts';
import * as onThisDay from './widgets/on-this-day.ts';
import * as weekInReview from './widgets/week-in-review.ts';
import * as medicationSchedules from './widgets/medication-schedules.ts';
import * as wellnessPrompt from './widgets/wellness-prompt.ts';
import * as vaultTotp from './widgets/vault-totp.ts';
import * as emailAliasGenerator from './widgets/email-alias-generator.ts';
import * as vaultHealth from './widgets/vault-health.ts';
import * as lookalikeSiteWarning from './widgets/lookalike-site-warning.ts';
import * as wifiSharing from './widgets/wi-fi-sharing.ts';
import * as securityQuestions from './widgets/security-questions.ts';
import * as appLock from './widgets/app-lock.ts';
import * as duressPin from './widgets/duress-pin.ts';
import * as offlineEditing from './widgets/offline-editing.ts';
import * as exportDetails from './widgets/export-details.ts';
import * as spellCheck from './widgets/spell-check.ts';
import * as sectionLocks from './widgets/section-locks.ts';
import * as sidebarControls from './widgets/sidebar-controls.ts';
import * as pinsAndFavorites from './widgets/pins-and-favorites.ts';
import * as notePin from './widgets/note-pin.ts';
import * as archiveAndTrash from './widgets/archive-and-trash.ts';
import * as drawingsAndDoodles from './widgets/drawings-and-doodles.ts';
import * as numberedDrawingSteps from './widgets/numbered-drawing-steps.ts';
import * as mermaidDiagrams from './widgets/mermaid-diagrams.ts';
import * as musicNotation from './widgets/music-notation.ts';
import * as vimKeys from './widgets/vim-keys.ts';
import * as templatesWidget from './widgets/templates.ts';
import * as replaceAcrossNotes from './widgets/replace-across-notes.ts';
import * as richTextAndMarkdown from './widgets/rich-text-and-markdown.ts';
import * as webClipper from './widgets/web-clipper.ts';
import * as capturePageArea from './widgets/capture-page-area.ts';
import * as workoutChartsAndSplits from './widgets/workout-charts-and-splits.ts';
import * as picturePrivacy from './widgets/picture-privacy.ts';
import * as scanDocuments from './widgets/scan-documents.ts';
import * as plainTextPreview from './widgets/plain-text-preview.ts';
import * as spacesWidget from './widgets/spaces.ts';
import * as bulkActions from './widgets/bulk-actions.ts';
import * as listAndGridLayouts from './widgets/list-and-grid-layouts.ts';
import * as customIconsAndColors from './widgets/custom-icons-and-colors.ts';
import * as filterByNoteContents from './widgets/filter-by-note-contents.ts';
import * as randomItem from './widgets/random-item.ts';
import * as tabsWidget from './widgets/tabs.ts';
import * as sideBySideEditing from './widgets/side-by-side-editing.ts';
import * as convertAnItem from './widgets/convert-an-item.ts';
import * as dockedPanels from './widgets/docked-panels.ts';
import * as endToEndEncryption from './widgets/end-to-end-encryption.ts';
import * as automaticConflictMerging from './widgets/automatic-conflict-merging.ts';
import * as storageBreakdown from './widgets/storage-breakdown.ts';
import * as replacedTextRecovery from './widgets/replaced-text-recovery.ts';
import * as markdownHtmlPdfExport from './widgets/markdown-html-and-pdf-export.ts';
import * as syncStatus from './widgets/sync-status.ts';
import * as choiceOfKeyCustody from './widgets/choice-of-key-custody.ts';
import * as inactivityDeletion from './widgets/inactivity-deletion.ts';
import * as clipboardClearing from './widgets/clipboard-clearing.ts';
import * as recoveryPhraseBackup from './widgets/recovery-phrase-backup.ts';
import * as reviewUnexpectedDeletions from './widgets/review-unexpected-deletions.ts';
import * as tagAndFolderSuggestions from './widgets/tag-and-folder-suggestions.ts';
import * as duplicateFinder from './widgets/duplicate-finder.ts';
import * as perDevicePluginControls from './widgets/per-device-plugin-controls.ts';
import * as textInPictures from './widgets/text-in-pictures.ts';
import * as savedEmailViewer from './widgets/saved-email-viewer.ts';
import * as datedNotes from './widgets/dated-notes.ts';
import * as localReminders from './widgets/local-reminders.ts';
import * as taskAttachments from './widgets/task-attachments.ts';
import * as noteCovers from './widgets/note-covers.ts';
import * as linksFromOtherItems from './widgets/links-from-other-items.ts';
import * as encryptedContacts from './widgets/encrypted-contacts.ts';
import * as customTrackers from './widgets/custom-trackers.ts';
import * as wellnessTrackers from './widgets/wellness-trackers.ts';
import * as trackerExports from './widgets/tracker-exports.ts';
import * as datedJournal from './widgets/dated-journal.ts';
import * as birthdaysAndAnniversaries from './widgets/birthdays-and-anniversaries.ts';
import * as taskCompletionEffects from './widgets/task-completion-effects.ts';
import * as personalStatistics from './widgets/personal-statistics.ts';
import * as trackerHistory from './widgets/tracker-history.ts';
import * as standaloneTasks from './widgets/standalone-tasks.ts';
import * as bookmarksWidget from './widgets/bookmarks.ts';
import * as dateTitlesAndTimestamps from './widgets/date-titles-and-timestamps.ts';
import * as linkControls from './widgets/link-controls.ts';
import * as noteLinks from './widgets/note-links.ts';
import * as textFormatting from './widgets/text-formatting.ts';
import * as medicationTimeline from './widgets/medication-timeline.ts';
import * as doctorPdf from './widgets/doctor-pdf.ts';
import * as homeLayoutsBySpace from './widgets/home-layouts-by-space.ts';
import * as desktopNavigation from './widgets/desktop-navigation.ts';
import * as helpInsideNinja from './widgets/help-inside-ninja.ts';
import * as configurableHomeWidgets from './widgets/configurable-home-widgets.ts';
import * as linkedCanvasCards from './widgets/linked-canvas-cards.ts';
import * as keyboardShortcuts from './widgets/keyboard-shortcuts.ts';
import * as codeAndMath from './widgets/code-and-math.ts';
import * as toolbarLayout from './widgets/toolbar-layout.ts';
import * as linkCleanup from './widgets/link-cleanup.ts';
import * as allItemsView from './widgets/all-items-view.ts';
import * as locationTagging from './widgets/location-tagging.ts';
import * as imageCaptionsAndLinks from './widgets/image-captions-and-links.ts';
import * as taskScheduling from './widgets/task-scheduling.ts';
import * as repeatingEvents from './widgets/repeating-events.ts';
import * as exploreYourGraph from './widgets/explore-your-graph.ts';
import * as searchResultNavigation from './widgets/search-result-navigation.ts';
import * as suggestedConnections from './widgets/suggested-connections.ts';
import * as savedGraphViews from './widgets/saved-graph-views.ts';
import * as ninjaQuickActions from './widgets/ninja-quick-actions.ts';
import * as placesMap from './widgets/places-map.ts';
import * as fileCleanup from './widgets/file-cleanup.ts';
import * as quickCapture from './widgets/quick-capture.ts';
import * as saveBrowserTabs from './widgets/save-browser-tabs.ts';
import * as siteSpecificClips from './widgets/site-specific-clips.ts';
import * as uploadManager from './widgets/upload-manager.ts';
import * as savePageAsNote from './widgets/save-page-as-note.ts';
import * as customVaultItems from './widgets/custom-vault-items.ts';
import * as passwordHistory from './widgets/password-history.ts';
import * as sshKeys from './widgets/ssh-keys.ts';
import * as formDestinationWarning from './widgets/form-destination-warning.ts';
import * as deviceSync from './widgets/device-sync.ts';
import * as remoteSignOut from './widgets/remote-sign-out.ts';
import * as generatedPersonas from './widgets/generated-personas.ts';
import * as vaultExpirationDates from './widgets/vault-expiration-dates.ts';
import * as customLoginFields from './widgets/custom-login-fields.ts';
import * as identityCards from './widgets/identity-cards.ts';
import * as settingsBackup from './widgets/settings-backup.ts';
import * as automaticEncryptedBackups from './widgets/automatic-encrypted-backups.ts';
import * as alternateAppIcons from './widgets/alternate-app-icons.ts';
import * as themeGallery from './widgets/theme-gallery.ts';
import * as searchInsideFiles from './widgets/search-inside-files.ts';
import * as encryptedFiles from './widgets/encrypted-files.ts';
import * as voiceNotes from './widgets/voice-notes.ts';
import * as recoveryPhraseChanges from './widgets/recovery-phrase-changes.ts';
import * as appUpdatesAndReleaseFloor from './widgets/app-updates-and-release-floor.ts';
import * as automaticTextDirection from './widgets/automatic-text-direction.ts';
import * as blockGapHelper from './widgets/block-gap-helper.ts';
import * as calendarDefaultAlerts from './widgets/calendar-default-alerts.ts';
import * as calendarWellnessMark from './widgets/calendar-wellness-mark.ts';
import * as clickToCopyInlineCode from './widgets/click-to-copy-inline-code.ts';
import * as crossTrackerExploration from './widgets/cross-tracker-exploration.ts';
import * as custodialSignInAlerts from './widgets/custodial-sign-in-alerts.ts';
import * as deleteAndArchiveConfirmations from './widgets/delete-and-archive-confirmations.ts';
import * as emotionsAndStepsTracking from './widgets/emotions-and-steps-tracking.ts';
import * as extensionKeyboardShortcuts from './widgets/extension-keyboard-shortcuts.ts';
import * as homeLayoutPresets from './widgets/home-layout-presets.ts';
import * as iconWeight from './widgets/icon-weight.ts';
import * as inlineIconsAndLogos from './widgets/inline-icons-and-logos.ts';
import * as moveBetweenSpaces from './widgets/move-between-spaces.ts';
import * as passwordStrengthAnalyzer from './widgets/password-strength-analyzer.ts';
import * as paymentCards from './widgets/payment-cards.ts';
import * as readingPositionAndJumpPills from './widgets/reading-position-and-jump-pills.ts';
import * as restoreStorePurchases from './widgets/restore-store-purchases.ts';
import * as seasonalThemes from './widgets/seasonal-themes.ts';
import * as settingsSearch from './widgets/settings-search.ts';
import * as signOutSafetyChecks from './widgets/sign-out-safety-checks.ts';
import * as smartFileImportPrompts from './widgets/smart-file-import-prompts.ts';
import * as supportDiagnosticReport from './widgets/support-diagnostic-report.ts';
import * as syncVerification from './widgets/sync-verification.ts';
import * as tellAFriend from './widgets/tell-a-friend.ts';
import * as todaySummaryStrip from './widgets/today-summary-strip.ts';
import * as touchGesturesAndPullToSync from './widgets/touch-gestures-and-pull-to-sync.ts';
import * as unreadableSyncedNoteRecovery from './widgets/unreadable-synced-note-recovery.ts';
import * as untrustedDeviceMode from './widgets/untrusted-device-mode.ts';
import * as vaultScoreWidget from './widgets/vault-score-widget.ts';
import * as webSearchFromNotes from './widgets/web-search-from-notes.ts';
import * as websiteIcons from './widgets/website-icons.ts';
import * as writingAndMoodRhythm from './widgets/writing-and-mood-rhythm.ts';
import { icon, switcher, task, type Translate } from './widgetParts.ts';

const search = icon('M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5');
const mic = icon('M9 5a3 3 0 1 1 6 0v7a3 3 0 1 1-6 0zM5 11a7 7 0 1 0 14 0M12 18v4');
const lock = icon('M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3');
const folder = icon('M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z');
const spark = icon('m10 5 2.2 6 5.8 2-5.8 2-2.2 6-2.2-6L2 13l5.8-2ZM19 2v6m-3-3h6');
const note = icon('M5 3h10l4 4v14H5zM14 3v5h5M9 12h6m-6 4h4');
const calendar = icon('M4 5h16v16H4zM8 3v5m8-5v5M4 10h16');
const check = icon('m5 12 4 4L19 6');

function choices(label: string, items: [string, string][]) {
  return `${switcher(label, items.map(([name]) => name))}
    <div class="ex-results" aria-live="polite">${items.map(([, content], i) =>
      `<div${i ? ' hidden' : ''}>${content}</div>`).join('')}</div>`;
}

type SiteCopy = ReturnType<typeof siteCopy>;

function marked(text: string) {
  return esc(text).replace('&lt;mark&gt;', '<mark>').replace('&lt;/mark&gt;', '</mark>');
}

function quickAdd(copy: SiteCopy) {
  const { t, language } = copy;
  const words = copy.getResourceBundle(language, 'quickAdd').words;
  const friday = new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2026, 9, 16))).toLocaleLowerCase(language);
  const tomorrow = new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(1, 'day');
  const value = [t('looks:icons.train'), friday, language === 'en' ? '8am' : '08:00', t('ninja.q2ChipAlert')].join(' ');
  const placeholder = [t('alpineExamples.ninja.picnic'), tomorrow, language === 'en' ? '2pm' : '14:00'].join(' ');
  const hint = t('alpineExamples.ninja.try', { example: placeholder, interpolation: { escapeValue: false } });
  return `<div class="ex-add" data-locale="${esc(language)}" data-words="${esc(JSON.stringify(words))}"
    data-untitled="${esc(t('common:state.untitled'))}" data-hint="${esc(hint)}">
    <label>${calendar}<span>+</span><input type="text" dir="auto" autocomplete="off" spellcheck="false" maxlength="110"
      value="${esc(value)}" placeholder="${esc(placeholder)}" aria-label="${esc(t('alpineExamples.ninja.input'))}"></label>
    <div class="ex-tokens"></div>
    <output></output><button type="button" class="ex-link">${esc(t('alpine.reset'))}</button>
  </div>`;
}

function ninja(copy: SiteCopy) {
  const { t, language } = copy;
  const shots = NINJA_SHOTS.map(({ key }) => ({
    src: `/marketing/alpine/ninja/light/${key}.webp`, dark: `/marketing/alpine/ninja/dark/${key}.webp`,
    alt: t('ninja.shots.' + key), big: true,
  }));
  const bread = t('looks:icons.bread');
  const cheese = t('looks:icons.cheese');
  const picnic = t('alpineExamples.ninja.picnic');
  const command = `<bdi>${esc(bread)}</bdi>, <bdi>${esc(cheese.toLocaleLowerCase(language))}</bdi> &gt;&gt; <bdi>${esc(picnic.toLocaleLowerCase(language))}</bdi>`;
  return `${choices(t('alpineExamples.ninja.label'), [
    [t('notes:newMenu.event'), quickAdd(copy)],
    [t('shell:tagsRail.tasks'), `<b class="ex-query">${check}<span dir="ltr">${command}</span></b>
      <b>${esc(picnic)}</b>${task(bread)}${task(cheese)}`],
    [t('common:actions.search'), `<b class="ex-query">${search}${esc(t('alpineExamples.ninja.lake'))}</b><b>${esc(t('alpineExamples.ninja.name'))}</b>
      <p>${marked(t('alpineExamples.ninja.trail'))}</p>`],
  ])}<button class="ex-link" type="button" data-shots="${esc(JSON.stringify(shots))}" data-ninja-shot="0">${esc(t('alpineExamples.ninja.shots'))} ${arrow}</button>`;
}

function imports({ t, language }: SiteCopy) {
  const steps = ['apple-notes', 'google-keep', 'evernote', 'notion', 'obsidian', 'standard-notes'];
  return `<label for="import-preview">${esc(t('alpineExamples.imports.label'))}</label>
    <select id="import-preview">${steps.map(id => `<option>${esc(GUIDE_META[id]!.name)}</option>`).join('')}</select>
    <div class="ex-results" aria-live="polite">${steps.map((id, i) => {
      const { name, icon } = GUIDE_META[id]!;
      const guide = t('alpineExamples.imports.guide', { app: name, interpolation: { escapeValue: false } });
      return `<div${i ? ' hidden' : ''}><div class="ex-route"><img loading="lazy" src="/help/icons/${esc(icon!)}" alt="${esc(name)}" width="30" height="30">${arrow}
        <img loading="lazy" src="/favicon.svg" alt="PrivacyNotes" width="32" height="32"></div>
        <p>${esc(t('alpineExamples.imports.' + id))}</p><a class="ex-link" href="${helpPath(language)}/import/${id}">${esc(guide)} ${arrow}</a></div>`;
    }).join('')}</div>`;
}

function voice({ t }: SiteCopy) {
  const wave = Array.from({ length: 64 }, (_, i) => {
    const height = Math.round(4 + 34 * Math.abs(Math.sin(i * 0.23) * Math.cos(i * 0.91)));
    return `<path d="M${2 + i * 5} ${20 - height / 2}v${height}"/>`;
  });
  return `<b class="ex-line">${mic} ${esc(t('alpineExamples.voice.title'))} <small dir="ltr">0:06</small></b>
    <svg class="ex-wave" viewBox="0 0 320 40" aria-hidden="true">${wave.join('')}</svg>
    <div data-voice><p>${esc(t('alpineExamples.voice.sample'))}</p>
      <button type="button" class="btn btn-primary btn-small">${esc(t('alpineExamples.voice.show'))}</button></div>
    <div data-transcript hidden><label>${esc(t('alpineExamples.voice.label'))}<textarea rows="3" maxlength="200" dir="auto" spellcheck="false">${esc(t('alpineExamples.voice.text'))}</textarea></label>
      <button type="button" class="ex-link">${esc(t('alpineExamples.voice.back'))}</button></div>`;
}

function smart({ t }: SiteCopy) {
  return `<div class="ex-line">${search}<b>${esc(t('alpineExamples.smart.query'))}</b></div>${choices(t('notes:search.modeLabel'), [
    [t('notes:search.modeSmart'), `<div class="ex-hit"><img src="/onboarding/japan.webp" width="88" height="82" loading="lazy" alt="${esc(t('alpineExamples.smart.image'))}">
      <div><b>${esc(t('alpineExamples.smart.title'))}</b><p>${marked(t('alpineExamples.smart.receipt'))}</p></div></div>
      <span class="ex-line">${spark} ${esc(t('alpineExamples.smart.related'))}</span>`],
    [t('notes:search.modeExact'), `<div class="ex-empty">${search}<b>${esc(t('alpineExamples.smart.empty'))}</b><p>${esc(t('alpineExamples.smart.help'))}</p></div>`],
  ])}`;
}

function local({ t }: SiteCopy) {
  const device = (image: string, name: string, title: string) =>
    `<div>${icon(image)}<b>${esc(name)}</b><span>${esc(title)}</span></div>`;
  const notes = t('alpineExamples.local.notes');
  const laptop = device('M4 5h16v12H4zM2 20h20', t('looks:icons.laptop'), notes);
  const phone = (title: string) => device('M7 2h10v20H7zM11 18h2', t('shell:contacts.groupPhone'), title);
  return choices(t('alpineExamples.local.label'), [
    [t('settings:syncStatus.localOnly'), `<div class="ex-devices">${laptop}${lock}${phone(t('alpineExamples.local.none'))}</div>
      <p>${esc(t('alpineExamples.local.stay'))}</p>`],
    [t('alpineExamples.local.sync'), `<div class="ex-devices">${laptop}${icon('M3 9h18l-4-4m4 10H3l4 4')}${phone(notes)}</div>
      <p>${esc(t('alpineExamples.local.connect'))}</p>`],
  ]);
}

function markdown({ t }: SiteCopy) {
  const title = esc(t('notes:templates.starter.packingName'));
  const tickets = t('alpineExamples.markdown.tickets');
  const boots = t('alpineExamples.markdown.boots');
  return `<b class="ex-line">${folder} <bdi>${esc(t('alpineExamples.markdown.file'))}</bdi></b>${choices(t('alpineExamples.markdown.label'), [
    [t('importExport:preview.previewLabel'), `<b>${title}</b>${task(tickets, true)}${task(boots)}`],
    [t('shell:markdown.modeSource'), `<pre dir="ltr"># ${title}\n\n- [x] ${esc(tickets)}\n- [ ] ${esc(boots)}</pre>`],
  ])}`;
}

export function quotedArg(value: string) {
  return '"' + value.replace(/["$\\`]/g, '\\$&') + '"';
}

export function commitsCommand(title: string) {
  return `git log -15 | privacynotes save --title ${quotedArg(title)} --tag dev`;
}

function cli({ t }: SiteCopy) {
  const commits = t('alpineExamples.cli.commits');
  const agent = t('shell:cli.folderName');
  const prompts: [string, string, string][] = [
    [t('alpineExamples.cli.script'), `<code dir="ltr">$ ${esc(commitsCommand(commits))}</code><br><br>`, commits],
    [agent, `<p>${esc(t('cli.agentAsk'))}</p>`, t('alpineExamples.cli.summary')],
    ['MCP', `<p>${esc(t('cli.appAsk'))}</p>`, t('alpineExamples.cli.call')],
  ];
  return choices(t('alpineExamples.cli.label'), prompts.map(([label, prompt, title]): [string, string] => [label,
    `<div class="ex-terminal">${prompt}<b>${check} ${esc(t('alpineExamples.cli.encrypted'))}</b></div>
    <span class="ex-line">${folder} ${esc(agent)} ${arrow} ${esc(title)}</span>`]));
}

function reminders({ t }: SiteCopy) {
  const take = esc(t('alpineExamples.reminders.take'));
  const taken = esc(t('meds.tileTaken'));
  const labels = ['morning', 'afternoon', 'evening'];
  const count = esc(t('meds.todayCount', { total: labels.length })).replace('{{taken}}', '<output data-taken>1</output>');
  return `<div data-doses data-take-label="${take}" data-taken-label="${taken}"><b>${esc(t('heroCard.today'))} · ${count}</b>
    ${labels.map((name, i) => `<div class="dose${i ? '' : ' taken'}">
      ${esc(t('alpineExamples.reminders.' + name))} <button type="button" disabled aria-pressed="${!i}">${i ? take : taken}</button></div>`).join('')}</div>`;
}

function kanban({ t }: SiteCopy) {
  const columns = [t('editor:kanban.todo'), t('heroApp.canvas.b3'), t('editor:kanban.done')];
  const cards = [t('alpineExamples.kanban.snacks'), t('looks:icons.camera'), t('alpineExamples.kanban.tickets')];
  return `<b class="ex-line">${note} ${esc(t('alpineExamples.kanban.title'))}</b><div class="ex-board" data-moved="${esc(t('alpineExamples.kanban.moved'))}">
    ${columns.map((name, i) => `<div><b>${esc(name)}</b><button type="button">${esc(cards[i]!)}</button></div>`).join('')}
    </div><span class="sr" aria-live="polite"></span>`;
}

function mood({ t }: SiteCopy) {
  const bar = (label: string, value: number) => `<div class="ex-mood">${esc(label)} <meter aria-label="${esc(label)}" min="1" max="10" value="${value}"></meter> <bdi dir="ltr">${value} / 10</bdi></div>`;
  const bars = (withWalk: number, without: number) => `<b>${esc(t('alpineExamples.mood.title'))}</b>
    ${bar(t('alpineExamples.mood.walk'), withWalk)}${bar(t('alpineExamples.mood.noWalk'), without)}`;
  return choices(t('alpineExamples.mood.label'), [[t('stats:wellness.effects.sameDay'), bars(8, 6)], [t('stats:wellness.effects.nextDay'), bars(7, 7)]]);
}

function pdf({ t }: SiteCopy) {
  return `<div class="ex-page"><div><b>${esc(t('alpineExamples.pdf.title'))}</b><span>${esc(t('alpineExamples.pdf.route'))}</span>
    <img src="/onboarding/alpine-lake.webp" loading="lazy" width="120" height="64" alt="${esc(t('alpine.lakeAlt'))}"></div></div>
    <button class="btn btn-outline btn-small" type="button">${esc(t('alpineExamples.pdf.rotate'))} ${icon('M21 11a9 9 0 1 0-3 8M21 4v7h-7')}</button>
    <output class="sr" data-angle="${esc(t('alpineExamples.pdf.angle'))}"></output>`;
}

function translation({ t, language }: SiteCopy) {
  const names = new Intl.DisplayNames(language, { type: 'language' });
  const targets = ['de', 'fr', 'es', 'en'].filter(code => code !== language).slice(0, 3);
  return `<div class="ex-query">${note} ${esc(t('alpineExamples.translation.message'))}</div>` +
    choices(t('alpineExamples.translation.label'), targets.map(code => [
      names.of(code)!, `<b lang="${code}" dir="auto">${esc(siteCopy(code).t('alpineExamples.translation.message'))}</b>`,
    ]));
}

function burn({ t }: SiteCopy) {
  return `<b class="ex-line">${lock} ${esc(t('alpineExamples.burn.title'))}</b>
    <div class="ex-burn" aria-live="polite"><p>${esc(t('alpineExamples.burn.intro'))}</p>
      <p hidden>${esc(t('alpineExamples.burn.note'))}</p>
      <p hidden>${esc(t('alpineExamples.burn.expired'))}</p></div>
    <button class="btn btn-small btn-primary" type="button" data-close="${esc(t('alpineExamples.burn.close'))}" data-reset="${esc(t('alpine.reset'))}">${esc(t('alpineExamples.burn.open'))}</button>`;
}

type Example =
  | { render: (copy: SiteCopy) => string; tip: string; symbol?: string }
  | { render: (t: Translate, locale: string) => string; symbol: string };
export const examples = new Map<string, Example>([
  ['smart-connections', { render: smart, symbol: spark, tip: 'alpineTour.tip.smart-connections' }],
  ['ninja', { render: ninja, symbol: icon('M9 9H6a3 3 0 1 1 3-3v12a3 3 0 1 1-3-3h12a3 3 0 1 1-3 3V6a3 3 0 1 1 3 3z'), tip: 'alpineTour.tip.ninja' }],
  ['voice-to-text', { render: voice, symbol: mic, tip: 'alpineTour.tip.voice-to-text' }],
  ['password-manager', passwords],
  ['local-only-vault', { render: local, symbol: lock, tip: 'alpineTour.tip.local-only-vault' }],
  ['imports', { render: imports, symbol: folder, tip: 'alpineTour.tip.imports' }],
  ['quick-add', { render: quickAdd, tip: 'alpineExamples.tip.quick-add' }],
  ['mood-patterns', { render: mood, tip: 'alpineExamples.tip.mood-patterns' }],
  ['pdf-editing', { render: pdf, tip: 'alpineExamples.tip.pdf-editing' }],
  ['translate-notes-offline', { render: translation, tip: 'alpineExamples.tip.translate-notes-offline' }],
  ['burn-notes', { render: burn, tip: 'alpineExamples.tip.burn-notes' }],
  ['calendar', dates],
  ['custom-home-dashboard', dashboard],
  ['graph-view', graph],
  ['interactive-gps-route-maps', route],
  ['password-generator', generator],
  ['search-filters', filters],
  ['table-formulas', table],
  ['year-in-pixels', pixels],
  ['shared-spaces', sharedSpaces],
  ['canvas', canvas],
  ['version-history', history],
  ['markdown', { render: markdown, tip: 'alpineExamples.tip.markdown' }],
  ['cli', { render: cli, tip: 'alpineExamples.tip.cli' }],
  ['wellness', { render: reminders, tip: 'alpineExamples.tip.wellness' }],
  ['kanban', { render: kanban, tip: 'alpineExamples.tip.kanban' }],
  ['theme-builder', themeBuilder],
  ['ninja-calculator', ninjaCalculator],
  ['find-and-replace', findAndReplace],
  ['outline-and-folding', outlineAndFolding],
  ['recurring-tasks', recurringTasks],
  ['habit-tracking', habitTracking],
  ['clip-page-sections', clipPageSections],
  ['backlinks', backlinks],
  ['day-counter', dayCounter],
  ['word-counts', wordCounts],
  ['automatic-symbols', automaticSymbols],
  ['lorem-ipsum-generator', loremIpsumGenerator],
  ['spoilers-and-copy-boxes', spoilersAndCopyBoxes],
  ['large-type', largeType],
  ['usage-counter', usageCounter],
  ['medication-reminders-and-refills', medicationRefills],
  ['nested-list-numbering', nestedListNumbering],
  ['reading-layout', readingLayout],
  ['sort-selected-lines', sortSelectedLines],
  ['editor-typography', editorTypography],
  ['page-numbering', pageNumbering],
  ['private-reminder-titles', privateReminderTitles],
  ['read-only-items', readOnlyItems],
  ['line-numbers-and-invisible-characters', lineNumbersInvisibles],
  ['footnotes', footnotes],
  ['badges-and-callouts', badgesAndCallouts],
  ['multi-column-notes', multiColumnNotes],
  ['clear-formatting', clearFormatting],
  ['split-a-long-note', splitALongNote],
  ['zen-mode', zenMode],
  ['slash-commands', slashCommands],
  ['date-time-and-measurement-units', dateTimeUnits],
  ['checklist-cleanup', checklistCleanup],
  ['tasks-from-text', tasksFromText],
  ['tasks-across-notes', tasksAcrossNotes],
  ['kanban-task-sync', kanbanTaskSync],
  ['add-to-a-list-from-ninja', addToListNinja],
  ['tags', tagsWidget],
  ['nested-folders', nestedFolders],
  ['smart-views', smartViews],
  ['heading-sizes', headingSizes],
  ['full-screen-reading', fullScreenReading],
  ['window-zoom', windowZoom],
  ['copy-and-paste-formats', copyAndPasteFormats],
  ['light-and-dark-modes', lightAndDarkModes],
  ['multilingual-writing', multilingualWriting],
  ['open-in-reading-mode', openInReadingMode],
  ['pause-sync', pauseSync],
  ['sleep-tracking', sleepTracking],
  ['mood-factors', moodFactors],
  ['health-readings', healthReadings],
  ['daily-check-in', dailyCheckIn],
  ['on-this-day', onThisDay],
  ['week-in-review', weekInReview],
  ['medication-schedules', medicationSchedules],
  ['wellness-prompt', wellnessPrompt],
  ['vault-totp', vaultTotp],
  ['email-alias-generator', emailAliasGenerator],
  ['vault-health', vaultHealth],
  ['lookalike-site-warning', lookalikeSiteWarning],
  ['wi-fi-sharing', wifiSharing],
  ['security-questions', securityQuestions],
  ['app-lock', appLock],
  ['duress-pin', duressPin],
  ['offline-editing', offlineEditing],
  ['export-details', exportDetails],
  ['spell-check', spellCheck],
  ['section-locks', sectionLocks],
  ['sidebar-controls', sidebarControls],
  ['pins-and-favorites', pinsAndFavorites],
  ['note-pin', notePin],
  ['archive-and-trash', archiveAndTrash],
  ['drawings-and-doodles', drawingsAndDoodles],
  ['numbered-drawing-steps', numberedDrawingSteps],
  ['mermaid-diagrams', mermaidDiagrams],
  ['music-notation', musicNotation],
  ['vim-keys', vimKeys],
  ['templates', templatesWidget],
  ['replace-across-notes', replaceAcrossNotes],
  ['rich-text-and-markdown', richTextAndMarkdown],
  ['web-clipper', webClipper],
  ['capture-page-area', capturePageArea],
  ['workout-charts-and-splits', workoutChartsAndSplits],
  ['picture-privacy', picturePrivacy],
  ['scan-documents', scanDocuments],
  ['plain-text-preview', plainTextPreview],
  ['spaces', spacesWidget],
  ['bulk-actions', bulkActions],
  ['list-and-grid-layouts', listAndGridLayouts],
  ['custom-icons-and-colors', customIconsAndColors],
  ['filter-by-note-contents', filterByNoteContents],
  ['random-item', randomItem],
  ['tabs', tabsWidget],
  ['side-by-side-editing', sideBySideEditing],
  ['convert-an-item', convertAnItem],
  ['docked-panels', dockedPanels],
  ['end-to-end-encryption', endToEndEncryption],
  ['automatic-conflict-merging', automaticConflictMerging],
  ['storage-breakdown', storageBreakdown],
  ['replaced-text-recovery', replacedTextRecovery],
  ['markdown-html-and-pdf-export', markdownHtmlPdfExport],
  ['sync-status', syncStatus],
  ['choice-of-key-custody', choiceOfKeyCustody],
  ['inactivity-deletion', inactivityDeletion],
  ['clipboard-clearing', clipboardClearing],
  ['recovery-phrase-backup', recoveryPhraseBackup],
  ['review-unexpected-deletions', reviewUnexpectedDeletions],
  ['tag-and-folder-suggestions', tagAndFolderSuggestions],
  ['duplicate-finder', duplicateFinder],
  ['per-device-plugin-controls', perDevicePluginControls],
  ['text-in-pictures', textInPictures],
  ['saved-email-viewer', savedEmailViewer],
  ['dated-notes', datedNotes],
  ['local-reminders', localReminders],
  ['task-attachments', taskAttachments],
  ['note-covers', noteCovers],
  ['links-from-other-items', linksFromOtherItems],
  ['encrypted-contacts', encryptedContacts],
  ['custom-trackers', customTrackers],
  ['wellness-trackers', wellnessTrackers],
  ['tracker-exports', trackerExports],
  ['dated-journal', datedJournal],
  ['birthdays-and-anniversaries', birthdaysAndAnniversaries],
  ['task-completion-effects', taskCompletionEffects],
  ['personal-statistics', personalStatistics],
  ['tracker-history', trackerHistory],
  ['standalone-tasks', standaloneTasks],
  ['bookmarks', bookmarksWidget],
  ['date-titles-and-timestamps', dateTitlesAndTimestamps],
  ['link-controls', linkControls],
  ['note-links', noteLinks],
  ['text-formatting', textFormatting],
  ['medication-timeline', medicationTimeline],
  ['doctor-pdf', doctorPdf],
  ['home-layouts-by-space', homeLayoutsBySpace],
  ['desktop-navigation', desktopNavigation],
  ['help-inside-ninja', helpInsideNinja],
  ['configurable-home-widgets', configurableHomeWidgets],
  ['linked-canvas-cards', linkedCanvasCards],
  ['keyboard-shortcuts', keyboardShortcuts],
  ['code-and-math', codeAndMath],
  ['toolbar-layout', toolbarLayout],
  ['link-cleanup', linkCleanup],
  ['all-items-view', allItemsView],
  ['location-tagging', locationTagging],
  ['image-captions-and-links', imageCaptionsAndLinks],
  ['task-scheduling', taskScheduling],
  ['repeating-events', repeatingEvents],
  ['explore-your-graph', exploreYourGraph],
  ['search-result-navigation', searchResultNavigation],
  ['suggested-connections', suggestedConnections],
  ['saved-graph-views', savedGraphViews],
  ['ninja-quick-actions', ninjaQuickActions],
  ['places-map', placesMap],
  ['file-cleanup', fileCleanup],
  ['quick-capture', quickCapture],
  ['save-browser-tabs', saveBrowserTabs],
  ['site-specific-clips', siteSpecificClips],
  ['upload-manager', uploadManager],
  ['save-page-as-note', savePageAsNote],
  ['custom-vault-items', customVaultItems],
  ['password-history', passwordHistory],
  ['ssh-keys', sshKeys],
  ['form-destination-warning', formDestinationWarning],
  ['device-sync', deviceSync],
  ['remote-sign-out', remoteSignOut],
  ['generated-personas', generatedPersonas],
  ['vault-expiration-dates', vaultExpirationDates],
  ['custom-login-fields', customLoginFields],
  ['identity-cards', identityCards],
  ['settings-backup', settingsBackup],
  ['automatic-encrypted-backups', automaticEncryptedBackups],
  ['alternate-app-icons', alternateAppIcons],
  ['theme-gallery', themeGallery],
  ['search-inside-files', searchInsideFiles],
  ['encrypted-files', encryptedFiles],
  ['voice-notes', voiceNotes],
  ['recovery-phrase-changes', recoveryPhraseChanges],
  ['app-updates-and-release-floor', appUpdatesAndReleaseFloor],
  ['automatic-text-direction', automaticTextDirection],
  ['block-gap-helper', blockGapHelper],
  ['calendar-default-alerts', calendarDefaultAlerts],
  ['calendar-wellness-mark', calendarWellnessMark],
  ['click-to-copy-inline-code', clickToCopyInlineCode],
  ['cross-tracker-exploration', crossTrackerExploration],
  ['custodial-sign-in-alerts', custodialSignInAlerts],
  ['delete-and-archive-confirmations', deleteAndArchiveConfirmations],
  ['emotions-and-steps-tracking', emotionsAndStepsTracking],
  ['extension-keyboard-shortcuts', extensionKeyboardShortcuts],
  ['home-layout-presets', homeLayoutPresets],
  ['icon-weight', iconWeight],
  ['inline-icons-and-logos', inlineIconsAndLogos],
  ['move-between-spaces', moveBetweenSpaces],
  ['password-strength-analyzer', passwordStrengthAnalyzer],
  ['payment-cards', paymentCards],
  ['reading-position-and-jump-pills', readingPositionAndJumpPills],
  ['restore-store-purchases', restoreStorePurchases],
  ['seasonal-themes', seasonalThemes],
  ['settings-search', settingsSearch],
  ['sign-out-safety-checks', signOutSafetyChecks],
  ['smart-file-import-prompts', smartFileImportPrompts],
  ['support-diagnostic-report', supportDiagnosticReport],
  ['sync-verification', syncVerification],
  ['tell-a-friend', tellAFriend],
  ['today-summary-strip', todaySummaryStrip],
  ['touch-gestures-and-pull-to-sync', touchGesturesAndPullToSync],
  ['unreadable-synced-note-recovery', unreadableSyncedNoteRecovery],
  ['untrusted-device-mode', untrustedDeviceMode],
  ['vault-score-widget', vaultScoreWidget],
  ['web-search-from-notes', webSearchFromNotes],
  ['website-icons', websiteIcons],
  ['writing-and-mood-rhythm', writingAndMoodRhythm],
]);
