import { BadgePicker, CustomIconButton, prepareBadgeInsert, type InsertBadge } from './editorBadge';
import { readJson, writeJson } from './localStore';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { Editor as TipTapEditor } from '@tiptap/react';
import { ArrowCounterClockwise, CaretDown, CaretRight, Tag, TextAa, Trash as TrashIcon, type Icon } from './icons';
import { HoverLabel } from './HoverLabel';
import { ColorSwatch } from './ColorSwatch';
import {
  DEFAULT_FONT_SIZE,
  FONT_FAMILIES,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  FONT_SIZE_PRESETS,
  HIGHLIGHT_COLORS,
  TEXT_COLORS,
  cssToFontSize,
} from './editorColors';
import { CALLOUT_PICKER_TYPES } from './calloutTypes';
import { applyToolbarCallout } from './Callout';
import { CalloutGrid } from './CalloutGrid';
import { writeColorPref } from './editorPrefs';
import { nodeDirection } from './editorDirection';
import type { ALIGNMENT_VALUES } from './editorExtensions';
import type { PopoverPos } from './usePopoverPosition';
import { setCellFill } from './editorTables';
import { NOTE_FONTS, noteFontStack, useTheme, type NoteFont } from './theme';
import { TextSizeControl } from './TextSizeControl';
import type { EditorProps } from './editorTypes';
import { BUNDLED_FONT_NAMES, DEFAULT_HEADING_PX, HEADING_LEVELS, type HeadingLevel, inlineCustomFontStack, parseInlineFontFamily, type NoteFontOverride } from './noteFont';
import { FontNameList, NoteFontPicker } from './FontNamePicker';
import { BackRow } from './ui/BackRow';
import { isImeComposing } from './imeComposing';
import { PickerModal, SettingsSegmented, SETTINGS_TRACK, TextField, settingsSegClass } from './ui';
import { SETTINGS_SELECT } from './settingsUI';
import { suppressSoftKeyboard } from './softKeyboard';
import {
  ToolbarPanel,
  TB_BTN_ACTIVE,
  TB_BTN_PLAIN,
  TB_BTN_REST,
  TB_ICON,
  applyFontSize,
  normalizeCssColor,
  runOnCaretWord,
  smartToggleHeading,
  stepEditorFontSize,
  toolbarChain,
} from './editorToolbarParts';

// The panels the toolbar's popovers open. Each is portaled to document.body
// so it escapes the toolbar's overflow clipping, and placed by the toolbar's
// useToolbarPopover; the toolbar decides when one is open.

type Alignment = (typeof ALIGNMENT_VALUES)[number];

/**
 * Keep the editor focused and its selection intact while a popover button is
 * pressed, arm `suppressSoftKeyboard` on touch/pen taps, and run the action on
 * `click`, not `pointerdown`, so a scroll swipe never triggers an entry and
 * closing the menu never lets the trailing click fall through.
 */
function keepEditorFocus(e: { preventDefault(): void }): void {
  e.preventDefault();
}

function keepEditorPointerDown(editor: TipTapEditor) {
  return (e: { preventDefault(): void; pointerType?: string }) => {
    e.preventDefault();
    if (e.pointerType && e.pointerType !== 'mouse') suppressSoftKeyboard(editor.view?.dom);
  };
}

export function HeadingPanel({ popoverRef, pos, onClose, editor, activeHeading, headingSizes, onSetHeadingSize }: Pick<EditorProps, 'headingSizes' | 'onSetHeadingSize'> & {
  popoverRef: RefObject<HTMLDivElement | null>;
  pos: PopoverPos | null;
  onClose: () => void;
  editor: TipTapEditor;
  activeHeading: 0 | HeadingLevel;
}) {
  const { t } = useTranslation('editor');
  const onPointerDown = keepEditorPointerDown(editor);
  const [sizing, setSizing] = useState(false);
  const canSize = activeHeading !== 0 && !!onSetHeadingSize;
  const sizeLabel = t('heading.size', { level: activeHeading });
  if (sizing && canSize) {
    return (
      <ToolbarPanel popoverRef={popoverRef} pos={pos} className="bg-surface-1 border border-divider rounded-lg shadow-lg py-1 w-64 overflow-y-auto overscroll-contain">
        <BackRow title={t('heading.sizeScope', { level: activeHeading })} onBack={() => setSizing(false)} />
        <div className="px-2 pb-2">
          <TextSizeControl
            key={activeHeading}
            label={sizeLabel}
            px={headingSizes?.[activeHeading] ?? DEFAULT_HEADING_PX[activeHeading]}
            min={FONT_SIZE_MIN}
            max={FONT_SIZE_MAX}
            apply={(px) => onSetHeadingSize(activeHeading, px)}
            reset={() => onSetHeadingSize(activeHeading, null)}
          />
        </div>
      </ToolbarPanel>
    );
  }
  const row = (item: 0 | HeadingLevel | 'size', label: string) => (
    <button
      key={item}
      type="button"
      onMouseDown={keepEditorFocus}
      onPointerDown={onPointerDown}
      onClick={() => {
        if (item === 'size') return setSizing(true);
        if (item === 0) toolbarChain(editor).setParagraph().run();
        else smartToggleHeading(editor, item);
        onClose();
      }}
      className={`flex w-full items-center justify-between gap-3 text-start px-3 py-1.5 text-body [@media(hover:hover)]:hover:bg-pn/5 active:bg-pn/5 transition ${
        activeHeading === item ? 'text-accent' : 'text-pn-soft'
      }`}
    >
      {label}
      {item === 'size' && <CaretRight aria-hidden="true" className="shrink-0 text-pn-muted" />}
    </button>
  );
  return (
    <ToolbarPanel popoverRef={popoverRef} pos={pos} className="bg-surface-1 border border-divider rounded-lg shadow-lg py-1 w-max min-w-40 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain">
      {row(0, t('heading.normalText'))}
      {HEADING_LEVELS.map((level) => row(level, t('heading.level', { level })))}
      {canSize && (
        <>
          <div className="mx-3 my-1 h-px bg-divider" />
          {row('size', sizeLabel)}
        </>
      )}
    </ToolbarPanel>
  );
}

export function TextColorPanel({ popoverRef, pos, onClose, editor, currentColor, setTextMemory }: {
  popoverRef: RefObject<HTMLDivElement | null>;
  pos: PopoverPos | null;
  onClose: () => void;
  editor: TipTapEditor;
  currentColor: string | undefined;
  setTextMemory: (name: string) => void;
}) {
  const { t } = useTranslation('editor');
  const onPointerDown = keepEditorPointerDown(editor);
  return (
    <ToolbarPanel popoverRef={popoverRef} pos={pos} className="bg-surface-1 border border-divider rounded-lg shadow-lg p-2 w-[220px]">
      <div className="grid grid-cols-7 gap-1.5">
        {TEXT_COLORS.map((c) => (
          <ColorSwatch
            key={c.value}
            label={t(`color.names.${c.name.toLowerCase()}`)}
            background={c.value}
            selected={currentColor?.toLowerCase() === c.value.toLowerCase()}
            onPointerDown={onPointerDown}
            onClick={() => {
              runOnCaretWord(editor, (chain) => chain.setColor(c.value));
              // Every pick trains the button. Remove does not: it is
              // not a choice of colour.
              setTextMemory(c.name.toLowerCase());
              writeColorPref('text', c.name.toLowerCase());
              onClose();
            }}
          />
        ))}
        <ColorSwatch
          label={t('color.remove')}
          none
          selected={!currentColor}
          onPointerDown={onPointerDown}
          onClick={() => {
            runOnCaretWord(editor, (chain) => chain.unsetColor());
            onClose();
          }}
        />
      </div>
    </ToolbarPanel>
  );
}

const BADGE_TAB = 'privacynotes.editor.badgeTab';

export function SlashBadgePicker({ editor, insertBadge, onIcon, onClose }: {
  editor: TipTapEditor;
  insertBadge: InsertBadge;
  onIcon: (insertBadge: InsertBadge) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('editor');
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Let the dialog capture its opener before moving focus to the first preset.
    queueMicrotask(() => grid.current?.querySelector('button')?.focus({ preventScroll: true }));
  }, []);
  return (
    <PickerModal title={t('badge.tab')} icon={<Tag />} onClose={onClose} maxWidth="max-w-xs"
      footer={<div className="w-full" onMouseDown={keepEditorFocus}>
        <CustomIconButton onPointerDown={keepEditorPointerDown(editor)} onClose={onClose} onIcon={() => onIcon(insertBadge)} />
      </div>}>
      <div ref={grid}>
        <BadgePicker onPick={type => { insertBadge(type); onClose(); }} />
      </div>
    </PickerModal>
  );
}

export function CalloutPanel({ popoverRef, pos, onClose, editor, isActive, onIcon }: {
  onIcon: (insertBadge: InsertBadge | null) => void;
  popoverRef: RefObject<HTMLDivElement | null>;
  pos: PopoverPos | null;
  onClose: () => void;
  editor: TipTapEditor;
  isActive: (name: string) => boolean;
}) {
  const { t } = useTranslation('editor');
  const onPointerDown = keepEditorPointerDown(editor);
  const [badges, setBadges] = useState(() => readJson<boolean>(BADGE_TAB, false) === true);
  const insertBadge = badges ? prepareBadgeInsert(editor) : null;
  return (
    <ToolbarPanel popoverRef={popoverRef} pos={pos} className="bg-surface-1 border border-divider rounded-lg shadow-lg p-2 w-[240px] max-h-[calc(100dvh-16px)] overflow-y-auto overscroll-contain" role="menu" aria-label={t('toolbar.callout')}>
      <div className="sticky -top-2 z-10 flex flex-col gap-1 bg-surface-1 pb-1" onMouseDown={keepEditorFocus}>
        <SettingsSegmented fill label={t('toolbar.callout')} value={badges ? 'badge' : 'callout'}
          options={[{ value: 'callout', label: t('callout.tab') }, { value: 'badge', label: t('badge.tab') }]}
          onChange={(mode) => {
            setBadges(mode === 'badge');
            writeJson(BADGE_TAB, mode === 'badge');
            if (popoverRef.current) popoverRef.current.scrollTop = 0;
          }} />
      </div>
      {badges && !insertBadge && <p className="p-2 text-small text-pn-muted">{t('badge.select')}</p>}
      {insertBadge && (
        <BadgePicker onPointerDown={onPointerDown} onPick={(type) => { onClose(); insertBadge(type); }} />
      )}
      {!badges && <CalloutGrid types={CALLOUT_PICKER_TYPES} onPointerDown={onPointerDown}
        onPick={(type) => { onClose(); applyToolbarCallout(editor, type); }} />}
      {(!badges || insertBadge) && (
        <div className="mt-1" onMouseDown={keepEditorFocus}>
          <CustomIconButton onPointerDown={onPointerDown} onClose={onClose} onIcon={() => onIcon(insertBadge)} />
        </div>
      )}
      {/* When the cursor is inside a callout, offer an explicit way to remove
          it - the picker is where users look to change or undo a callout, and
          this covers touch platforms with no Backspace-at-start gesture. */}
      {!badges && isActive('callout') && (
        <div className="mt-1.5 pt-1.5 border-t border-divider">
          <button
            type="button"
            onMouseDown={keepEditorFocus}
            onPointerDown={onPointerDown}
            onClick={() => {
              onClose();
              toolbarChain(editor).removeCallout().run();
            }}
            className="flex w-full items-center justify-center gap-2 rounded-md px-2 py-2 text-compact text-pn-soft [@media(hover:hover)]:hover:bg-pn/5 transition"
          >
            <TrashIcon className="text-danger" />
            <span>{t('callout.remove')}</span>
          </button>
        </div>
      )}
    </ToolbarPanel>
  );
}

/**
 * Shared numeric font-size stepper + 4x3 preset grid used by both scopes of
 * the Font popover (`This note` and `Selected text`).
 */
function FontSizeControls({ activeSize, onApplySize, onStepSize, onClose, onEscapeFocus, onButtonPointerDown }: {
  activeSize: number | null;
  onApplySize: (size: number, focusEditor?: boolean) => void;
  onStepSize: (direction: 1 | -1, focusEditor?: boolean) => number;
  onClose: () => void;
  onEscapeFocus: () => void;
  onButtonPointerDown: (e: { preventDefault(): void; pointerType?: string }) => void;
}) {
  const { t } = useTranslation('editor');
  const displaySize = activeSize ?? DEFAULT_FONT_SIZE;
  const [draft, setDraft] = useState(String(displaySize));
  const [editing, setEditing] = useState(false);
  // True only while the user has typed a partial/uncommitted value (< min).
  const pendingDraftRef = useRef(false);

  useEffect(() => {
    if (!editing) setDraft(String(displaySize));
  }, [displaySize, editing]);

  const commitDraft = (focusEditor: boolean) => {
    pendingDraftRef.current = false;
    const parsed = Number.parseInt(draft.trim(), 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      const clamped = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, parsed));
      onApplySize(clamped, focusEditor);
      setDraft(String(clamped));
    } else {
      setDraft(String(displaySize));
    }
  };

  return (
    <div className="px-2 py-1.5">
      <div className="flex items-center gap-1 mb-1.5">
        <button
          type="button"
          aria-label={t('font.decreaseSize')}
          disabled={displaySize <= FONT_SIZE_MIN}
          onMouseDown={keepEditorFocus}
          onPointerDown={onButtonPointerDown}
          onClick={() => {
            pendingDraftRef.current = false;
            const next = onStepSize(-1, editing ? false : undefined);
            setDraft(String(next));
          }}
          className={`${TB_BTN_PLAIN} ${TB_BTN_REST} text-body font-medium`}
        >
          -
        </button>
        <TextField
          size="sm"
          type="text"
          inputMode="numeric"
          aria-label={t('toolbar.fontSize')}
          value={draft}
          onFocus={(e) => {
            setEditing(true);
            e.currentTarget.select();
          }}
          onChange={(e) => {
            const next = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
            setDraft(next);
            const parsed = Number.parseInt(next, 10);
            // Apply live once >= min (8) so 2-digit numbers like "24" or "45"
            // don't flash down to 8 on the first keystroke, and keep input focus.
            if (Number.isFinite(parsed) && parsed >= FONT_SIZE_MIN) {
              pendingDraftRef.current = false;
              onApplySize(parsed, false);
            } else {
              pendingDraftRef.current = next.length > 0;
            }
          }}
          onBlur={() => {
            setEditing(false);
            if (pendingDraftRef.current) {
              commitDraft(false);
            } else {
              setDraft(String(displaySize));
            }
          }}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              setEditing(false);
              commitDraft(true);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              pendingDraftRef.current = false;
              setEditing(false);
              setDraft(String(displaySize));
              onClose();
              onEscapeFocus();
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              pendingDraftRef.current = false;
              setDraft(String(onStepSize(1, false)));
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              pendingDraftRef.current = false;
              setDraft(String(onStepSize(-1, false)));
            }
          }}
          className="flex-1 text-center tabular-nums font-medium"
        />
        <button
          type="button"
          aria-label={t('font.increaseSize')}
          disabled={displaySize >= FONT_SIZE_MAX}
          onMouseDown={keepEditorFocus}
          onPointerDown={onButtonPointerDown}
          onClick={() => {
            pendingDraftRef.current = false;
            const next = onStepSize(1, editing ? false : undefined);
            setDraft(String(next));
          }}
          className={`${TB_BTN_PLAIN} ${TB_BTN_REST} text-body font-medium`}
        >
          +
        </button>
      </div>
      <div className="grid grid-cols-4 gap-1">
        {FONT_SIZE_PRESETS.map((size) => {
          const selected = size === DEFAULT_FONT_SIZE ? activeSize === null : activeSize === size;
          return (
            <button
              key={size}
              type="button"
              aria-pressed={selected}
              onMouseDown={keepEditorFocus}
              onPointerDown={onButtonPointerDown}
              onClick={() => {
                pendingDraftRef.current = false;
                setDraft(String(size));
                onApplySize(size);
              }}
              className={`rounded-md py-1 text-compact tabular-nums text-center transition ${
                selected
                  ? 'bg-accent/15 text-accent-strong font-semibold'
                  : 'text-pn-soft [@media(hover:hover)]:hover:bg-pn/5 active:bg-pn/5'
              }`}
            >
              {size}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Centered footer reset action matching CalloutPanel's footer anatomy. */
function PanelResetButton({ label, onClick, onPointerDown }: {
  label: string;
  onClick: () => void;
  onPointerDown: (e: { preventDefault(): void; pointerType?: string }) => void;
}) {
  return (
    <div className="mt-1 px-2 pt-1.5 pb-0.5 border-t border-divider">
      <button
        type="button"
        onMouseDown={keepEditorFocus}
        onPointerDown={onPointerDown}
        onClick={onClick}
        className="flex w-full items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-compact font-medium text-pn-soft [@media(hover:hover)]:hover:bg-pn/5 [@media(hover:hover)]:hover:text-pn active:bg-pn/5 transition"
      >
        <ArrowCounterClockwise aria-hidden="true" />
        <span>{label}</span>
      </button>
    </div>
  );
}

export function FontPanel({ popoverRef, pos, onClose, editor, currentFontFamily, currentFontSize, noteFont, onSetNoteFont }: {
  popoverRef: RefObject<HTMLDivElement | null>;
  pos: PopoverPos | null;
  onClose: () => void;
  editor: TipTapEditor;
  currentFontFamily: string | undefined;
  currentFontSize: string | undefined;
  noteFont?: NoteFontOverride;
  onSetNoteFont?: (font: NoteFontOverride | null) => void;
}) {
  const { t } = useTranslation(['editor', 'settings']);
  const { noteFont: globalNoteFont, customFonts } = useTheme();
  const [subview, setSubview] = useState<'main' | 'inlineFace' | 'noteFont'>('main');

  const parsedInline = parseInlineFontFamily(currentFontFamily);
  const inheritedFamily: NoteFont = noteFont?.family ?? globalNoteFont;
  const activeInlineFamily: NoteFont = parsedInline?.family ?? inheritedFamily;
  const [browseFamily, setBrowseFamily] = useState<NoteFont>(activeInlineFamily);

  const openInlineFacePicker = () => {
    setBrowseFamily(activeInlineFamily);
    setSubview('inlineFace');
  };

  if (subview === 'noteFont' && onSetNoteFont) {
    return (
      <ToolbarPanel popoverRef={popoverRef} pos={pos} className="bg-surface-1 border border-divider rounded-lg shadow-lg py-1 w-[276px] overflow-y-auto overscroll-contain">
        <BackRow title={t('settings:appearance.noteFontTitle')} onBack={() => setSubview('main')} />
        <div className="px-2 pb-1.5">
          <NoteFontPicker
            noteFont={noteFont}
            onSetNoteFont={onSetNoteFont}
            autoFocus
            onEscape={() => setSubview('main')}
          />
        </div>
      </ToolbarPanel>
    );
  }

  if (subview === 'inlineFace') {
    const browseDefaultFace = customFonts[browseFamily] || BUNDLED_FONT_NAMES[browseFamily];
    const browseDefaultStack = customFonts[browseFamily]
      ? noteFontStack(browseFamily, customFonts)
      : `var(--font-${browseFamily})`;
    const bucketStack = FONT_FAMILIES.find((f) => f.name.toLowerCase() === browseFamily)?.value ?? FONT_FAMILIES[0]!.value;
    return (
      <ToolbarPanel popoverRef={popoverRef} pos={pos} className="bg-surface-1 border border-divider rounded-lg shadow-lg py-1 w-[276px] overflow-y-auto overscroll-contain">
        <BackRow title={t('toolbar.font')} onBack={() => setSubview('main')} />
        <div className="px-2 pb-1.5 space-y-2">
          <div role="group" aria-label={t('toolbar.font')} className={`${SETTINGS_TRACK} w-full ring-1 ring-divider/60`}>
            {NOTE_FONTS.map((font) => {
              const custom = customFonts[font];
              return (
                <button
                  key={font}
                  type="button"
                  aria-pressed={browseFamily === font}
                  onClick={() => setBrowseFamily(font)}
                  className={`${settingsSegClass(browseFamily === font, true)} !px-2 truncate`}
                  style={{ fontFamily: custom ? noteFontStack(font, customFonts) : `var(--font-${font})` }}
                >
                  {t(`font.families.${font}`)}
                </button>
              );
            })}
          </div>
          <FontNameList
            font={browseFamily}
            value={parsedInline?.family === browseFamily ? (parsedInline.name ?? '') : ''}
            defaultFaceName={browseDefaultFace}
            defaultFamily={browseDefaultStack}
            autoFocus
            maxListClass="max-h-44"
            onEscape={() => setSubview('main')}
            onSelect={(name) => {
              const stack = name ? inlineCustomFontStack(browseFamily, name) : bucketStack;
              runOnCaretWord(editor, (chain) => chain.setFontFamily(stack));
              setSubview('main');
            }}
          />
        </div>
      </ToolbarPanel>
    );
  }

  const inlineShownFace = parsedInline?.name
    ?? (parsedInline
      ? (customFonts[parsedInline.family] || BUNDLED_FONT_NAMES[parsedInline.family])
      : (noteFont?.name || customFonts[inheritedFamily] || BUNDLED_FONT_NAMES[inheritedFamily]));
  const inlineShownStack = parsedInline?.name
    ? noteFontStack(parsedInline.family, { [parsedInline.family]: parsedInline.name })
    : parsedInline
      ? (customFonts[parsedInline.family] ? noteFontStack(parsedInline.family, customFonts) : `var(--font-${parsedInline.family})`)
      : (noteFont?.name
          ? noteFontStack(inheritedFamily, { [inheritedFamily]: noteFont.name })
          : customFonts[inheritedFamily]
            ? noteFontStack(inheritedFamily, customFonts)
            : `var(--font-${inheritedFamily})`);

  const noteFontLabel = noteFont
    ? (noteFont.name || t(`font.families.${noteFont.family}`))
    : t('settings:appearance.contentWidthDefault');

  const onPointerDown = keepEditorPointerDown(editor);

  return (
    <ToolbarPanel popoverRef={popoverRef} pos={pos} className="bg-surface-1 border border-divider rounded-lg shadow-lg py-1.5 w-[236px] overflow-y-auto overscroll-contain">
      <div className="px-2 pb-1">
        <div role="group" aria-label={t('toolbar.font')} className={`${SETTINGS_TRACK} w-full ring-1 ring-divider/60`}>
          {FONT_FAMILIES.map((f) => {
            const font = f.name.toLowerCase() as NoteFont;
            const selected = parsedInline?.family === font;
            const custom = customFonts[font];
            return (
              <button
                key={f.value}
                type="button"
                aria-pressed={selected}
                title={custom || undefined}
                onMouseDown={keepEditorFocus}
                onPointerDown={onPointerDown}
                onClick={() => {
                  const isExactBucket = currentFontFamily === f.value;
                  runOnCaretWord(editor, (chain) => (isExactBucket ? chain.unsetFontFamily() : chain.setFontFamily(f.value)));
                }}
                className={`${settingsSegClass(selected, true)} !px-2 truncate`}
                style={{ fontFamily: custom ? noteFontStack(font, customFonts) : `var(--font-${font})` }}
              >
                {t(`font.families.${font}`)}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          aria-label={t('settings:appearance.noteFontCustomLabel', { font: t(`font.families.${activeInlineFamily}`) })}
          aria-haspopup="listbox"
          onClick={openInlineFacePicker}
          className={`${SETTINGS_SELECT} mt-1.5 inline-flex w-full items-center justify-between gap-1.5 text-start`}
        >
          <span
            className={`min-w-0 truncate ${parsedInline ? 'text-pn' : 'text-pn-muted'}`}
            style={{ fontFamily: inlineShownStack }}
          >
            {inlineShownFace}
          </span>
          <CaretDown className="shrink-0 text-pn-muted" aria-hidden="true" />
        </button>
      </div>
      <div className="my-1 h-px bg-divider" aria-hidden="true" />
      <FontSizeControls
        activeSize={cssToFontSize(currentFontSize)}
        onApplySize={(size, focusEditor) => applyFontSize(editor, size, focusEditor)}
        onStepSize={(direction, focusEditor) => stepEditorFontSize(editor, direction, focusEditor)}
        onClose={onClose}
        onEscapeFocus={() => editor.commands.focus()}
        onButtonPointerDown={onPointerDown}
      />
      {(currentFontFamily || currentFontSize) && (
        <PanelResetButton
          label={t('font.reset')}
          onPointerDown={onPointerDown}
          onClick={() => runOnCaretWord(editor, (chain) => chain.unsetFontFamily().unsetFontSize())}
        />
      )}
      {onSetNoteFont && (
        <div className="mt-1 px-2 pt-1.5 pb-0.5 border-t border-divider">
          <button
            type="button"
            onClick={() => setSubview('noteFont')}
            className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-compact text-pn-soft [@media(hover:hover)]:hover:bg-pn/5 [@media(hover:hover)]:hover:text-pn active:bg-pn/5 transition"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 font-medium">
              <TextAa className="shrink-0 text-pn-muted" aria-hidden="true" />
              <span className="truncate">{t('settings:appearance.noteFontTitle')}</span>
            </span>
            <span className="inline-flex items-center gap-1 min-w-0 text-small text-pn-muted">
              <span className={`truncate max-w-[84px] ${noteFont ? 'text-accent-strong font-medium' : ''}`}>{noteFontLabel}</span>
              <CaretRight className="shrink-0" aria-hidden="true" />
            </span>
          </button>
        </div>
      )}
    </ToolbarPanel>
  );
}

export function AlignPanel({ popoverRef, pos, onClose, editor, alignments, currentAlign }: {
  popoverRef: RefObject<HTMLDivElement | null>;
  pos: PopoverPos | null;
  onClose: () => void;
  editor: TipTapEditor;
  alignments: { value: Alignment; Icon: Icon }[];
  currentAlign: Alignment | null;
}) {
  const { t } = useTranslation('editor');
  const onPointerDown = keepEditorPointerDown(editor);
  return (
    <ToolbarPanel popoverRef={popoverRef} pos={pos} className="bg-surface-1 border border-divider rounded-lg shadow-lg p-1 flex items-center gap-0.5">
      {alignments.map(({ value, Icon }) => (
        <HoverLabel key={value} label={t(`align.${value}`)} position="above">
          <button
            type="button"
            aria-label={t(`align.${value}`)}
            aria-pressed={currentAlign === value}
            onMouseDown={keepEditorFocus}
            onPointerDown={onPointerDown}
            onClick={() => {
              // Unset when picking the block's natural start alignment (left
              // for LTR, right for RTL) so plain text stays markdown without
              // an HTML wrapper, while letting RTL blocks align left explicitly.
              const parent = editor.state.selection.$from.parent;
              const blockDir = nodeDirection(parent) ?? (document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr');
              const natural: Alignment = blockDir === 'rtl' ? 'right' : 'left';
              if (value === natural || currentAlign === value) {
                toolbarChain(editor).unsetTextAlign().run();
              } else {
                toolbarChain(editor).setTextAlign(value).run();
              }
              onClose();
            }}
            className={`${TB_BTN_PLAIN} ${currentAlign === value ? TB_BTN_ACTIVE : TB_BTN_REST}`}
          >
            <Icon size={TB_ICON} />
          </button>
        </HoverLabel>
      ))}
    </ToolbarPanel>
  );
}

/**
 * The highlight palette as a swatch grid with the "no color" swatch last.
 * The highlight panel and the table's cell color panel both draw it, so a
 * cell and a highlighted word in it pick from the same colors.
 */
function HighlightSwatchGrid({ isSelected, onPick, noneLabel, noneSelected, onNone, onPointerDown }: {
  isSelected: (c: (typeof HIGHLIGHT_COLORS)[number]) => boolean;
  onPick: (c: (typeof HIGHLIGHT_COLORS)[number]) => void;
  noneLabel: string;
  noneSelected: boolean;
  onNone: () => void;
  onPointerDown: (e: { preventDefault(): void; pointerType?: string }) => void;
}) {
  const { t } = useTranslation('editor');
  return (
    <div className="grid grid-cols-7 gap-1.5">
      {HIGHLIGHT_COLORS.map((c) => (
        <ColorSwatch
          key={c.name}
          label={t(`color.names.${c.name.toLowerCase()}`)}
          // The wash is translucent by design, so the swatch shows
          // it over the popover's own surface - which is the same
          // light-or-dark ground it will sit on in the note. The
          // default entry has no stored color and takes its themed
          // pair from the .pn-hl-default class instead.
          background={c.value ?? undefined}
          className={c.value ? '' : 'pn-hl-default'}
          selected={isSelected(c)}
          onPointerDown={onPointerDown}
          onClick={() => onPick(c)}
        />
      ))}
      <ColorSwatch
        label={noneLabel}
        none
        selected={noneSelected}
        onPointerDown={onPointerDown}
        onClick={onNone}
      />
    </div>
  );
}

export function HighlightPanel({ popoverRef, pos, onClose, editor, highlightOn, currentHighlight, setHighlightMemory }: {
  popoverRef: RefObject<HTMLDivElement | null>;
  pos: PopoverPos | null;
  onClose: () => void;
  editor: TipTapEditor;
  highlightOn: boolean;
  currentHighlight: string | undefined;
  setHighlightMemory: (name: string) => void;
}) {
  const { t } = useTranslation('editor');
  const onPointerDown = keepEditorPointerDown(editor);
  return (
    <ToolbarPanel popoverRef={popoverRef} pos={pos} className="bg-surface-1 border border-divider rounded-lg shadow-lg p-2 w-[220px]">
      <HighlightSwatchGrid
        onPointerDown={onPointerDown}
        // A swatch is selected only when the run is actually
        // highlighted: without that check the palette's first entry
        // (color === null) would read as selected on unhighlighted text.
        isSelected={(c) => highlightOn && normalizeCssColor(currentHighlight) === normalizeCssColor(c.value ?? undefined)}
        onPick={(c) => {
          // setHighlight MERGES attributes onto an active mark, so
          // the default entry has to clear the old color rather
          // than omit one: picking Yellow over a green run would
          // otherwise leave it green.
          runOnCaretWord(editor, (chain) => (c.value
            ? chain.setHighlight({ color: c.value })
            : chain.unsetHighlight().setHighlight()));
          setHighlightMemory(c.name.toLowerCase());
          writeColorPref('highlight', c.name.toLowerCase());
          onClose();
        }}
        noneLabel={t('color.removeHighlight')}
        noneSelected={!highlightOn}
        onNone={() => {
          runOnCaretWord(editor, (chain) => chain.unsetHighlight());
          onClose();
        }}
      />
    </ToolbarPanel>
  );
}

/**
 * The table bar's cell color panel: the highlight swatches, painting
 * the selected cells or the caret's cell. `current` is read when it opens.
 */
export function CellFillPanel({ popoverRef, pos, onClose, editor, current }: {
  popoverRef: RefObject<HTMLDivElement | null>;
  pos: PopoverPos | null;
  onClose: () => void;
  editor: TipTapEditor;
  current: string | null;
}) {
  const { t } = useTranslation('editor');
  const onPointerDown = keepEditorPointerDown(editor);
  return (
    <ToolbarPanel popoverRef={popoverRef} pos={pos} role="group" aria-label={t('table.cellColor')} className="bg-surface-1 border border-divider rounded-lg shadow-lg p-2 w-[220px]">
      <HighlightSwatchGrid
        onPointerDown={onPointerDown}
        isSelected={(c) => current === c.name.toLowerCase()}
        onPick={(c) => {
          setCellFill(editor, c.name.toLowerCase());
          onClose();
        }}
        noneLabel={t('color.remove')}
        noneSelected={!current}
        onNone={() => {
          setCellFill(editor, null);
          onClose();
        }}
      />
    </ToolbarPanel>
  );
}
