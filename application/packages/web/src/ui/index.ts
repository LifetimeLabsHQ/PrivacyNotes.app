// The UI library: the one import for every control in the app.
// `docs/contrib/design/COMPONENTS.md` is generated from the @catalog blocks below and in
// each part's file (`pnpm check:components` fails when it is stale).
// Spec: docs/internal/design/design-system.md

export { Button, ButtonRow, IconButton, CloseButton } from './Button';
export { VaultFieldAction } from './VaultFieldAction';
export { TextField, Select, HotkeyField } from './fields';
export { DeleteButton } from './DeleteButton';
export { EditRow } from './EditRow';
export { useProGate } from './proGate';
export { Modal, ModalFooter } from './Modal';
export { FeedbackButton, Callout, Banner, Snackbar, Badge, Spinner, ProgressBar, StatusLine, EmptyState } from './feedback';
export { Checkbox } from './Checkbox';
export { CompareTiles, type CompareTile } from './CompareTiles';
export { TaskCheckbox } from './TaskCheckbox';
export { Popover, Kbd, Divider, CopyButton, IconTile } from './misc';
export { RowChip } from './RowChip';
export { KindChips, type KindChip } from './KindChips';
export { KindPicker } from './KindPicker';
export { ExpandLabel } from './ExpandLabel';
export { GridCard } from './GridCard';
export { FeaturePitch, PitchBadge } from './FeaturePitch';
export { TerminalBlock } from './TerminalBlock';
export { Step } from './Step';
export { PickerModal } from './PickerModal';
export { ProgressModal } from './ProgressModal';
export { PluginSheet } from './PluginSheet';
export { GateCard } from './GateCard';
export { PinProtectToggle } from './PinProtectToggle';
export { ProTeaserCard } from './ProTeaserCard';
export { Disclosure } from './Disclosure';
export { DashedAddButton } from './DashedAddButton';
export { CanvasControlBar, CanvasControlDivider } from './CanvasControlBar';
export { ListPaneHeader, ListSearchRow } from './ListPaneHeader';
export { ThemeSwatchCard } from './ThemeSwatchCard';
export { SuggestionPopup, SuggestionItem } from './SuggestionPopup';
export { RangeSlider } from './RangeSlider';

/**
 * @catalog PhraseInput
 * use: every multi-word recovery-phrase entry (LockScreen, PinRecoveryForm, PhraseReplacedScreen, Onboarding with `tone="washi"`): starts masked with a 1:1 bullet mirror, shows numbered word chips with live BIP-39 spelling feedback, reveals with a 60-second draining bar, blocks screenshots while revealed, and clears idle input after 2 minutes.
 * never: a plain unmasked `<textarea>` or `<TextField>` for a full recovery phrase; checking against the account's secret phrase per word (dictionary check uses the public BIP-39 list only).
 */
export { PhraseInput } from '../PhraseInput';

/**
 * @catalog SelectionCountStrip
 * use: the "N of M selected" bar under a list's search row during multi-select (Notes, Bookmarks, Files): shows the tabular count, an immediate clear X button that empties the selection without leaving selection mode, and the trailing Select all / Deselect all toggle.
 * never: a bespoke selection count bar missing the clear X button when partially selected.
 */
export { SelectionCountStrip } from '../SelectionCountStrip';

/**
 * @catalog Switch
 * use: every on/off setting. The whole row is the label; `description` sits under it; `icon` before it.
 * never: a checkbox for a setting; an On/Off segmented control; a hand-drawn knob.
 */
export { Switch } from '../Switch';

/**
 * @catalog Segmented (SettingsSegmented, SETTINGS_TRACK + settingsSegClass)
 * use: one choice out of two to seven, visible at once: a range, a layer, Same day / Next day. `SettingsSegmented` in a toolbar, modal or chart header (pass `fill` for full-width equal options); `SETTINGS_TRACK` with `settingsSegClass` in a setting row.
 * never: a black or green pill; rounded-full chips for a choice; a select for three options; a full-width track whose options do not stretch evenly.
 */
export { SettingsSegmented, SETTINGS_TRACK, settingsSegClass } from '../settingsUI';

/**
 * @catalog SectionEyebrow (SETTINGS_EYEBROW)
 * use: the heading of a section: uppercase, accent, with a 13px glyph (`icon`).
 * never: a hand-written uppercase class string; a bold sentence-case section heading.
 */
export { SectionEyebrow, SETTINGS_EYEBROW, EYEBROW_ICON_ROW, EyebrowGlyph } from '../settingsUI';

/**
 * @catalog RowTitle (ROW_TITLE, SETTINGS_ROW)
 * use: a setting row: `RowTitle` with its glyph and a `SETTINGS_HELP` line on the left, the control on the right; `SETTINGS_ROW` lays it out.
 * never: a row title without a glyph; a helper line in another size or tone.
 */
export { RowTitle, ROW_TITLE, SETTINGS_ROW, SETTINGS_HELP, HelpTip, DeviceOnlyTip, AccentBar, HeadlineRule } from '../settingsUI';

/**
 * @catalog SETTINGS_CARD, SETTINGS_CARD_GRID, SETTINGS_CARD_ON, SETTINGS_CARD_REST, SETTINGS_GROUP, SettingsCardIcon, settingsChipClass
 * use: framed settings cards, card grids, icon plates, grouped divided panels, and settings choice chips.
 * never: a near copy of these card or chip classes.
 */
export { SETTINGS_CARD, SETTINGS_CARD_GRID, SETTINGS_CARD_ON, SETTINGS_CARD_REST, SETTINGS_GROUP, SettingsCardIcon, settingsChipClass } from '../settingsUI';

/**
 * @catalog SETTINGS_BTN, SETTINGS_BTN_PRIMARY, SETTINGS_BTN_DANGER, SETTINGS_BTN_UPGRADE, SETTINGS_SELECT
 * use: the class strings behind Button and the fields, for a link or a label that must look like one.
 * never: a near copy of these strings with one class changed.
 */
export { SETTINGS_BTN, SETTINGS_BTN_PRIMARY, SETTINGS_BTN_DANGER, SETTINGS_BTN_UPGRADE, SETTINGS_SELECT } from '../settingsUI';

/**
 * @catalog StatTile
 * use: one number with its label (label above, value below, an optional line under it), in Statistics, Week in review and the Home widgets; `bare` drops its card inside a tile that is one already (GridCard).
 * never: a bare big number with an uppercase label under it.
 */
export { StatTile } from '../settingsUI';

/**
 * @catalog ResetDefaultsButton
 * use: the foot of every preference pane or tab that has defaults. It resets what the pane shows, never a person's own lists.
 * never: a reset without the armed confirm; a reset that clears custom data.
 */
export { ResetDefaultsButton } from '../settingsUI';

/**
 * @catalog SettingsTabStrip (settingsTabClass, SettingsTabLabel)
 * use: the tabs of a pane, directly under the pane title and outside its scroll area.
 * never: tabs inside the scroll area; a second tab style.
 */
export { SettingsTabLabel, SettingsTabStrip, settingsTabClass } from '../settingsUI';

/**
 * @catalog ProMark, IconUpgrade, ProGlyph, ProBadge
 * use: `ProMark` (rocket and "Pro") after a heading or a row title; `IconUpgrade` (the rocket alone) on a button or a tab; `ProGlyph` for a corner rocket badge on an icon button; `ProBadge` (quiet grey "Pro" pill, no icon) on rows inside menus (`OptionsMenu`, `NoteOptionsMenu`, `ConnectionsPanel`).
 * never: an amber "PRO" pill; a gold color of your own.
 */
export { ProMark, IconUpgrade, ProGlyph, ProBadge } from '../proMark';

/**
 * @catalog HelpChip
 * use: the link to the help question this screen raises, at the foot of a settings pane or tab.
 * never: a help link at the top of a pane or between rows; a hand-written help link.
 */
export { HelpChip } from '../HelpChip';

/**
 * @catalog ScaleTiles, MoodScale
 * use: every 0 to 10 or 1 to 10 choice (mood, energy, focus, pain): one tile row, one height. `MoodScale` for mood.
 * never: a second scale component; a slider for a scale.
 */
export { ScaleTiles, MoodScale } from '../MoodScale';

/**
 * @catalog HoverLabel, ProTip
 * use: the tooltip of a control; `keys` shows its shortcut, `pro` adds gold `· Pro`. `ProTip` shows a gold "Pro feature" pill on a labeled Pro control. `IconButton` and `Button pro` already wrap it.
 * never: a `title` attribute as the only tooltip; a tooltip of your own.
 */
export { HoverLabel, ProTip } from '../HoverLabel';
export { OverflowTip } from '../OverflowTip';
export { QuotaRing, QuotaRingButton } from '../QuotaRing';
export { TotpRing } from '../TotpRing';
export { DeviceIcon } from '../DeviceIcon';
export { MoodMark } from '../moodMark';
export { Brand } from '../Brand';
export { LogoIcon } from '../LogoIcon';
export { NinjaIcon } from '../NinjaIcon';
export { SwissFlag } from '../SwissFlag';
export { RatingStar } from '../RatingStar';
export { UpdateDot } from '../UpdateDot';

/**
 * @catalog Tracker panel parts (PanelQuestion, ChoiceGrid, Segmented, NumberStepper, chipClass, choiceTileClass, CHIP_ADD)
 * use: inside a tracker panel of the check-in card or a journal entry: the question, equal choice tiles, a joined pair (Taken | Skipped, kg | lb), the number stepper with quick picks, a many-value chip and the dashed add chip. Their compact sizes are part of the panel language. One other host: the calendar's day counter, whose From and To are `choiceTileClass(on, 'soft')` tiles (bordered, an accent tint when chosen) around a `NumberStepper`.
 * never: in a Settings pane (use the settings parts); a second stepper, chip or choice grid for a tracker.
 */
export { PanelQuestion, ChoiceGrid, Segmented as PanelSegmented, NumberStepper, chipClass, choiceTileClass, CHIP_ADD } from '../trackers/panelUI';

/**
 * @catalog FieldLabel, GroupHeading, FIELD_CLASS, FIELD_BUTTON
 * use: the item-form kit (login, card, SSH key, contact): `FieldLabel` over a field you lay out yourself (a field with a copy or reveal button beside it), `GroupHeading` over a section of a form, `FIELD_CLASS` for a textarea or a field `TextField` cannot be, `FIELD_BUTTON` for a button beside a field.
 * never: a second label or section-heading style; a button inside the field box.
 */
export { FieldLabel, GroupHeading, FIELD_CLASS, FIELD_BUTTON } from '../formFields';

/**
 * @catalog ContextMenu (useContextMenu)
 * use: every menu of actions, from a right-click, a long press or a "more" button: rows with a 16px accent icon, a shortcut, a check for a toggle, a Pro mark, a red destructive row, separators and an uppercase header. `useContextMenu` holds its state.
 * never: a menu list of your own; a menu row in another size, hover or separator style; a Delete row for an item whose row has a DeleteButton (delete confirms in place).
 */
export { ContextMenu, useContextMenu } from '../ContextMenu';

/**
 * @catalog MenuSelect
 * use: a choice from a list in a form field that must open under the field on every platform, the Android app included (a persona's Country, Language and Gender): the field's box with the Select's chevron, the app's menu with a header per section, the current row checked, a row's first letter picking it, an optional Write your own row, a dropdown's height for a long list.
 * never: a native select where Android's full-screen list is in the way; a dropdown list of your own.
 */
export { MenuSelect, type MenuSelectOption } from './MenuSelect';

export { BackRow } from './BackRow';
export { GlyphTile, ItemSwitcher, SubViewHeader, type SwitcherItem } from './ItemSwitcher';

/**
 * @catalog ListSearchInput
 * use: the search field over a list or a picker: the glass, the field, the clear button.
 * never: a search input of your own, with its own glass size or height.
 */
export { ListSearchInput } from '../ListSearchInput';

/**
 * @catalog ColorSwatch
 * use: one color choice (a note, tag or folder color, a text or highlight color): the round swatch, its selected ring, the "no color" swatch, the label as a tooltip.
 * never: a colored dot of your own as a choice; a legend dot is not a choice.
 */
export { ColorSwatch } from '../ColorSwatch';

/**
 * @catalog ColorSwatchRow
 * use: every choice of a palette color for an item (a note, a folder or tag look, a Kanban column): "no color" first, the palette through the theme's label tokens, the touch size, an optional dashed ring for an inherited color.
 * never: a row of ColorSwatch of your own over LOOK_COLORS; another gap, size or color source for the same choice.
 */
export { COLOR_MENU_WIDTH, ColorSwatchRow } from '../ColorSwatch';

/**
 * @catalog InlineRenameField
 * use: renaming in place (a file chip, a device row): Enter and blur commit, Escape cancels, an input method's Enter is left alone.
 * never: a rename input of your own with its own underline or key handling.
 */
export { InlineRenameField } from '../InlineRenameField';

/**
 * @catalog MonthGrid
 * use: (import from `MonthGrid.tsx` directly, not from ui) every date choice and every month view: the title with the arrows, the week row, dots on days with items, today ringed, the chosen day filled; `weeks={1}` for the week strip.
 * never: a native date input; a calendar grid of your own.
 */
// MonthGrid is imported from '../MonthGrid' directly: it loads the note row,
// and through this index it would load into every file that imports ui.

/**
 * @catalog StorageBar
 * use: storage used against the limit: the "N% used (X / Y)" line, the fill track and the refresh control.
 * never: a usage bar of your own.
 */
export { StorageBar } from '../StorageBar';

/**
 * @catalog UpdateToast
 * use: a toast with an icon tile, a title, a meta line and one action, at the bottom end of the window: an update, a reminder.
 * never: a toast card of your own.
 */
export { UpdateToast } from '../UpdateToast';

/**
 * @catalog DetailHero, DetailGroup, DetailRow, DetailAction, DetailCopyAction, DetailLink, DetailNotes, DETAIL_COLUMN
 * use: a read-only label-and-value pane (a login, a card, a contact): the hero with its tile and Edit, a group heading with a rule, rows with an accent icon and label, one outlined group of row actions with copy, a link, the notes block.
 * never: a value row, a copy button or a group heading of your own in such a pane.
 */
export { DetailHero, DetailGroup, DetailRow, DetailAction, DetailCopyAction, DetailLink, DetailNotes, DetailTile, DETAIL_COLUMN } from '../detailPane';

export { VaultFormActions } from './VaultFormActions';

/**
 * @catalog Reorder (usePointerReorder, DragGrip, DragPreview, DropLine, DRAG_SOURCE, DROP_INSIDE)
 * use: every list or card grid a person arranges by drag: Home widgets, Vault custom fields, folders, sidebar rows, toolbar items, tabs. Use `DragGrip` (`variant="card"` floating top pill for cards; `variant="row"` hover-revealed pill for list/table rows) with `pressProps(id, { grip: true })`, `<DragPreview>` for the 60fps floating drag ghost, and a Move up/down `ContextMenu`.
 * never: HTML5 draggable for a reorder; a landing line in the flow; a dragged row look of its own; raw `<DotsSix>` / `<DotsSixVertical>` drag handles outside `ui/reorder.tsx`.
 */
export { usePointerReorder, DragGrip, DragPreview, DropLine, DRAG_SOURCE, DROP_INSIDE, TOUCH_HOLD_MS, halfOf, nearestRow } from './reorder';
