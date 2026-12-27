import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Node } from '@tiptap/core';
import Text from '@tiptap/extension-text';
import { useEditor, EditorContent, type JSONContent } from '@tiptap/react';
import type { EditorView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EncryptedAttachment, triggerAttachmentUpload } from './EncryptedAttachment';
import { DetailGroup } from './detailPane';
import { FieldLabel } from './formFields';
import { FileArrowUp, Paperclip } from './icons';
import { ProMark, useProGate } from './ui';
import { proUnlocked } from './demo';
import { isTouchOnly } from './touchOnly';
import type { UpgradeTrigger } from './UpgradeModal';
import { vaultFiles, withVaultFiles, type VaultFile } from './vaultBody';
import { setEditorNote } from './plugins/pluginDoors';
import type { LocalNote } from './db';

/** A document that holds file chips and nothing else. */
const FilesDoc = Node.create({ name: 'doc', topNode: true, content: 'attachment*' });

const FILE_PREFIX = 'pn:file/';

function toDoc(files: VaultFile[]): JSONContent {
  return {
    type: 'doc',
    content: files.map((f) => ({
      type: 'attachment',
      attrs: { src: `${FILE_PREFIX}${f.uuid}`, filename: f.name, filesize: f.size, mimetype: f.mime },
    })),
  };
}

function fromDoc(doc: PMNode): VaultFile[] {
  const files: VaultFile[] = [];
  doc.forEach((node) => {
    const src = String(node.attrs.src ?? '');
    if (node.type.name !== 'attachment' || !src.startsWith(FILE_PREFIX)) return;
    files.push({
      uuid: src.slice(FILE_PREFIX.length),
      name: String(node.attrs.filename ?? ''),
      size: String(node.attrs.filesize ?? ''),
      mime: String(node.attrs.mimetype ?? ''),
    });
  });
  return files;
}

const sameFiles = (a: VaultFile[], b: VaultFile[]) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The Files section of a login, card or SSH key: the note editor's own file
 * chip in an editor holding only chips. The files live in the item's body
 * (`vaultFiles`) and every change saves at once. Attaching is Pro.
 */
export default function VaultFiles({ note, body, variant = 'detail', readOnly, canRename = false, isPro, onOpenUpgrade, onSave }: {
  note: LocalNote;
  /** Override body when hosted inside an edit form's buffered draft; defaults to `note.body`. */
  body?: string;
  /** `'detail'` uses the view pane's DetailGroup heading; `'form'` matches edit-form FieldLabel spacing. */
  variant?: 'detail' | 'form';
  readOnly: boolean;
  /** Allow inline rename of attached chips while readOnly hides attach/delete. */
  canRename?: boolean;
  isPro: boolean | null;
  onOpenUpgrade: (trigger: UpgradeTrigger) => void;
  onSave: (body: string) => Promise<boolean>;
}) {
  const { t } = useTranslation('shell');
  const activeBody = body ?? note.body;
  const files = useMemo(() => vaultFiles(activeBody), [activeBody]);
  const unlocked = proUnlocked(isPro);
  const bodyRef = useRef(activeBody);
  bodyRef.current = activeBody;
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const gate = useProGate(unlocked, () => onOpenUpgrade('vaultFiles'));
  // The editor keeps its first props; a paste reaches the current gate here.
  const attachRef = useRef<(list: File[], view?: EditorView) => void>(() => {});

  const editor = useEditor({
    // Base CSS comes from editor-unlayered.css: one injected copy
    // would bring the whole-note restyle rules back for every editor.
    injectCSS: false,
    extensions: [FilesDoc, Text, EncryptedAttachment.configure({ allowRename: canRename })],
    content: toDoc(files),
    editable: !readOnly,
    editorProps: {
      // Drops are taken by the section around the chips, which checks Pro
      // first; the chip extension's own drop handler would not.
      handleDrop: () => true,
      handlePaste: (view, event) => {
        const pasted = Array.from(event.clipboardData?.files ?? []);
        if (pasted.length > 0) attachRef.current(pasted, view);
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => {
      const next = fromDoc(ed.state.doc);
      if (!sameFiles(next, vaultFiles(bodyRef.current))) void saveRef.current(withVaultFiles(bodyRef.current, next));
    },
  }, [note.id]);

  useLayoutEffect(() => {
    if (!editor) return;
    setEditorNote(editor, note.id);
    if (!editor.isDestroyed) setEditorNote(editor.view, note.id);
  }, [editor, note.id]);

  // Another device's change, or a restore from history, arrives as a new body.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (!sameFiles(fromDoc(editor.state.doc), files)) editor.commands.setContent(toDoc(files), { emitUpdate: false });
  }, [editor, files]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const ext = editor.extensionManager.extensions.find((e) => e.name === 'attachment');
    if (ext) ext.options.allowRename = canRename;
    editor.setEditable(!readOnly);
  }, [editor, readOnly, canRename]);

  const attach = gate((list: File[], view: EditorView | undefined = editor?.view) => {
    if (!view || readOnly) return;
    // A vault file keeps its bytes and name, whatever the image switches say.
    for (const file of list) void triggerAttachmentUpload(file, view, { keepOriginal: true });
  });
  attachRef.current = attach;

  function onDragOver(event: DragEvent) {
    if (readOnly) return;
    event.preventDefault();
    if (!dragOver) setDragOver(true);
  }

  function onDragLeave(event: DragEvent) {
    if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node | null)) {
      setDragOver(false);
    }
  }

  function onDrop(event: DragEvent) {
    setDragOver(false);
    if (readOnly || !event.dataTransfer.files.length) return;
    event.preventDefault();
    attach(Array.from(event.dataTransfer.files));
  }

  if (readOnly && files.length === 0) return null;

  const content = (
    <>
      {/* Chips sit closer than in a note; index.css drops the editor root's
          page minimum, outline float reserve, and empty-state height under pn-vault-files. */}
      <EditorContent editor={editor} className="pn-vault-files [&_.encrypted-attachment-wrapper]:my-2" />
      {!readOnly && (
        <label
          className={`relative ${files.length > 0 ? 'mt-2' : variant === 'detail' ? 'mt-1.5' : ''} flex items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 transition cursor-pointer focus-within:ring-2 focus-within:ring-accent/40 ${
            dragOver
              ? 'border-accent bg-accent/10'
              : 'border-divider bg-surface-2/60 hover:border-accent/60 hover:bg-surface-2'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            className="sr-only"
            onClick={(e) => {
              if (!unlocked) {
                e.preventDefault();
                onOpenUpgrade('vaultFiles');
              }
            }}
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = '';
              attach(picked);
            }}
          />
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent" aria-hidden="true">
            <FileArrowUp size={18} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-body font-semibold text-pn">
              <span className="truncate">{t('editor:toolbar.attachFile')}</span>
              {!isPro && <ProMark />}
            </span>
            <span className="block text-meta text-pn-muted">
              {t(isTouchOnly() ? 'vaultItem.tapFilesHint' : 'vaultItem.dropFilesHint')}
            </span>
          </span>
        </label>
      )}
    </>
  );

  return (
    <div onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      {variant === 'form' ? (
        <div>
          <FieldLabel icon={<Paperclip />}>{t('tagsRail.files')}</FieldLabel>
          {content}
        </div>
      ) : (
        <DetailGroup heading={t('tagsRail.files')}>
          {content}
        </DetailGroup>
      )}
    </div>
  );
}
