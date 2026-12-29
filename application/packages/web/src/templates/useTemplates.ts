import { useCallback, useMemo, useRef, useState } from 'react';
import type { LocalNote } from '../db';
import { createNote, duplicateNote, getNote, trashNote, updateNote, updateNoteFrom } from '../notesRepo';
import { makeNewItem, newDateTitle, newEventAlerts, newItemBody, newItemDates, newItemTags, newJournalTitle } from '../newItem';
import { HEADING_SIZES_KEY, NOTE_FONT_KEY, readHeadingSizes, readNoteFont, serializeNoteFont } from '../noteFont';
import type { UserSettings } from '../userSettings';
import { noteLookKey, noteOwnColor, noteOwnIcon, setItemLook, type LookColor } from '../itemStyles';
import { proUnlocked } from '../demo';
import { dayAtNoon } from '../localDate';
import { toLocalIso } from '../notesViewUtils';
import { reusableCheckInForDay } from '../checkIn';
import { sectionOf } from '../sectionLock';
import type { View } from '../views';
import { inSpace, type SpaceId } from '../spaces';
import type { Alert } from '../schedule';
import type { EditorHandle } from '../Editor';
import type { MarkdownSourceHandle } from '../MarkdownSourceEditor';
import type { SlashRange, SlashTemplateCandidate } from '../SlashSuggestion';
import type { UpgradeTrigger } from '../UpgradeModal';
import type { TemplatePrompt } from './templateEngine';
import type { StarterTemplateDef } from './starterTemplates';
import type { GalleryTemplate } from './templateGallery';
import {
  FREE_TEMPLATE_LIMIT,
  TEMPLATE_KEY,
  readTemplateMeta,
  writeTemplateMeta,
  type TemplateMeta,
  type TemplateTargetType,
} from './templateMeta';
import {
  readDefaultTemplateId,
  writeDefaultTemplateId,
} from './defaultTemplates';

/** Cheap regex pre-check so we can read clipboard inside the synchronous user
 *  gesture without pulling `templateEngine.ts` onto the boot path. */
const RAW_CLIPBOARD_RE = /\{\{\s*clipboard\s*\}\}/i;

export const TEMPLATE_PILLARS = {
  note: 'notes', task: 'tasks', journal: 'journals', event: 'calendar',
} as const;

type TemplateOpenOptions = { keepOpen?: boolean; onCreated?: (id: string) => void };

export type TemplatesModalState =
  | { mode: 'create'; initialFilter?: TemplateTargetType; initialTab?: 'my' | 'gallery'; inNewTab?: boolean }
  | { mode: 'insert'; range: SlashRange | null; ownsEditor: () => boolean }
  | null;

export interface TemplateCreateOverrides {
  onCreated?: (id: string) => void;
  titleOverride?: string;
  folderId?: string | null;
  extraTags?: string[];
  starred?: boolean;
  referenceDate?: Date;
  /** Optional schedule / tracker patch merged onto the created item (e.g. Quick Add or Calendar). */
  trackers?: Record<string, unknown>;
  /** Optional note background tint color (e.g. Gallery templates with a warm or semantic tint). */
  color?: LookColor;
  /** When set, apply the resolved body onto an existing reusable check-in entry instead of creating a second journal row. */
  reuseJournalEntry?: LocalNote;
  /** Keep the user inside Calendar view after creation. */
  openInCalendar?: boolean;
  /** Discard this previous empty draft after creating the new item. */
  previousId?: string | null;
  /** Optional fallback when user cancels the Fill-in modal during default auto-apply. */
  onBlankFallback?: () => Promise<void>;
}

export interface TemplateFillState {
  template: LocalNote;
  mode: 'create' | 'insert';
  prompts: TemplatePrompt[];
  range?: SlashRange | null;
  stillCurrent?: () => boolean;
  clipboard: string;
  referenceDate: Date;
  overrides?: TemplateCreateOverrides;
}

export interface PendingTemplateCursor {
  noteId: string;
  body: string;
  offset: number;
}

export interface UseTemplatesDeps {
  templateNotes: readonly LocalNote[];
  userSettings: UserSettings;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  isPro: boolean;
  onOpenUpgrade: (trigger: UpgradeTrigger) => void;
  shutViews: ReadonlySet<View>;
  onSelectView: (next: View) => Promise<void> | void;
  /** Resolve folder -> space when Spaces is enabled. */
  spaceOfFolder: ReadonlyMap<string, SpaceId>;
  /** Current space filter, or null when Spaces is off / All. */
  filterSpace: SpaceId | null;
  inheritedFolderId: () => string | null | false;
  inheritedTags: () => string[];
  selected: LocalNote | undefined;
  selectedEditorMode: 'formatted' | 'markdown';
  editorRef: React.RefObject<EditorHandle | null>;
  onTitleChange: (id: string, title: string) => Promise<void> | void;
  withFreshestBody: (note: LocalNote) => LocalNote;
  journalDraft?: (id: string) => string | undefined;
  isNoteLocked?: (note: LocalNote) => boolean;
  flushEditingBody: () => void;
  refresh: () => Promise<LocalNote[]>;
  scheduleSync: () => void;
  runSync: () => Promise<void>;
  discardIfEmpty: (id: string | null, silent?: boolean) => Promise<boolean>;
  openTemplate: (id: string) => void;
  revealNote: (note: LocalNote, opts?: { openBookmark?: boolean }) => void;
  openInCalendar: (id: string) => void;
  setSelectedId: (id: string | null) => void;
  setDrawerOpen: (open: boolean) => void;
  pendingFocus: React.MutableRefObject<'title' | 'body' | null>;
  calendarNewDay: () => string;
  calendarAlertDefaults: { timed: Alert[]; allDay: Alert[] };
  askForRemindersOnce: () => void;
  flashToast: (message: string) => void;
  t: (key: string) => string;
}

function templatePresentationTrackers(trackers: Record<string, unknown> | undefined) {
  const font = serializeNoteFont(readNoteFont(trackers));
  const headingSizes = readHeadingSizes(trackers);
  if (!font && !headingSizes) return undefined;
  return {
    ...(font && { [NOTE_FONT_KEY]: font }),
    ...(headingSizes && { [HEADING_SIZES_KEY]: headingSizes }),
  };
}

async function readClipboardSafely(): Promise<string> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      return await navigator.clipboard.readText();
    }
  } catch {
    // Permission denied, unsupported context, or unfocused document: graceful empty fallback.
  }
  return '';
}

function captureClipboardForTemplate(
  defaultTitle: string | undefined,
  body: string,
  allowClipboard: boolean,
): Promise<string> {
  if (!allowClipboard) return Promise.resolve('');
  if (!RAW_CLIPBOARD_RE.test(defaultTitle ?? '') && !RAW_CLIPBOARD_RE.test(body)) {
    return Promise.resolve('');
  }
  return readClipboardSafely();
}

/** When inserting a template into an untitled open note, resolve its title from
 *  `defaultTitle` first, falling back to the template's own name. Existing
 *  titles stay untouched so mid-note snippet inserts never overwrite them. */
export function resolveInsertTitlePattern(
  template: Pick<LocalNote, 'title' | 'trackers'>,
  open: Pick<LocalNote, 'title'> | undefined,
): string | undefined {
  if (!open || open.title.trim() !== '') return undefined;
  const meta = readTemplateMeta(template.trackers);
  return meta.defaultTitle?.trim() || template.title.trim() || undefined;
}

/**
 * Owns Template state, Pro limit gating (3 free active templates, unlimited Pro),
 * CRUD, instantiation, inline insertion and the `{{cursor}}` handoff ref. The
 * engine and editor-insert modules stay lazily imported, off the boot bundle.
 */
export function useTemplates(deps: UseTemplatesDeps) {
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const [templatesModal, setTemplatesModal] = useState<TemplatesModalState>(null);
  const [templateFill, setTemplateFill] = useState<TemplateFillState | null>(null);
  const pendingCursorRef = useRef<PendingTemplateCursor | null>(null);
  const sourceHandleRef = useRef<MarkdownSourceHandle | null>(null);

  const setSourceHandle = useCallback((handle: MarkdownSourceHandle | null) => {
    sourceHandleRef.current = handle;
  }, []);

  const consumePendingCursor = useCallback((noteId: string): { body: string; offset: number } | null => {
    const cur = pendingCursorRef.current;
    if (!cur || cur.noteId !== noteId) return null;
    pendingCursorRef.current = null;
    return { body: cur.body, offset: cur.offset };
  }, []);

  /** Free users get 3 active templates; Pro unlocks unlimited. */
  const canAddTemplates = useCallback((addingCount = 1): boolean => {
    const d = depsRef.current;
    if (proUnlocked(d.isPro)) return true;
    if (d.templateNotes.length + addingCount > FREE_TEMPLATE_LIMIT) {
      d.onOpenUpgrade('templates');
      return false;
    }
    return true;
  }, []);

  /** Copy custom own icon & color registers from one note/template id to another. */
  const copyOwnLook = useCallback((sourceId: string, targetId: string) => {
    const d = depsRef.current;
    d.mutateSettings((prev) => {
      const icon = noteOwnIcon(prev.itemStyles, sourceId);
      const color = noteOwnColor(prev.itemStyles, sourceId);
      if (!icon && !color) return prev;
      const patch: { icon?: string; color?: string } = {};
      if (icon) patch.icon = icon;
      if (color) patch.color = color;
      const nextStyles = setItemLook(prev.itemStyles, noteLookKey(targetId), patch);
      return nextStyles === prev.itemStyles ? prev : { ...prev, itemStyles: nextStyles };
    });
  }, []);

  /** Find the live default template configured for `targetType`, if still active and matching. */
  const findDefaultTemplate = useCallback((targetType: TemplateTargetType): LocalNote | null => {
    const d = depsRef.current;
    const id = readDefaultTemplateId(d.userSettings.defaultTemplates, targetType);
    if (!id) return null;
    const match = d.templateNotes.find((n) => n.id === id && n.trashed === 0 && n.deleted === 0);
    if (!match) return null;
    return readTemplateMeta(match.trackers).targetType === targetType ? match : null;
  }, []);

  /** Execute creating a new item (or populating a reusable journal shell) from a template. */
  const executeCreate = useCallback(async function create(
    template: LocalNote,
    answers: Record<string, string>,
    clipboard: string,
    referenceDate: Date,
    overrides?: TemplateCreateOverrides,
    closeFill?: () => void,
  ): Promise<string | null> {
    const d = depsRef.current;
    const meta = readTemplateMeta(template.trackers);
    const targetType = meta.targetType;

    // Respect locked section gates: never create silently behind a shut section.
    const targetSection = sectionOf({ type: targetType });
    if (targetSection && d.shutViews.has(targetSection)) {
      closeFill?.();
      if (overrides?.onCreated) d.flashToast(d.t('security:protectedGate.sectionTitle'));
      else void d.onSelectView(targetSection);
      return null;
    }

    // Folder inheritance: explicit override > active folder > template's default folder
    // (only when it still exists and belongs to the active space).
    let folderId = overrides?.folderId !== undefined
      ? overrides.folderId
      : d.inheritedFolderId();
    if (folderId === false) return null;
    closeFill?.();
    if (folderId === null && template.folderId) {
      const exists = d.userSettings.folders.some((f) => f.id === template.folderId);
      const allowedSpace = !d.filterSpace || inSpace({ folderId: template.folderId }, d.filterSpace, d.spaceOfFolder);
      if (exists && allowedSpace) folderId = template.folderId;
    }

    const tags = newItemTags(d.inheritedTags(), template.tags, overrides?.extraTags);

    const folderName = folderId
      ? (d.userSettings.folders.find((f) => f.id === folderId)?.name ?? '')
      : '';
    // The title the item gets without the template (Date titles, #1262): a
    // title the template sets wins over it.
    const fallbackTitle = targetType === 'journal'
      ? newJournalTitle(referenceDate, d.userSettings)
      : newDateTitle(targetType, new Date(), d.userSettings);

    const newNoteId = overrides?.reuseJournalEntry ? overrides.reuseJournalEntry.id : crypto.randomUUID();
    const { resolveTemplate } = await import('./templateEngine');

    const createdAt = overrides?.reuseJournalEntry?.createdAt ?? new Date().toISOString();
    const titlePattern = overrides?.titleOverride?.trim()
      ? undefined
      : (meta.defaultTitle?.trim() || undefined);
    const baseTitle = overrides?.titleOverride?.trim() || fallbackTitle;

    const resolved = resolveTemplate(
      titlePattern,
      template.body,
      {
        referenceDate,
        weekStart: d.userSettings.weekStart,
        title: baseTitle,
        folder: folderName,
        tags,
        createdAt,
        noteId: newNoteId,
        clipboard,
        answers,
      },
      { emitCursorSentinel: false },
    );

    const finalTitle = overrides?.titleOverride?.trim()
      ? overrides.titleOverride.trim()
      : (resolved.title.trim() || fallbackTitle);
    const finalBody = resolved.body === '' ? newItemBody(targetType, d.userSettings.editorMode) : resolved.body;
    const presentation = templatePresentationTrackers(template.trackers);

    // Populate an existing empty check-in entry when reusing today/backfilled journal shell.
    if (overrides?.reuseJournalEntry) {
      const target = overrides.reuseJournalEntry;
      // Flush before entering Dexie. A fill-in prompt can outlive the empty
      // entry, and a second draft can arrive while the write is queued.
      const draft = depsRef.current.withFreshestBody(target).body;
      const written = await updateNoteFrom(target.id, (current) => {
        const latest = depsRef.current;
        if (current.updatedAt !== target.updatedAt || current.body !== target.body || current.archived === 1 ||
            current.folderId !== target.folderId || draft !== target.body ||
            (latest.journalDraft?.(target.id) ?? draft) !== target.body ||
            latest.shutViews.has('journal') ||
            !reusableCheckInForDay([current], toLocalIso(referenceDate), latest.isNoteLocked ?? ((n) => n.pinProtected === 1))) return null;
        return {
          title: meta.defaultTitle?.trim() ? finalTitle : current.title,
          body: finalBody,
          tags: [...new Set([...current.tags, ...tags])],
          ...(presentation && { trackers: { ...presentation, ...current.trackers } }),
        };
      });
      if (!written) {
        // New Journal would create a separate entry if this row had
        // already changed before the prompt. Keep the answers and resolve
        // any ID tokens against that new entry.
        return create(template, answers, clipboard, referenceDate, {
          ...overrides, reuseJournalEntry: undefined,
          previousId: overrides.previousId === target.id ? undefined : overrides.previousId,
        });
      }
      if (resolved.cursorOffset !== null) {
        pendingCursorRef.current = { noteId: target.id, body: finalBody, offset: resolved.cursorOffset };
      }
      copyOwnLook(template.id, target.id);
      if (overrides.previousId && overrides.previousId !== target.id) {
        await d.discardIfEmpty(overrides.previousId);
      }
      await d.refresh();
      d.scheduleSync();
      d.pendingFocus.current = 'body';
      d.setSelectedId(target.id);
      d.setDrawerOpen(false);
      return target.id;
    }

    // An event the caller gave a time (the quick add) takes the timed default.
    const timed = !!overrides?.trackers?.time;
    const base: Record<string, unknown> | undefined = presentation || overrides?.trackers
      ? { ...presentation, ...overrides?.trackers } : undefined;
    if (base) delete base[TEMPLATE_KEY];
    const { trackers, addedAlerts } = newItemDates(targetType, base, {
      day: toLocalIso(referenceDate),
      calendarDay: toLocalIso(referenceDate),
      today: toLocalIso(new Date()),
      defaultAlerts: newEventAlerts(d.isPro, d.calendarAlertDefaults, timed),
    });

    if (targetType === 'event' && depsRef.current.shutViews.has('calendar')) return null;
    if (resolved.cursorOffset !== null) {
      pendingCursorRef.current = { noteId: newNoteId, body: finalBody, offset: resolved.cursorOffset };
    }

    // Asked for, even when the template is title-only or checkbox-only.
    const created = await makeNewItem(
      { title: finalTitle, body: finalBody, tags, starred: Boolean(overrides?.starred), type: targetType, folderId, id: newNoteId, createdAt, trackers },
      { patch: { title: finalTitle }, mark: 'asked-quiet' },
    );

    if (addedAlerts) d.askForRemindersOnce();
    copyOwnLook(template.id, created.id);
    if (overrides?.color) {
      const tint = overrides.color;
      d.mutateSettings((prev) => {
        const nextStyles = setItemLook(prev.itemStyles, noteLookKey(created.id), { color: tint });
        return nextStyles === prev.itemStyles ? prev : { ...prev, itemStyles: nextStyles };
      });
    }

    if (overrides?.previousId && overrides.previousId !== created.id) {
      await d.discardIfEmpty(overrides.previousId);
    }

    const freshList = await d.refresh();
    const fresh = freshList.find((n) => n.id === created.id) ?? created;
    d.scheduleSync();
    d.pendingFocus.current = resolved.cursorOffset !== null || finalTitle ? 'body' : 'title';
    if (overrides?.onCreated) overrides.onCreated(created.id);
    else if (overrides?.openInCalendar) d.openInCalendar(created.id);
    else d.revealNote(fresh, { openBookmark: false });
    d.setDrawerOpen(false);
    return created.id;
  }, [copyOwnLook]);

  // A dock can stay open through a pane switch. Keep the document and
  // selection from the gesture, before clipboard reads, imports or prompts.
  const slashTargets = useRef(new WeakMap<SlashRange, () => boolean>());
  const captureInsert = useCallback((range?: SlashRange | null, editorOnly = false) => {
    const { selected, selectedEditorMode, editorRef } = depsRef.current;
    const id = selected?.id;
    const inNote = () => {
      const current = depsRef.current.selected;
      return !!current && current.id === id && current.locked !== 1 && current.trashed !== 1 &&
        depsRef.current.selectedEditorMode === selectedEditorMode;
    };
    if (selectedEditorMode === 'markdown') {
      const source = sourceHandleRef.current;
      const valid = editorOnly ? undefined : source?.captureSelection?.();
      return () => !range && !!source && inNote() &&
        (source.captureSelection ? sourceHandleRef.current?.captureSelection === source.captureSelection
          : sourceHandleRef.current === source) && (!valid || valid());
    }
    const editor = editorRef.current?.getEditor();
    if (!editor || editor.isDestroyed) return () => false;
    const { doc, selection } = editor.state;
    if (range && (range.from < 0 || range.to > doc.content.size || range.to <= range.from ||
      !doc.textBetween(range.from, range.to).startsWith('/'))) return () => false;
    return () => inNote() && depsRef.current.editorRef.current?.getEditor() === editor && !editor.isDestroyed &&
      (editorOnly || (editor.state.doc === doc && (!!range || editor.state.selection.eq(selection))));
  }, []);

  /** Execute inserting a resolved template body into the currently open markdown note.
   *  When the open note is untitled, also fills its title from the template's
   *  `defaultTitle` (falling back to the template name). */
  const executeInsert = useCallback(async (
    template: LocalNote,
    answers: Record<string, string>,
    clipboard: string,
    referenceDate: Date,
    stillCurrent: () => boolean,
    range?: SlashRange | null,
  ): Promise<boolean> => {
    const d = depsRef.current;
    const open = d.selected;
    if (!stillCurrent() || !open || open.type === 'template' || open.locked === 1 || open.trashed === 1) return false;

    const folderName = open.folderId
      ? (d.userSettings.folders.find((f) => f.id === open.folderId)?.name ?? '')
      : '';
    const { resolveTemplate } = await import('./templateEngine');
    const isRich = d.selectedEditorMode !== 'markdown';
    const titlePattern = resolveInsertTitlePattern(template, open);

    const resolved = resolveTemplate(
      titlePattern,
      template.body,
      {
        referenceDate,
        weekStart: d.userSettings.weekStart,
        title: open.title,
        folder: folderName,
        tags: open.tags ?? [],
        createdAt: open.createdAt,
        noteId: open.id,
        clipboard,
        answers,
      },
      { emitCursorSentinel: isRich },
    );

    let inserted = false;
    if (isRich) {
      const { insertTemplateMarkdownInEditor } = await import('./editorTemplateInsert');
      if (!stillCurrent()) return false;
      inserted = insertTemplateMarkdownInEditor(depsRef.current.editorRef.current?.getEditor(), resolved.body, range);
      if (inserted && range) {
        slashTargets.current.set(range, () => false);
        setTemplatesModal((modal) => modal?.mode === 'insert' && modal.range === range
          ? { ...modal, range: null } : modal);
      }
    } else {
      const source = sourceHandleRef.current;
      if (!source || !stillCurrent()) return false;
      inserted = source.insertText(resolved.body, resolved.cursorOffset);
    }

    if (inserted && titlePattern && resolved.title.trim()) {
      await d.onTitleChange(open.id, resolved.title.trim());
    }
    return inserted;
  }, []);

  /** Entry point: use a template to create a new item (explicit click/Ninja/Banner). */
  const handleUseTemplate = useCallback(async (
    template: LocalNote,
    opts?: TemplateOpenOptions & { allowClipboard?: boolean; overrides?: TemplateCreateOverrides },
  ): Promise<string | null> => {
    const d = depsRef.current;
    const freshTemplate = d.selected?.id === template.id ? d.withFreshestBody(template) : template;
    const meta = readTemplateMeta(freshTemplate.trackers);
    const allowClipboard = opts?.allowClipboard ?? true;
    const now = new Date();
    const overrides = opts?.onCreated ? { ...opts.overrides, onCreated: opts.onCreated } : opts?.overrides;
    const chosen = !overrides?.referenceDate && meta.targetType === 'event' ? d.calendarNewDay() : null;
    const referenceDate = overrides?.referenceDate ?? (chosen && chosen !== toLocalIso(now) ? dayAtNoon(chosen) : now);
    // Capture clipboard synchronously inside the user gesture before awaiting dynamic import.
    const clipboardPromise = captureClipboardForTemplate(meta.defaultTitle, freshTemplate.body, allowClipboard);

    const targetSection = sectionOf({ type: meta.targetType });
    if (targetSection && d.shutViews.has(targetSection)) {
      if (!opts?.keepOpen) setTemplatesModal(null);
      if (overrides?.onCreated) d.flashToast(d.t('security:protectedGate.sectionTitle'));
      else void d.onSelectView(targetSection);
      return null;
    }

    const [{ extractTemplatePrompts }, clipboard] = await Promise.all([
      import('./templateEngine'),
      clipboardPromise,
    ]);
    const prompts = extractTemplatePrompts(meta.defaultTitle, freshTemplate.body, referenceDate);
    if (!opts?.keepOpen) setTemplatesModal(null);

    if (prompts.length > 0) {
      setTemplateFill({
        template: freshTemplate,
        mode: 'create',
        prompts,
        clipboard,
        referenceDate,
        overrides,
      });
      return null;
    }

    return executeCreate(freshTemplate, {}, clipboard, referenceDate, overrides);
  }, [executeCreate]);

  /** Entry point: insert a template body into the currently open editor (toolbar, `/`, Ninja). */
  const handleInsertTemplate = useCallback(async (
    template: LocalNote,
    range?: SlashRange | null,
    opts?: { keepOpen?: boolean },
  ): Promise<boolean> => {
    // A picker passes null after consuming its slash range. A direct Ninja
    // action omits the argument and belongs to the active editor instead.
    if ((range === null || opts?.keepOpen) && templatesModal?.mode === 'insert' && !templatesModal.ownsEditor()) return false;
    const stillCurrent = (range && slashTargets.current.get(range)) ?? captureInsert(range);
    if (!stillCurrent()) return false;
    const d = depsRef.current;
    const freshTemplate = d.selected?.id === template.id ? d.withFreshestBody(template) : template;
    const referenceDate = new Date();
    const titlePattern = resolveInsertTitlePattern(freshTemplate, d.selected);
    const clipboardPromise = captureClipboardForTemplate(titlePattern, freshTemplate.body, true);

    const [{ extractTemplatePrompts }, clipboard] = await Promise.all([
      import('./templateEngine'),
      clipboardPromise,
    ]);
    if (!stillCurrent()) return false;
    const prompts = extractTemplatePrompts(titlePattern, freshTemplate.body, referenceDate);
    if (!opts?.keepOpen) setTemplatesModal(null);

    if (prompts.length > 0) {
      setTemplateFill({
        template: freshTemplate,
        mode: 'insert',
        stillCurrent,
        prompts,
        range,
        clipboard,
        referenceDate,
      });
      return true;
    }

    return executeInsert(freshTemplate, {}, clipboard, referenceDate, stillCurrent, range);
  }, [captureInsert, executeInsert, templatesModal]);

  /** Apply the user's configured default template for `targetType` if one exists.
   *  Returns `{ handled: true, id }` when a default template took over (or opened
   *  Fill-in with `id: null`), or `{ handled: false }` to create blank. */
  const applyDefaultTemplateFor = useCallback(async (
    targetType: TemplateTargetType,
    overrides?: TemplateCreateOverrides,
  ): Promise<{ handled: boolean; id: string | null }> => {
    const tpl = findDefaultTemplate(targetType);
    if (!tpl) return { handled: false, id: null };
    // Never read OS clipboard on automatic default-template creation.
    const id = await handleUseTemplate(tpl, { allowClipboard: false, overrides });
    return { handled: true, id };
  }, [findDefaultTemplate, handleUseTemplate]);

  const handleFillSubmit = useCallback((answers: Record<string, string>) => {
    const pending = templateFill;
    if (!pending) return;
    if (pending.mode === 'create') {
      return executeCreate(pending.template, answers, pending.clipboard, pending.referenceDate, pending.overrides, () => setTemplateFill(null));
    }
    setTemplateFill(null);
    if (pending.stillCurrent) {
      void executeInsert(pending.template, answers, pending.clipboard, pending.referenceDate, pending.stillCurrent, pending.range);
    }
  }, [templateFill, executeCreate, executeInsert]);

  const handleFillCancel = useCallback(() => {
    const pending = templateFill;
    setTemplateFill(null);
    if (pending?.mode === 'create' && pending.overrides?.onBlankFallback) {
      void pending.overrides.onBlankFallback();
    }
  }, [templateFill]);

  /** Create a brand-new blank template and open it in the editor. */
  const handleNewTemplate = useCallback(async (
    targetType: TemplateTargetType = 'note',
    opts?: TemplateOpenOptions,
  ) => {
    const d = depsRef.current;
    if (!canAddTemplates(1)) return;
    if (!opts?.keepOpen) setTemplatesModal(null);
    const created = await createNote(
      '',
      '',
      [],
      false,
      'template',
      null,
      { counted: false, trackers: writeTemplateMeta(undefined, { targetType }) },
    );
    await d.refresh();
    d.scheduleSync();
    d.pendingFocus.current = 'title';
    (opts?.onCreated ?? d.openTemplate)(created.id);
  }, [canAddTemplates]);

  const handleImportTemplates = useCallback(async (files: File[], opts?: TemplateOpenOptions) => {
    if (!canAddTemplates(Math.max(1, files.length)) || !files.length) return;
    const d = depsRef.current;
    const parsed = [];
    try {
      const { parseMarkdownFile, readImportText } = await import('../import/markdownFile');
      // Read the batch before saving so an unreadable file can be retried without duplicates.
      for (const file of files) parsed.push(parseMarkdownFile(file.name, await readImportText(file)));
    } catch {
      d.flashToast(d.t('shell:markdown.openFailed'));
      return;
    }
    if (!canAddTemplates(parsed.length)) return;
    let first: LocalNote | undefined;
    try {
      for (const { title, body, tags, trackers } of parsed) {
        const created = await createNote(title, body, tags, false, 'template', null, {
          counted: false, trackers: writeTemplateMeta(templatePresentationTrackers(trackers), readTemplateMeta(trackers)),
        });
        first ??= created;
      }
    } catch {
      d.flashToast(d.t('shell:shareInbox.failed'));
    }
    if (!first) return;
    await d.refresh();
    d.scheduleSync();
    if (!opts?.keepOpen) setTemplatesModal(null);
    (opts?.onCreated ?? d.openTemplate)(first.id);
  }, [canAddTemplates]);

  /** Create a template from one of the built-in starter blueprints. */
  const handleAddStarter = useCallback(async (
    starter: StarterTemplateDef,
    opts?: TemplateOpenOptions,
  ) => {
    const d = depsRef.current;
    if (!canAddTemplates(1)) return;
    const title = d.t(starter.nameKey);
    const created = await createNote(
      title,
      starter.body,
      [...starter.tags],
      false,
      'template',
      null,
      {
        counted: false,
        trackers: writeTemplateMeta(undefined, {
          targetType: starter.targetType,
          ...(starter.defaultTitle ? { defaultTitle: starter.defaultTitle } : {}),
        }),
      },
    );
    await d.refresh();
    d.scheduleSync();
    if (!opts?.keepOpen) setTemplatesModal(null);
    (opts?.onCreated ?? d.openTemplate)(created.id);
  }, [canAddTemplates]);

  /** Build a transient LocalNote wrapper around an offline Gallery template. */
  const galleryVirtualNote = useCallback((tpl: GalleryTemplate): LocalNote => {
    const now = new Date().toISOString();
    const baseTrackers: Record<string, unknown> = {
      ...(tpl.font ? { [NOTE_FONT_KEY]: tpl.font } : {}),
      ...(tpl.headingSizes ? { [HEADING_SIZES_KEY]: tpl.headingSizes } : {}),
    };
    return {
      id: `gallery:${tpl.id}`,
      title: tpl.name,
      body: tpl.body,
      tags: [...tpl.tags],
      starred: 0,
      locked: 0,
      pinProtected: 0,
      archived: 0,
      trashed: 0,
      deleted: 0,
      dirty: 0,
      type: 'template',
      folderId: null,
      createdAt: now,
      updatedAt: now,
      editedAt: now,
      trackers: writeTemplateMeta(baseTrackers, {
        targetType: tpl.targetType,
        ...(tpl.defaultTitle ? { defaultTitle: tpl.defaultTitle } : {}),
      }),
    };
  }, []);

  /** Use an offline Gallery template immediately (free and unlimited; never touches the 3-slot cap). */
  const handleUseGalleryTemplate = useCallback((
    tpl: GalleryTemplate,
    opts?: TemplateOpenOptions & { mode?: 'create' | 'insert'; range?: SlashRange | null },
  ) => {
    const virtual = galleryVirtualNote(tpl);
    if (opts?.mode === 'insert') {
      return handleInsertTemplate(virtual, opts.range, opts.keepOpen ? { keepOpen: true } : undefined);
    }
    return handleUseTemplate(virtual, {
      ...opts,
      overrides: tpl.color ? { color: tpl.color } : undefined,
    });
  }, [galleryVirtualNote, handleInsertTemplate, handleUseTemplate]);

  /** Copy an offline Gallery template into My templates for editing (respects 3-slot Free cap). */
  const handleSaveGalleryTemplate = useCallback(async (
    tpl: GalleryTemplate,
    opts?: TemplateOpenOptions,
  ) => {
    const d = depsRef.current;
    if (!canAddTemplates(1)) return;
    const baseTrackers: Record<string, unknown> = {
      ...(tpl.font ? { [NOTE_FONT_KEY]: tpl.font } : {}),
      ...(tpl.headingSizes ? { [HEADING_SIZES_KEY]: tpl.headingSizes } : {}),
    };
    const created = await createNote(
      tpl.name,
      tpl.body,
      [...tpl.tags],
      false,
      'template',
      null,
      {
        counted: false,
        trackers: writeTemplateMeta(baseTrackers, {
          targetType: tpl.targetType,
          ...(tpl.defaultTitle ? { defaultTitle: tpl.defaultTitle } : {}),
        }),
      },
    );
    if (tpl.color) {
      const tint = tpl.color;
      d.mutateSettings((prev) => {
        const nextStyles = setItemLook(prev.itemStyles, noteLookKey(created.id), { color: tint });
        return nextStyles === prev.itemStyles ? prev : { ...prev, itemStyles: nextStyles };
      });
    }
    await d.refresh();
    d.scheduleSync();
    d.flashToast(d.t('notes:templates.savedToast'));
    if (!opts?.keepOpen) setTemplatesModal(null);
    (opts?.onCreated ?? d.openTemplate)(created.id);
  }, [canAddTemplates]);

  /** Save an existing note/task/journal/event as a reusable template. */
  const handleSaveAsTemplate = useCallback(async (source: LocalNote) => {
    const d = depsRef.current;
    if (
      source.type !== 'note' &&
      source.type !== 'task' &&
      source.type !== 'journal' &&
      source.type !== 'event'
    ) {
      return;
    }
    if (!canAddTemplates(1)) return;
    if (d.selected?.id === source.id) d.flushEditingBody();
    const fresh = d.withFreshestBody(source);
    const created = await createNote(
      fresh.title.trim(),
      fresh.body,
      [...(fresh.tags ?? [])],
      false,
      'template',
      fresh.folderId ?? null,
      {
        counted: false,
        trackers: writeTemplateMeta(templatePresentationTrackers(fresh.trackers), { targetType: source.type }),
      },
    );
    copyOwnLook(source.id, created.id);
    await d.refresh();
    d.scheduleSync();
    d.flashToast(d.t('notes:templates.savedToast'));
    d.openTemplate(created.id);
  }, [canAddTemplates, copyOwnLook]);

  /** Duplicate an existing template (Pro-gated by the 3-template Free cap). */
  const handleDuplicateTemplate = useCallback(async (
    template: LocalNote,
    opts?: TemplateOpenOptions,
  ) => {
    const d = depsRef.current;
    if (!canAddTemplates(1)) return;
    if (d.selected?.id === template.id) d.flushEditingBody();
    const copy = await duplicateNote(template.id);
    if (!copy) return;
    copyOwnLook(template.id, copy.id);
    await d.refresh();
    d.scheduleSync();
    if (!opts?.keepOpen) setTemplatesModal(null);
    (opts?.onCreated ?? d.openTemplate)(copy.id);
  }, [canAddTemplates, copyOwnLook]);

  /** Update a template's targetType and/or defaultTitle pattern from the banner. */
  const handleChangeMeta = useCallback(async (templateId: string, nextMeta: TemplateMeta) => {
    const d = depsRef.current;
    const current = (await getNote(templateId)) ?? d.templateNotes.find((n) => n.id === templateId);
    if (!current || current.type !== 'template') return;
    const oldMeta = readTemplateMeta(current.trackers);
    const trackers = writeTemplateMeta(current.trackers, nextMeta);
    await updateNote(templateId, { trackers });
    // If targetType changed and this template was the default for the old type, clear that default.
    if (oldMeta.targetType !== nextMeta.targetType) {
      d.mutateSettings((prev) => {
        if (readDefaultTemplateId(prev.defaultTemplates, oldMeta.targetType) !== templateId) return prev;
        return {
          ...prev,
          defaultTemplates: writeDefaultTemplateId(prev.defaultTemplates, oldMeta.targetType, null),
        };
      });
    }
    await d.refresh();
    d.scheduleSync();
  }, []);

  /** Set or clear a template as the synced default for its targetType. */
  const handleToggleDefault = useCallback((templateId: string, targetType: TemplateTargetType, on: boolean) => {
    depsRef.current.mutateSettings((prev) => {
      const next = writeDefaultTemplateId(prev.defaultTemplates, targetType, on ? templateId : null);
      return next === prev.defaultTemplates ? prev : { ...prev, defaultTemplates: next };
    });
  }, []);

  /** Move a template to Trash and clear any default-template slot pointing to it. */
  const handleDeleteTemplate = useCallback(async (template: LocalNote) => {
    const d = depsRef.current;
    const meta = readTemplateMeta(template.trackers);
    await trashNote(template.id);
    d.mutateSettings((prev) => {
      if (readDefaultTemplateId(prev.defaultTemplates, meta.targetType) !== template.id) return prev;
      return {
        ...prev,
        defaultTemplates: writeDefaultTemplateId(prev.defaultTemplates, meta.targetType, null),
      };
    });
    await d.refresh();
    void d.runSync();
  }, []);

  const handleEditTemplate = useCallback((template: LocalNote, opts?: TemplateOpenOptions) => {
    if (!opts?.keepOpen) setTemplatesModal(null);
    (opts?.onCreated ?? depsRef.current.openTemplate)(template.id);
  }, []);

  const handleOpenInsertPicker = useCallback((range?: SlashRange) => {
    if (range) slashTargets.current.set(range, captureInsert(range));
    setTemplatesModal({ mode: 'insert', range: range ?? null, ownsEditor: captureInsert(null, true) });
  }, [captureInsert]);

  const handlePickSlashTemplate = useCallback((templateId: string, range: SlashRange) => {
    const tpl = depsRef.current.templateNotes.find((n) => n.id === templateId);
    if (!tpl) return;
    void handleInsertTemplate(tpl, range);
  }, [handleInsertTemplate]);

  const slashCandidates = useMemo<SlashTemplateCandidate[]>(
    () => deps.templateNotes.map((tpl) => ({
      id: tpl.id,
      title: tpl.title.trim() || deps.t('notes:templates.untitled'),
      targetType: readTemplateMeta(tpl.trackers).targetType,
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `t` is stable per locale render.
    [deps.templateNotes],
  );

  return {
    templatesModal,
    setTemplatesModal,
    templateFill,
    canAddTemplates,
    isCalendarShut: () => depsRef.current.shutViews.has('calendar'),
    findDefaultTemplate,
    applyDefaultTemplateFor,
    consumePendingCursor,
    setSourceHandle,
    slashCandidates,
    handleUseTemplate,
    handleInsertTemplate,
    handleFillSubmit,
    handleFillCancel,
    handleNewTemplate,
    handleImportTemplates,
    handleAddStarter,
    handleUseGalleryTemplate,
    handleSaveGalleryTemplate,
    handleSaveAsTemplate,
    handleDuplicateTemplate,
    handleChangeMeta,
    handleToggleDefault,
    toggleTemplateDefault: (tpl: LocalNote, makeDefault: boolean) =>
      handleToggleDefault(tpl.id, readTemplateMeta(tpl.trackers).targetType, makeDefault),
    handleDeleteTemplate,
    handleEditTemplate,
    handleOpenInsertPicker,
    handlePickSlashTemplate,
  };
}
