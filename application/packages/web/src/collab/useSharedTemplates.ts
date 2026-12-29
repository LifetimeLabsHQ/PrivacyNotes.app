import { createElement, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import type { EditorHandle } from '../Editor';
import type { ImportedNote } from '../import/types';
import { runAfterDraftLeave } from '../editorMergeGuard';
import { ClipboardText, Plus } from '../icons';
import { toLocalIso } from '../intlFormat';
import { dayAtNoon } from '../localDate';
import type { NewMenuOption } from '../NewButton';
import { newItemTags, newJournalTitle } from '../newItem';
import { HEADING_SIZES_KEY, NOTE_FONT_KEY, readHeadingSizes, readNoteFont, serializeNoteFont } from '../noteFont';
import type { SlashRange, SlashTemplateCandidate } from '../SlashSuggestion';
import { readDefaultTemplateId, writeDefaultTemplateId } from '../templates/defaultTemplates';
import type { StarterTemplateDef } from '../templates/starterTemplates';
import type { TemplatePrompt } from '../templates/templateEngine';
import { isTemplateTargetType, readTemplateMeta, writeTemplateMeta, type TemplateMeta, type TemplateTargetType } from '../templates/templateMeta';
import { loadLocalSettings } from '../userSettings';
import type { EncryptedYjsSession } from './encryptedYjsSession';
import { cloneXmlFragmentNodes, sanitizeSharedBody } from './sharedBoundary';
import { listSharedTemplateNotes, sharedItemToLocalNote, viewForSharedNoteType } from './sharedSpaceAdapter';
import {
  bodyFragmentName, createSharedItem, duplicateSharedItem, readSharedBody, readSharedDefaultTemplates,
  readSharedHiddenSections, trashSharedItem, updateSharedItemMeta, writeSharedDefaultTemplates, type SharedItemMeta,
} from './sharedSpaceModel';

type OpenOptions = { keepOpen?: boolean };
type Overrides = {
  referenceDate?: Date;
  onBlankFallback?: () => void;
  openExisting?: () => boolean;
};
type Insert = { mode: 'insert'; noteId: string; range: SlashRange | null; ownsEditor: () => boolean };
type Picker = { mode: 'create'; initialFilter?: TemplateTargetType; referenceDay?: string } | Insert;
type Use = { mode: 'create'; overrides?: Overrides } | Insert;
type Fill = Use & { template: LocalNote; prompts: TemplatePrompt[]; referenceDate: Date };

function presentation(trackers: LocalNote['trackers']) {
  const font = serializeNoteFont(readNoteFont(trackers));
  const sizes = readHeadingSizes(trackers);
  return { ...(font && { [NOTE_FONT_KEY]: font }), ...(sizes && { [HEADING_SIZES_KEY]: sizes }) };
}

export function useSharedTemplates({
  session, docTick, readOnly, folderFilter, tagFilter, openItem, flashToast,
}: {
  session: EncryptedYjsSession;
  docTick: number;
  readOnly: boolean;
  folderFilter: string | null;
  tagFilter: string | null;
  openItem: (id: string, type: TemplateTargetType | 'template') => void;
  flashToast: (text: string, tone?: 'danger') => void;
}) {
  const { t } = useTranslation(['notes', 'shell']);
  const { doc } = session;
  const [templatesModal, setTemplatesModal] = useState<Picker | null>(null);
  const [fillModal, setFillModal] = useState<Fill | null>(null);
  const editorRef = useRef<EditorHandle | null>(null);
  const pendingInitRef = useRef(new Map<string, { markdown: string }>());
  const templates = useMemo(() => { void docTick; return listSharedTemplateNotes(doc, readOnly); }, [doc, readOnly, docTick]);
  const defaultTemplates = useMemo(() => { void docTick; return readSharedDefaultTemplates(doc); }, [doc, docTick]);
  const canWrite = () => !readOnly && session.canEdit();
  const live = (id: string) => {
    const item = doc.getMap<SharedItemMeta>('items').get(id);
    return item && !item.deleted && !item.trashed ? item : undefined;
  };
  const templateById = (id: string) => {
    const item = live(id);
    return item?.kind === 'template' ? sharedItemToLocalNote(doc, item, readOnly) : undefined;
  };

  function queuePendingInit(id: string, markdown: string) {
    if (markdown && !doc.getXmlFragment(bodyFragmentName(id)).length) pendingInitRef.current.set(id, { markdown });
  }

  function consumePendingInit(id: string) {
    const pending = pendingInitRef.current.get(id);
    pendingInitRef.current.delete(id);
    return pending?.markdown ?? null;
  }

  function edit(id: string, opts?: OpenOptions) {
    if (!canWrite() || live(id)?.kind !== 'template') return;
    const markdown = readSharedBody(doc, id);
    if (markdown && !doc.getXmlFragment(bodyFragmentName(id)).length) pendingInitRef.current.set(id, { markdown });
    if (!opts?.keepOpen) setTemplatesModal(null);
    openItem(id, 'template');
  }

  function handleNewTemplate(targetType: TemplateTargetType = 'note', opts?: OpenOptions) {
    if (!canWrite()) return;
    edit(createSharedItem(doc, {
      kind: 'template', title: '', allowEmptyTitle: true, trackers: writeTemplateMeta(undefined, { targetType }),
    }).id, opts);
  }

  function handleAddStarter(starter: StarterTemplateDef, opts?: OpenOptions) {
    if (!canWrite()) return;
    const { nameKey, body, tags, targetType, defaultTitle } = starter;
    edit(createSharedItem(doc, {
      kind: 'template', title: t(nameKey), body, tags: [...tags], trackers: writeTemplateMeta(undefined, { targetType, defaultTitle }),
    }).id, opts);
  }

  async function handleImportTemplates(files: File[], opts?: OpenOptions) {
    if (!canWrite() || !files.length) return;
    const parsed: ImportedNote[] = [];
    try {
      const { parseMarkdownFile, readImportText } = await import('../import/markdownFile');
      for (const file of files) parsed.push(parseMarkdownFile(file.name, await readImportText(file)));
    } catch {
      flashToast(t('shell:markdown.openFailed'), 'danger');
      return;
    }
    if (!canWrite()) return;
    const items = doc.transact(() => parsed.map(({ title, body, tags, trackers }) => createSharedItem(doc, {
      kind: 'template', title, body, tags, trackers: writeTemplateMeta(presentation(trackers), readTemplateMeta(trackers)),
    })));
    edit(items[0]!.id, opts);
  }

  function handleSaveAsTemplate(source: LocalNote) {
    if (!canWrite()) return;
    editorRef.current?.flushPendingSave();
    const item = live(source.id);
    if (!item || item.locked || !isTemplateTargetType(item.kind)) return;
    const trackers = writeTemplateMeta(presentation(item.trackers), { targetType: item.kind });
    const id = doc.transact(() => {
      const copy = createSharedItem(doc, {
        kind: 'template', title: item.title, tags: [...item.tags], folderId: item.folderId,
        body: readSharedBody(doc, item.id), trackers,
      });
      cloneXmlFragmentNodes(doc.getXmlFragment(bodyFragmentName(item.id)), doc.getXmlFragment(bodyFragmentName(copy.id)));
      return copy.id;
    });
    edit(id);
  }

  function handleDuplicateTemplate(template: LocalNote, opts?: OpenOptions) {
    if (!canWrite() || live(template.id)?.kind !== 'template') return;
    editorRef.current?.flushPendingSave();
    const copy = duplicateSharedItem(doc, template.id);
    if (copy) edit(copy.id, opts);
  }

  function handleToggleDefault(template: LocalNote, on: boolean) {
    const item = live(template.id);
    if (!canWrite() || item?.kind !== 'template') return;
    const type = readTemplateMeta(item.trackers).targetType;
    const current = readSharedDefaultTemplates(doc);
    if (!on && readDefaultTemplateId(current, type) !== item.id) return;
    writeSharedDefaultTemplates(doc, writeDefaultTemplateId(current, type, on ? item.id : null));
  }

  function handleChangeTemplateMeta(id: string, next: TemplateMeta) {
    const template = templateById(id);
    if (!canWrite() || !template || template.locked) return;
    doc.transact(() => {
      if (readTemplateMeta(template.trackers).targetType !== next.targetType) handleToggleDefault(template, false);
      updateSharedItemMeta(doc, id, { trackers: writeTemplateMeta(template.trackers, next) });
    });
  }

  function handleDeleteTemplate(template: LocalNote) {
    if (!canWrite() || live(template.id)?.kind !== 'template') return;
    pendingInitRef.current.delete(template.id);
    trashSharedItem(doc, template.id);
  }

  function findDefaultTemplate(type: TemplateTargetType) {
    const id = readDefaultTemplateId(readSharedDefaultTemplates(doc), type);
    const template = id && templateById(id);
    return template && readTemplateMeta(template.trackers).targetType === type ? template : undefined;
  }

  async function apply(use: Use | Fill, id: string, opts?: OpenOptions, answers?: Record<string, string>) {
    if (!canWrite()) return;
    if (use.mode === 'create' && !answers) editorRef.current?.flushPendingSave();
    const template = 'template' in use ? use.template : templateById(id);
    if (!template) return;
    const { targetType, defaultTitle } = readTemplateMeta(template.trackers);
    const referenceDate = 'referenceDate' in use ? use.referenceDate
      : (use.mode === 'create' ? use.overrides?.referenceDate : undefined) ?? new Date();
    const { extractTemplatePrompts, resolveTemplate, TEMPLATE_CURSOR_SENTINEL } = await import('../templates/templateEngine');
    if (!canWrite() || live(id)?.kind !== 'template') return;
    const target = use.mode === 'insert' ? live(use.noteId) : undefined;
    if (use.mode === 'insert' && (!use.ownsEditor() || !target || target.locked || !isTemplateTargetType(target.kind))) return;
    const pattern = target?.title.trim() ? undefined
      : defaultTitle?.trim() || (target || targetType !== 'journal' ? template.title : undefined);
    if (!answers) {
      if (!opts?.keepOpen) setTemplatesModal(null);
      const prompts = extractTemplatePrompts(pattern, template.body, referenceDate);
      if (prompts.length) {
        setFillModal({ ...use, template, prompts, referenceDate });
        return;
      }
    }

    const settings = loadLocalSettings();
    const noteId = target?.id ?? crypto.randomUUID();
    const createdAt = target?.createdAt ?? Date.now();
    const folderId = target ? target.folderId : folderFilter ?? template.folderId;
    const tags = target?.tags ?? newItemTags(template.tags, tagFilter && tagFilter !== '__untagged__' ? [tagFilter] : []);
    const title = target?.title ?? (targetType === 'journal' ? newJournalTitle(referenceDate, settings) : template.title);
    // A peer can change the template. Never expand this device's clipboard into a room.
    const resolved = resolveTemplate(pattern, template.body, {
      referenceDate, weekStart: settings.weekStart, title, tags, noteId, createdAt: new Date(createdAt),
      folder: folderId ? doc.getMap<{ name: string }>('folders').get(folderId)?.name : undefined,
      answers,
    }, { emitCursorSentinel: true });
    const markdown = sanitizeSharedBody(doc, 'template', resolved.body).body;
    if (use.mode === 'insert') {
      const { insertTemplateMarkdownInEditor } = await import('../templates/editorTemplateInsert');
      if (!canWrite() || !use.ownsEditor()) return;
      if (!insertTemplateMarkdownInEditor(editorRef.current?.getEditor(), markdown, use.range)) return;
      if (pattern && !live(noteId)?.title.trim()) updateSharedItemMeta(doc, noteId, { title: resolved.title });
      if (use.range) {
        const next = captureInsert(noteId, null);
        setTemplatesModal(cur => cur?.mode === 'insert' && cur.range === use.range ? next : cur);
      }
      return;
    }

    runAfterDraftLeave(() => {
      if (!canWrite() || use.overrides?.openExisting?.()) return;
      if (readSharedHiddenSections(doc).some(section => section === viewForSharedNoteType(targetType))) return;
      const dated = targetType === 'journal' || targetType === 'event';
      if (markdown) pendingInitRef.current.set(noteId, { markdown });
      createSharedItem(doc, {
        kind: targetType, id: noteId, createdAt, title: resolved.title || title, allowEmptyTitle: true,
        folderId, tags, body: markdown.replace(TEMPLATE_CURSOR_SENTINEL, ''),
        trackers: { ...presentation(template.trackers), ...(dated && { journalDate: toLocalIso(referenceDate) }) },
      });
      openItem(noteId, targetType);
    });
  }

  function handleUseTemplate(template: LocalNote, opts?: OpenOptions & { overrides?: Overrides }) {
    return apply({ mode: 'create', overrides: opts?.overrides }, template.id, opts);
  }

  function applyDefaultTemplateFor(type: TemplateTargetType, overrides: Overrides) {
    const template = findDefaultTemplate(type);
    if (!template) return { handled: false };
    void handleUseTemplate(template, { overrides });
    return { handled: true };
  }

  function captureInsert(noteId: string, range: SlashRange | null): Insert {
    const editor = editorRef.current?.getEditor();
    const state = editor?.state;
    const ownsEditor = () => {
      const item = live(noteId);
      return !!editor && !!state && !editor.isDestroyed && editor.isEditable && editorRef.current?.getEditor() === editor
        && !!item && !item.locked && isTemplateTargetType(item.kind)
        && (!range || (editor.state.doc === state.doc && range.from >= 0 && range.to <= state.doc.content.size
          && range.to > range.from && state.doc.textBetween(range.from, range.to).startsWith('/')));
    };
    return { mode: 'insert', noteId, range, ownsEditor };
  }

  function handleInsertTemplate(template: LocalNote, insert: Insert, opts?: OpenOptions) {
    const state = editorRef.current?.getEditor()?.state;
    const ownsEditor = () => {
      const current = editorRef.current?.getEditor()?.state;
      return insert.ownsEditor() && !!current && current.doc === state?.doc && (!!insert.range || current.selection.eq(state.selection));
    };
    return apply({ ...insert, ownsEditor }, template.id, opts);
  }

  const slashCandidates: SlashTemplateCandidate[] = templates.map(template => ({
    id: template.id, title: template.title || t('templates.untitled'), targetType: readTemplateMeta(template.trackers).targetType,
  }));
  function buildPillarTemplateOptions(type: TemplateTargetType, referenceDay?: string): NewMenuOption[] {
    const defaultId = readDefaultTemplateId(defaultTemplates, type);
    const matching = templates.filter(template => readTemplateMeta(template.trackers).targetType === type)
      .sort((a, b) => Number(b.id === defaultId) - Number(a.id === defaultId) || a.title.localeCompare(b.title));
    const icon = createElement(ClipboardText);
    const rows: NewMenuOption[] = matching.slice(0, 5).map(template => ({
      key: 'template:' + template.id, label: template.title.trim() || t('templates.untitled'), icon,
      onSelect: () => void handleUseTemplate(template, { overrides: referenceDay ? { referenceDate: dayAtNoon(referenceDay) } : undefined }),
    }));
    rows.push({
      key: 'template:browse:' + type, label: t(matching.length ? 'templates.browseAll' : 'templates.title'), icon,
      onSelect: () => setTemplatesModal({ mode: 'create', initialFilter: type, referenceDay }),
    });
    if (!matching.length) rows.push({
      key: 'template:new:' + type, label: t('templates.newTemplate'), icon: createElement(Plus),
      onSelect: () => handleNewTemplate(type),
    });
    return rows;
  }

  const onOpenTemplates = () => setTemplatesModal({ mode: 'create' });
  return {
    templates, defaultTemplates, templatesModal, fillModal, onOpenTemplates, applyDefaultTemplateFor, buildPillarTemplateOptions, queuePendingInit,
    editorProps: (note: LocalNote) => ({
      editorRef, consumePendingInit, candidates: slashCandidates, onOpenTemplates,
      hasPendingInit: pendingInitRef.current.has(note.id),
      isDefaultForType: readDefaultTemplateId(defaultTemplates, readTemplateMeta(note.trackers).targetType) === note.id,
      onChangeMeta: (meta: TemplateMeta) => handleChangeTemplateMeta(note.id, meta),
      onToggleDefault: (on: boolean) => handleToggleDefault(note, on),
      onUseTemplate: () => handleUseTemplate(note),
      onSaveAsTemplate: () => handleSaveAsTemplate(note),
      onOpenInsertPicker: (range?: SlashRange) => setTemplatesModal(captureInsert(note.id, range ?? null)),
      onPickSlashTemplate: (id: string, range: SlashRange) => {
        const template = templateById(id);
        if (template) return handleInsertTemplate(template, captureInsert(note.id, range));
      },
    }),
    pickerProps: {
      templates, defaultTemplates, isPro: true,
      onSelectTemplate: (template: LocalNote, opts?: OpenOptions) => {
        if (templatesModal?.mode === 'insert') return handleInsertTemplate(template, templatesModal, opts);
        const day = templatesModal?.referenceDay;
        return handleUseTemplate(template, { ...opts, overrides: day && readTemplateMeta(template.trackers).targetType === 'event'
          ? { referenceDate: dayAtNoon(day) } : undefined });
      },
      onNewTemplate: handleNewTemplate, onAddStarter: handleAddStarter, onImportTemplates: handleImportTemplates,
      onEditTemplate: (template: LocalNote, opts?: OpenOptions) => edit(template.id, opts),
      onDuplicateTemplate: handleDuplicateTemplate, onToggleDefault: handleToggleDefault,
      onDeleteTemplate: handleDeleteTemplate, onClose: () => setTemplatesModal(null),
    },
    onSubmit: (answers: Record<string, string>) => {
      if (!fillModal) return;
      setFillModal(null);
      return apply(fillModal, fillModal.template.id, undefined, answers);
    },
    onCancel: () => {
      setFillModal(null);
      if (canWrite() && fillModal?.mode === 'create') fillModal.overrides?.onBlankFallback?.();
    },
  };
}
