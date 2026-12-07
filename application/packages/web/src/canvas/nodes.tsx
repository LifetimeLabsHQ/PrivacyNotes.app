/**
 * Custom React Flow node components for PrivacyNotes Canvas:
 * - `mind`: Mind map root and branch nodes with inline editing, `+` child add, collapse `+N`, link pill, and drag-reparent target ring.
 * - 10 spatial/diagram node types: `richNote`, `sticky`, `checklist`, `embed`, `bookmark`, `media`, `swatch`, `pill`, `decision`, `groupBox`.
 *
 * Imports ONLY types from `@xyflow/react`; runtime primitives are supplied by
 * `CanvasCallbacksContext` so `CanvasFlow.tsx` remains the sole runtime importer.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { Node, NodeProps } from '@xyflow/react';
import { useTranslation } from 'react-i18next';
import { IconButton, Popover, TaskCheckbox } from '../ui';
import { COLOR_MENU_WIDTH, ColorSwatchRow } from '../ColorSwatch';
import type { LookColor } from '../itemStyles';
import { noteLinkDisplayText, splitNoteLinkSegments } from '../noteLinks';
import {
  ArrowSquareOut, BookmarkSimple, Check, Copy, Image as ImageIcon, LinkSimple, Lock, LockOpen, NotePencil, Palette, PencilSimple, PlusSquare, Trash, Upload,
} from '../icons';
import {
  DEFAULT_SWATCH_HEX,
  MAX_CANVAS_TEXT_LEN,
  MAX_CHECKLIST_ITEMS,
  normalizeCanvasColor,
  normalizeUserCanvasLink,
  sanitizeCanvasAccent,
  sanitizeCanvasHex,
  sanitizeCanvasLink,
  sanitizeStickyTone,
  type CanvasChecklistItem,
  type CanvasStoredNodeData,
} from './doc';
import { useCanvasCallbacks, useRegisterActiveCommit } from './nodeContext';

interface MindNodeViewData extends Record<string, unknown> {
  label?: string;
  depth?: number;
  side?: 'root' | 'left' | 'right';
  accent?: string;
  link?: string;
  collapsed?: boolean;
  hiddenDescendantCount?: number;
  hasChildren?: boolean;
}

type SpatialNodeViewData = CanvasStoredNodeData & Record<string, unknown>;
type CanvasFlowNodeData = SpatialNodeViewData & MindNodeViewData;
export type CanvasFlowNode = Node<CanvasFlowNodeData>;

/** Resolve a canvas accent token (canonical `LookColor` or legacy alias) to its global `--pn-label-*-ink` CSS token. */
export function accentVar(accent: string | undefined): string | undefined {
  const palette = normalizeCanvasColor(accent);
  if (palette) return `var(--pn-label-${palette}-ink)`;
  const safe = sanitizeCanvasAccent(accent);
  return safe;
}

/** Render plain canvas text with clickable inline `[[note-link]]` chips. */
function CanvasNoteText({
  text,
  inverted = false,
}: {
  text: string;
  /** True on white-on-accent surfaces (mind map root) where `text-accent` would blend in. */
  inverted?: boolean;
}) {
  const { onOpenLink } = useCanvasCallbacks();
  if (!text.includes('[[')) return <>{text}</>;
  const segments = splitNoteLinkSegments(text);
  // True inline `<span>` (not `<button>`, which browsers lay out as atomic
  // inline-block and drop entirely behind `text-overflow: ellipsis`).
  const linkClass = inverted
    ? 'nodrag nopan inline rounded-sm px-0.5 text-white underline decoration-white/70 hover:decoration-white hover:bg-white/15 underline-offset-2 cursor-pointer'
    : 'nodrag nopan inline rounded-sm px-0.5 text-accent hover:text-accent-hover underline underline-offset-2 hover:bg-accent/10 cursor-pointer';
  return (
    <>
      {segments.map((seg, i) =>
        seg.kind === 'text' ? (
          <Fragment key={i}>{seg.text}</Fragment>
        ) : (
          <span
            key={i}
            role="link"
            tabIndex={0}
            className={linkClass}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onOpenLink(`[[${seg.target}]]`);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onOpenLink(`[[${seg.target}]]`);
              }
            }}
          >
            {seg.label ?? noteLinkDisplayText(seg.target)}
          </span>
        ),
      )}
    </>
  );
}

/** Commit edit-mode state synchronously so `.focus()` executes inside the iOS user gesture tick. */
function focusSync(startFn: () => void, ref: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>): void {
  flushSync(startFn);
  ref.current?.focus();
}

function useFocusOnEdit(
  active: boolean,
  ref: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>,
): void {
  useEffect(() => {
    if (active) ref.current?.focus();
  }, [active, ref]);
}

function SpatialNodeShell({
  id,
  data,
  selected,
  minWidth = 140,
  minHeight = 64,
  resizable = true,
  colorMode = 'accent',
  onEditClick,
  children,
}: {
  id: string;
  data: SpatialNodeViewData;
  selected?: boolean;
  minWidth?: number;
  minHeight?: number;
  resizable?: boolean;
  colorMode?: 'accent' | 'sticky' | 'none';
  onEditClick?: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation('notes');
  const { xy, readOnly, multiSelectCount, ctxMenuOpen, patchNodeData, duplicateNode, deleteNode, toggleNodeLock } = useCanvasCallbacks();
  const [colorOpen, setColorOpen] = useState(false);
  const colorBtnRef = useRef<HTMLSpanElement>(null);

  const toolbarVisible = !readOnly && !!selected && multiSelectCount <= 1 && !ctxMenuOpen;
  useEffect(() => {
    if (!toolbarVisible) setColorOpen(false);
  }, [toolbarVisible]);

  if (!xy) return <div className="h-full w-full">{children}</div>;

  const { Handle, NodeResizer, NodeToolbar, Position } = xy;

  const activeColor: LookColor | 'none' =
    colorMode === 'sticky'
      ? (sanitizeStickyTone(data.tone) ?? 'yellow')
      : (normalizeCanvasColor(data.accent) ?? 'none');

  const pickColor = (color: LookColor | null) => {
    if (colorMode === 'sticky') {
      patchNodeData(id, { tone: color ?? 'none' });
    } else {
      patchNodeData(id, { accent: color ?? undefined });
    }
    setColorOpen(false);
  };

  return (
    <>
      <NodeResizer
        isVisible={!readOnly && !!selected && resizable && !data.locked}
        minWidth={minWidth}
        minHeight={minHeight}
      />
      <NodeToolbar
        isVisible={toolbarVisible}
        position={Position.Top}
        className="pn-canvas-mini-bar nodrag nopan"
      >
        {colorMode !== 'none' && (
          <span ref={colorBtnRef} className="inline-flex">
            <IconButton
              label={t('shell:noteOptionsMenu.color')}
              active={colorOpen}
              onClick={() => setColorOpen((o) => !o)}
            >
              {activeColor !== 'none' ? (
                <span
                  aria-hidden="true"
                  className="block h-3.5 w-3.5 rounded-full border border-divider"
                  style={{ background: `var(--pn-label-${activeColor}-ink)` }}
                />
              ) : (
                <Palette size={14} />
              )}
            </IconButton>
          </span>
        )}
        {onEditClick && (
          <IconButton label={t('common:actions.edit')} onClick={onEditClick}>
            <PencilSimple size={14} />
          </IconButton>
        )}
        <IconButton
          label={data.locked ? t('canvas.tools.unlockDrag') : t('canvas.tools.lockDrag')}
          active={!!data.locked}
          onClick={() => toggleNodeLock(id)}
        >
          {data.locked ? <Lock size={14} /> : <LockOpen size={14} />}
        </IconButton>
        <IconButton label={t('shell:contextMenu.duplicate')} onClick={() => duplicateNode(id)}>
          <Copy size={14} />
        </IconButton>
        <IconButton label={t('common:actions.delete')} tone="danger" onClick={() => deleteNode(id)}>
          <Trash size={14} />
        </IconButton>
      </NodeToolbar>
      {colorMode !== 'none' && (
        <Popover
          open={colorOpen}
          anchorRef={colorBtnRef}
          onClose={() => setColorOpen(false)}
          title={t('shell:noteOptionsMenu.color')}
          className={`${COLOR_MENU_WIDTH} z-[60] !overflow-visible`}
        >
          <div className="px-2 pb-1.5 pt-1">
            <ColorSwatchRow
              selected={activeColor}
              noneLabel={t('shell:noteOptionsMenu.colorNone')}
              colorLabel={(c) => t(`editor:color.names.${c}`)}
              labelSide="below"
              onPick={pickColor}
            />
          </div>
        </Popover>
      )}
      <Handle id="top" type="source" position={Position.Top} isConnectable={!readOnly} className="pn-canvas-handle" />
      <Handle id="right" type="source" position={Position.Right} isConnectable={!readOnly} className="pn-canvas-handle" />
      <Handle id="bottom" type="source" position={Position.Bottom} isConnectable={!readOnly} className="pn-canvas-handle" />
      <Handle id="left" type="source" position={Position.Left} isConnectable={!readOnly} className="pn-canvas-handle" />
      {children}
    </>
  );
}

/** Mind map root & branch node. */
function MindNode({ id, data, selected }: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation('notes');
  const {
    xy, readOnly, editingId, dropTargetId, startEdit, stopEdit,
    updateMindLabel, addMindChild, toggleMindCollapse, onOpenLink,
  } = useCanvasCallbacks();
  const isEditing = editingId === `node:${id}` && !readOnly;
  const [draft, setDraft] = useState(String(data.label ?? ''));
  const inputRef = useRef<HTMLInputElement>(null);
  const depth = data.depth ?? 1;
  const isRoot = depth === 0;
  const side = data.side ?? 'right';
  const branchColor = accentVar(data.accent);
  const hiddenCount = data.hiddenDescendantCount ?? 0;

  useEffect(() => {
    setDraft(String(data.label ?? ''));
  }, [data.label, isEditing]);

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isEditing]);

  const commit = () => {
    if (!isEditing) return;
    updateMindLabel(id, draft);
    stopEdit();
  };

  useRegisterActiveCommit(isEditing, `node:${id}`, commit);

  return (
    <div
      className={`pn-canvas-mind-node ${isRoot ? 'is-root' : ''}`}
      data-selected={selected ? 'true' : undefined}
      data-drop-target={dropTargetId === id ? 'true' : undefined}
      style={branchColor && !isRoot ? ({ '--pn-branch-color': branchColor } as CSSProperties) : undefined}
      onDoubleClick={(e) => {
        if (readOnly) return;
        e.stopPropagation();
        focusSync(() => startEdit(`node:${id}`), inputRef);
      }}
    >
      {xy && (
        <>
          <xy.Handle id="left" type="target" position={xy.Position.Left} className="pn-canvas-handle-mind" isConnectable={false} />
          <xy.Handle id="left" type="source" position={xy.Position.Left} className="pn-canvas-handle-mind" isConnectable={false} />
          <xy.Handle id="right" type="target" position={xy.Position.Right} className="pn-canvas-handle-mind" isConnectable={false} />
          <xy.Handle id="right" type="source" position={xy.Position.Right} className="pn-canvas-handle-mind" isConnectable={false} />
        </>
      )}

      <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5">
        {isEditing ? (
          <input
            ref={inputRef}
            data-canvas-edit-input={id}
            dir="auto"
            className="pn-canvas-input nodrag nopan nowheel min-w-[10rem] text-center"
            value={draft}
            maxLength={MAX_CANVAS_TEXT_LEN}
            placeholder={t('canvas.node.mindPlaceholder')}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault();
                commit();
              } else if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
                e.preventDefault();
                updateMindLabel(id, draft);
                stopEdit();
                addMindChild(id);
              }
            }}
          />
        ) : (
          <span dir="auto" className="truncate text-body">
            {data.label ? <CanvasNoteText text={String(data.label)} inverted={isRoot} /> : t('canvas.node.mindPlaceholder')}
          </span>
        )}

        {data.link && !isEditing && (
          <span className="nodrag nopan">
            <IconButton
              label={t('editor:link.menuOpen')}
              onClick={(e) => {
                e.stopPropagation();
                onOpenLink(String(data.link));
              }}
            >
              <LinkSimple size={13} />
            </IconButton>
          </span>
        )}

        {!isEditing && (data.hasChildren || hiddenCount > 0) && !isRoot && (
          <button
            type="button"
            className="pn-canvas-collapse-pill nodrag nopan"
            aria-label={data.collapsed ? t('canvas.node.expandBranch', { count: hiddenCount }) : t('canvas.tools.collapse')}
            onClick={(e) => {
              e.stopPropagation();
              toggleMindCollapse(id);
            }}
          >
            {data.collapsed ? `+${hiddenCount}` : '-'}
          </button>
        )}
      </div>

      {!readOnly && !isEditing && (
        <>
          {(isRoot || side === 'right') && (
            <button
              type="button"
              aria-label={t('canvas.tools.addChild')}
              className="pn-canvas-add-pill pn-canvas-add-pill-right nodrag nopan"
              onClick={(e) => {
                e.stopPropagation();
                addMindChild(id, 'right');
              }}
            >
              +
            </button>
          )}
          {(isRoot || side === 'left') && (
            <button
              type="button"
              aria-label={t('canvas.tools.addChild')}
              className="pn-canvas-add-pill pn-canvas-add-pill-left nodrag nopan"
              onClick={(e) => {
                e.stopPropagation();
                addMindChild(id, 'left');
              }}
            >
              +
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** Rich Note card with editable title + body. */
function RichNoteNode({ id, data, selected }: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation('notes');
  const { readOnly, editingId, startEdit, stopEdit, patchNodeData } = useCanvasCallbacks();
  const editingTitle = editingId === `node:${id}:title` && !readOnly;
  const editingBody = editingId === `node:${id}` && !readOnly;
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [titleDraft, setTitleDraft] = useState(data.title ?? '');
  const [bodyDraft, setBodyDraft] = useState(data.body ?? '');

  useEffect(() => {
    setTitleDraft(data.title ?? '');
    setBodyDraft(data.body ?? '');
  }, [data.title, data.body]);

  useFocusOnEdit(editingTitle, titleRef);
  useFocusOnEdit(editingBody, bodyRef);

  const commitTitle = () => {
    patchNodeData(id, { title: titleDraft });
    stopEdit();
  };
  const commitBody = () => {
    patchNodeData(id, { body: bodyDraft });
    stopEdit();
  };
  useRegisterActiveCommit(editingTitle, `node:${id}:title`, commitTitle);
  useRegisterActiveCommit(editingBody, `node:${id}`, commitBody);

  const accent = accentVar(data.accent);
  const startTitle = () => focusSync(() => startEdit(`node:${id}:title`), titleRef);
  const startBody = () => focusSync(() => startEdit(`node:${id}`), bodyRef);

  return (
    <SpatialNodeShell id={id} data={data} selected={selected} onEditClick={startTitle}>
      <div
        className={`pn-canvas-card ${accent ? 'pn-canvas-card-accent' : ''}`}
        data-selected={selected ? 'true' : undefined}
        style={accent ? { borderTopColor: accent } : undefined}
        onDoubleClick={(e) => {
          if (readOnly) return;
          e.stopPropagation();
          startTitle();
        }}
      >
        {editingTitle ? (
          <input
            ref={titleRef}
            data-canvas-edit-input={id}
            dir="auto"
            className="pn-canvas-input nodrag nopan nowheel font-semibold"
            value={titleDraft}
            maxLength={MAX_CANVAS_TEXT_LEN}
            placeholder={t('canvas.node.titlePlaceholder')}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                patchNodeData(id, { title: titleDraft });
                startBody();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                commitTitle();
              }
            }}
          />
        ) : (
          <div
            dir="auto"
            className="truncate text-body font-semibold text-pn cursor-text"
            onClick={(e) => {
              if (readOnly || !selected) return;
              e.stopPropagation();
              startTitle();
            }}
          >
            {data.title ? <CanvasNoteText text={data.title} /> : t('canvas.node.titlePlaceholder')}
          </div>
        )}

        <div className="mt-1 flex min-h-0 flex-1 flex-col">
          {editingBody ? (
            <textarea
              ref={bodyRef}
              data-canvas-edit-input={id}
              dir="auto"
              className="pn-canvas-textarea nodrag nopan nowheel text-pn-soft"
              value={bodyDraft}
              maxLength={MAX_CANVAS_TEXT_LEN}
              placeholder={t('canvas.node.bodyPlaceholder')}
              onChange={(e) => setBodyDraft(e.target.value)}
              onBlur={commitBody}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape') {
                  e.preventDefault();
                  commitBody();
                }
              }}
            />
          ) : (
            <div
              dir="auto"
              className="min-h-0 flex-1 overflow-hidden whitespace-pre-wrap break-words text-small text-pn-muted cursor-text"
              onClick={(e) => {
                if (readOnly || !selected) return;
                e.stopPropagation();
                startBody();
              }}
            >
              {data.body ? <CanvasNoteText text={data.body} /> : t('canvas.node.bodyPlaceholder')}
            </div>
          )}
        </div>
      </div>
    </SpatialNodeShell>
  );
}

/** Tinted sticky note card backed by the canonical 12-color label palette. */
function StickyNode({ id, data, selected }: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation('notes');
  const { readOnly, editingId, startEdit, stopEdit, patchNodeData } = useCanvasCallbacks();
  const isEditing = editingId === `node:${id}` && !readOnly;
  const tone = sanitizeStickyTone(data.tone) ?? 'yellow';
  const stickyStyle: CSSProperties | undefined =
    tone === 'none'
      ? undefined
      : ({
          '--pn-sticky-tint': `var(--pn-label-${tone}-tint)`,
          '--pn-sticky-border': `var(--pn-label-${tone}-ink)`,
        } as CSSProperties);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(data.text ?? '');

  useEffect(() => {
    setDraft(data.text ?? '');
  }, [data.text]);

  useFocusOnEdit(isEditing, areaRef);

  const commit = () => {
    patchNodeData(id, { text: draft });
    stopEdit();
  };
  useRegisterActiveCommit(isEditing, `node:${id}`, commit);

  const begin = () => focusSync(() => startEdit(`node:${id}`), areaRef);

  return (
    <SpatialNodeShell id={id} data={data} selected={selected} colorMode="sticky" minWidth={140} minHeight={100} onEditClick={begin}>
      <div
        className="pn-canvas-sticky"
        style={stickyStyle}
        data-selected={selected ? 'true' : undefined}
        onDoubleClick={(e) => {
          if (readOnly) return;
          e.stopPropagation();
          begin();
        }}
      >
        {isEditing ? (
          <textarea
            ref={areaRef}
            data-canvas-edit-input={id}
            dir="auto"
            className="pn-canvas-textarea nodrag nopan nowheel text-body"
            value={draft}
            maxLength={MAX_CANVAS_TEXT_LEN}
            placeholder={t('canvas.node.stickyPlaceholder')}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') {
                e.preventDefault();
                commit();
              }
            }}
          />
        ) : (
          <div
            dir="auto"
            className="min-h-0 flex-1 overflow-hidden whitespace-pre-wrap break-words text-body cursor-text"
            onClick={(e) => {
              if (readOnly || !selected) return;
              e.stopPropagation();
              begin();
            }}
          >
            {data.text ? <CanvasNoteText text={data.text} /> : t('canvas.node.stickyPlaceholder')}
          </div>
        )}
      </div>
    </SpatialNodeShell>
  );
}

/** Interactive Checklist card using TaskCheckbox look. */
function ChecklistNode({ id, data, selected }: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation('notes');
  const { readOnly, editingId, startEdit, stopEdit, patchNodeData } = useCanvasCallbacks();
  const items: CanvasChecklistItem[] = Array.isArray(data.items) ? data.items : [];
  const accent = accentVar(data.accent);
  const titleRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const [titleDraft, setTitleDraft] = useState(data.title ?? '');
  const [newText, setNewText] = useState('');

  useEffect(() => {
    setTitleDraft(data.title ?? '');
  }, [data.title]);

  const editingTitle = editingId === `node:${id}:title` && !readOnly;
  useFocusOnEdit(editingTitle, titleRef);
  const commitTitle = () => {
    patchNodeData(id, { title: titleDraft });
    stopEdit();
  };
  useRegisterActiveCommit(editingTitle, `node:${id}:title`, commitTitle);

  const toggleItem = (itemId: string) => {
    if (readOnly) return;
    patchNodeData(id, {
      items: items.map((it) => (it.id === itemId ? { ...it, done: !it.done } : it)),
    });
  };

  const addItem = () => {
    if (readOnly || items.length >= MAX_CHECKLIST_ITEMS) return;
    const text = newText.trim().slice(0, MAX_CANVAS_TEXT_LEN);
    if (!text) return;
    const next: CanvasChecklistItem = {
      id: `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      text,
      done: false,
    };
    patchNodeData(id, { items: [...items, next] });
    setNewText('');
  };

  return (
    <SpatialNodeShell
      id={id}
      data={data}
      selected={selected}
      minWidth={190}
      minHeight={120}
      onEditClick={() => focusSync(() => startEdit(`node:${id}:title`), titleRef)}
    >
      <div
        className={`pn-canvas-card ${accent ? 'pn-canvas-card-accent' : ''}`}
        data-selected={selected ? 'true' : undefined}
        style={accent ? { borderTopColor: accent } : undefined}
      >
        {editingTitle ? (
          <input
            ref={titleRef}
            data-canvas-edit-input={id}
            dir="auto"
            className="pn-canvas-input nodrag nopan nowheel font-semibold"
            value={titleDraft}
            maxLength={MAX_CANVAS_TEXT_LEN}
            placeholder={t('canvas.node.titlePlaceholder')}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault();
                commitTitle();
              }
            }}
          />
        ) : (
          <div
            dir="auto"
            className="truncate text-body font-semibold text-pn"
            onDoubleClick={(e) => {
              if (readOnly) return;
              e.stopPropagation();
              focusSync(() => startEdit(`node:${id}:title`), titleRef);
            }}
          >
            {data.title ? <CanvasNoteText text={data.title} /> : t('canvas.tools.checklist')}
          </div>
        )}

        <div className="nodrag nopan nowheel mt-1.5 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {items.map((item) => (
            <div key={item.id} className="group flex items-start gap-1.5 text-small">
              <span className="mt-0.5 shrink-0">
                <TaskCheckbox
                  checked={item.done}
                  disabled={readOnly}
                  onChange={() => toggleItem(item.id)}
                />
              </span>
              <span dir="auto" className={`min-w-0 flex-1 break-words leading-snug ${item.done ? 'line-through text-pn-muted' : 'text-pn-soft'}`}>
                <CanvasNoteText text={item.text} />
              </span>
              {!readOnly && (
                <IconButton
                  label={t('common:actions.delete')}
                  tone="danger"
                  onClick={() => patchNodeData(id, { items: items.filter((it) => it.id !== item.id) })}
                >
                  <Trash size={12} />
                </IconButton>
              )}
            </div>
          ))}

          {!readOnly && (
            <div className="mt-auto flex items-center gap-1 pt-1">
              <input
                ref={addRef}
                dir="auto"
                className="pn-canvas-input text-small text-pn"
                value={newText}
                maxLength={MAX_CANVAS_TEXT_LEN}
                placeholder={t('canvas.node.checklistPlaceholder')}
                onFocus={() => startEdit(`node:${id}:add`)}
                onBlur={() => stopEdit()}
                onChange={(e) => setNewText(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addItem();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.currentTarget.blur();
                    stopEdit();
                  }
                }}
              />
              <IconButton label={t('canvas.node.checklistAdd')} onClick={addItem}>
                <PlusSquare size={14} />
              </IconButton>
            </div>
          )}
        </div>
      </div>
    </SpatialNodeShell>
  );
}

function stripNoteBrackets(raw: string): string {
  return raw.trim().replace(/^\[\[+/, '').replace(/\]\]+$/, '').trim();
}

/** Live `[[Note]]` embed card that respects PIN lock state. */
function NoteEmbedNode({ id, data, selected }: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation('notes');
  const { readOnly, editingId, startEdit, stopEdit, patchNodeData, lookupNote, onOpenLink } = useCanvasCallbacks();
  const isEditing = editingId === `node:${id}` && !readOnly;
  const titleInputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(data.noteTitle ?? '');

  useEffect(() => {
    setDraft(data.noteTitle ?? '');
  }, [data.noteTitle]);

  useFocusOnEdit(isEditing, titleInputRef);

  const commit = () => {
    const clean = stripNoteBrackets(draft);
    setDraft(clean);
    patchNodeData(id, { noteTitle: clean });
    stopEdit();
  };
  useRegisterActiveCommit(isEditing, `node:${id}`, commit);

  const cleanTitle = data.noteTitle ? stripNoteBrackets(data.noteTitle) : '';
  const info = useMemo(
    () => (cleanTitle && lookupNote ? lookupNote(cleanTitle) : null),
    [cleanTitle, lookupNote],
  );
  const accent = accentVar(data.accent);
  const begin = () => focusSync(() => startEdit(`node:${id}`), titleInputRef);

  return (
    <SpatialNodeShell id={id} data={data} selected={selected} minWidth={190} minHeight={90} onEditClick={begin}>
      <div
        className={`pn-canvas-card ${accent ? 'pn-canvas-card-accent' : ''}`}
        data-selected={selected ? 'true' : undefined}
        style={accent ? { borderTopColor: accent } : undefined}
        onDoubleClick={(e) => {
          if (readOnly) return;
          e.stopPropagation();
          begin();
        }}
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-accent">
            <NotePencil size={15} className="shrink-0" />
            {isEditing ? (
              <input
                ref={titleInputRef}
                data-canvas-edit-input={id}
                dir="auto"
                className="pn-canvas-input nodrag nopan nowheel font-semibold text-pn"
                value={draft}
                maxLength={MAX_CANVAS_TEXT_LEN}
                placeholder={t('canvas.node.embedPlaceholder')}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    e.preventDefault();
                    commit();
                  }
                }}
              />
            ) : (
              <span dir="auto" className="truncate text-body font-semibold text-pn">
                {info?.title || cleanTitle || t('canvas.node.embedPlaceholder')}
              </span>
            )}
          </div>
          {cleanTitle && !isEditing && (
            <span className="nodrag nopan">
              <IconButton
                label={t('editor:link.menuOpen')}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenLink(`[[${cleanTitle}]]`);
                }}
              >
                <ArrowSquareOut size={14} />
              </IconButton>
            </span>
          )}
        </div>
        <div className="mt-1.5 min-h-0 flex-1 overflow-hidden text-small text-pn-muted">
          {!cleanTitle ? (
            <span>{t('canvas.node.embedPlaceholder')}</span>
          ) : !info ? (
            <span>{t('editor:noteLink.notFound')}</span>
          ) : info.locked ? (
            <span className="inline-flex items-center gap-1 text-warning">
              <Lock size={13} />
              {t('canvas.node.embedLocked')}
            </span>
          ) : (
            <p dir="auto" className="line-clamp-3 break-words text-pn-soft">
              {info.excerpt || info.title}
            </p>
          )}
        </div>
      </div>
    </SpatialNodeShell>
  );
}

/** Validated bookmark link card. */
function BookmarkNode({ id, data, selected }: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation('notes');
  const { readOnly, editingId, startEdit, stopEdit, patchNodeData, onOpenLink } = useCanvasCallbacks();
  const isEditing = editingId === `node:${id}` && !readOnly;
  const titleRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const [titleDraft, setTitleDraft] = useState(data.title ?? '');
  const [urlDraft, setUrlDraft] = useState(data.url ?? '');

  useEffect(() => {
    setTitleDraft(data.title ?? '');
    setUrlDraft(data.url ?? '');
  }, [data.title, data.url]);

  useFocusOnEdit(isEditing, urlRef);

  const safeUrl = sanitizeCanvasLink(data.url);
  let domain = '';
  if (safeUrl && !safeUrl.startsWith('[[')) {
    try {
      domain = new URL(safeUrl).hostname.replace(/^www\./, '');
    } catch {
      domain = '';
    }
  }
  const trimmedUrl = urlDraft.trim();
  const parsedUrl = trimmedUrl ? normalizeUserCanvasLink(trimmedUrl) : undefined;
  const urlInvalid = Boolean(trimmedUrl && !parsedUrl);

  const commit = () => {
    const nextUrl = trimmedUrl === '' ? undefined : parsedUrl ?? sanitizeCanvasLink(data.url);
    if (urlInvalid) setUrlDraft(data.url ?? '');
    patchNodeData(id, {
      title: titleDraft.trim() || undefined,
      url: nextUrl,
    });
    stopEdit();
  };
  useRegisterActiveCommit(isEditing, `node:${id}`, commit);
  const accent = accentVar(data.accent);
  const begin = () => focusSync(() => startEdit(`node:${id}`), urlRef);

  return (
    <SpatialNodeShell id={id} data={data} selected={selected} minWidth={180} minHeight={80} onEditClick={begin}>
      <div
        className={`pn-canvas-card ${accent ? 'pn-canvas-card-accent' : ''}`}
        data-selected={selected ? 'true' : undefined}
        style={accent ? { borderTopColor: accent } : undefined}
        onDoubleClick={(e) => {
          if (readOnly) return;
          e.stopPropagation();
          begin();
        }}
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-accent">
            <BookmarkSimple size={15} className="shrink-0" />
            <span dir="auto" className="truncate text-body font-semibold text-pn">
              {data.title || domain || t('canvas.tools.bookmark')}
            </span>
          </div>
          {safeUrl && !isEditing && (
            <span className="nodrag nopan">
              <IconButton
                label={t('editor:link.menuOpen')}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenLink(safeUrl);
                }}
              >
                <ArrowSquareOut size={14} />
              </IconButton>
            </span>
          )}
        </div>
        {isEditing ? (
          <div
            className="nodrag nopan nowheel mt-1.5 flex flex-col gap-1"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) commit();
            }}
          >
            <input
              ref={titleRef}
              dir="auto"
              className="pn-canvas-input text-small text-pn"
              value={titleDraft}
              maxLength={MAX_CANVAS_TEXT_LEN}
              placeholder={t('shell:listPrefs.title')}
              onChange={(e) => setTitleDraft(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' || e.key === 'Escape') {
                  e.preventDefault();
                  commit();
                }
              }}
            />
            <div className="flex items-center gap-1">
              <input
                ref={urlRef}
                data-canvas-edit-input={id}
                dir="ltr"
                aria-invalid={urlInvalid || undefined}
                className="pn-canvas-input text-small text-pn-muted"
                value={urlDraft}
                maxLength={MAX_CANVAS_TEXT_LEN}
                placeholder={t('canvas.node.bookmarkUrlPlaceholder')}
                onChange={(e) => setUrlDraft(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    e.preventDefault();
                    commit();
                  }
                }}
              />
              <IconButton label={t('common:actions.save')} onClick={commit}>
                <Check size={14} />
              </IconButton>
            </div>
          </div>
        ) : (
          <div dir="ltr" className="mt-1 truncate text-small text-pn-muted">
            {safeUrl || t('canvas.node.bookmarkUrlPlaceholder')}
          </div>
        )}
      </div>
    </SpatialNodeShell>
  );
}

/** Encrypted image card backed strictly by `pn:img/<uuid>` references. */
function MediaNode({ id, data, selected }: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation('notes');
  const { readOnly, loadPicture, storePicture, patchNodeData } = useCanvasCallbacks();
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    if (!data.src || !loadPicture) {
      setImgUrl(null);
      return;
    }
    void loadPicture(data.src).then((url) => {
      if (active) setImgUrl(url);
    });
    return () => {
      active = false;
    };
  }, [data.src, loadPicture]);

  const handleFile = async (file: File | undefined) => {
    if (!file || !storePicture || readOnly) return;
    const ref = await storePicture(file);
    if (ref) patchNodeData(id, { src: ref, alt: file.name });
  };

  const acceptImageDrop = (e: React.DragEvent) => {
    if (readOnly || !storePicture) return;
    if (e.dataTransfer?.types.includes('Files')) {
      e.preventDefault();
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    if (readOnly || !storePicture) return;
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type.startsWith('image/')) {
      e.preventDefault();
      e.stopPropagation();
      void handleFile(file);
    }
  };

  return (
    <SpatialNodeShell id={id} data={data} selected={selected} colorMode="none" minWidth={140} minHeight={100}>
      <div
        className="pn-canvas-card overflow-hidden p-1.5"
        data-selected={selected ? 'true' : undefined}
        onDragOver={acceptImageDrop}
        onDrop={handleDrop}
      >
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void handleFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        {imgUrl ? (
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md bg-track/60">
            <img src={imgUrl} alt={data.alt || ''} className="h-full w-full object-contain pointer-events-none" />
            {!readOnly && (
              <span className="nodrag nopan absolute bottom-1.5 end-1.5">
                <IconButton label={t('canvas.node.replaceImage')} onClick={() => fileRef.current?.click()}>
                  <Upload size={14} />
                </IconButton>
              </span>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 rounded-md bg-track/60 p-3 text-center text-small text-pn-muted">
            <ImageIcon size={22} />
            <span className="max-w-full truncate px-2 font-medium text-pn-soft">
              {data.alt || t('canvas.tools.media')}
            </span>
            {!readOnly && (
              <span className="nodrag nopan">
                <IconButton label={t('canvas.node.pickImage')} onClick={() => fileRef.current?.click()}>
                  <Upload size={15} />
                </IconButton>
              </span>
            )}
          </div>
        )}
      </div>
    </SpatialNodeShell>
  );
}

/** Terminal pill node for flowcharts and outcomes. */
function PillNode({ id, data, selected }: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation('notes');
  const { readOnly, editingId, startEdit, stopEdit, patchNodeData } = useCanvasCallbacks();
  const isEditing = editingId === `node:${id}` && !readOnly;
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(data.label ?? '');
  const accent = accentVar(data.accent);

  useEffect(() => {
    setDraft(data.label ?? '');
  }, [data.label]);

  useFocusOnEdit(isEditing, inputRef);

  const commit = () => {
    patchNodeData(id, { label: draft });
    stopEdit();
  };
  useRegisterActiveCommit(isEditing, `node:${id}`, commit);

  const begin = () => focusSync(() => startEdit(`node:${id}`), inputRef);

  return (
    <SpatialNodeShell id={id} data={data} selected={selected} minWidth={110} minHeight={40} onEditClick={begin}>
      <div
        className="pn-canvas-pill"
        data-selected={selected ? 'true' : undefined}
        style={accent ? ({ '--pn-branch-color': accent } as CSSProperties) : undefined}
        onDoubleClick={(e) => {
          if (readOnly) return;
          e.stopPropagation();
          begin();
        }}
      >
        {isEditing ? (
          <input
            ref={inputRef}
            data-canvas-edit-input={id}
            dir="auto"
            className="pn-canvas-input nodrag nopan nowheel text-center font-medium"
            value={draft}
            maxLength={MAX_CANVAS_TEXT_LEN}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault();
                commit();
              }
            }}
          />
        ) : (
          <span dir="auto" className="truncate text-body font-medium text-pn">
            {data.label ? <CanvasNoteText text={data.label} /> : t('canvas.tools.pill')}
          </span>
        )}
      </div>
    </SpatialNodeShell>
  );
}

/** Decision diamond node with centered horizontal label. */
function DecisionNode({ id, data, selected }: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation('notes');
  const { readOnly, editingId, startEdit, stopEdit, patchNodeData } = useCanvasCallbacks();
  const isEditing = editingId === `node:${id}` && !readOnly;
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(data.label ?? '');
  const stroke = accentVar(data.accent) ?? 'var(--pn-label-yellow-ink)';

  useEffect(() => {
    setDraft(data.label ?? '');
  }, [data.label]);

  useFocusOnEdit(isEditing, inputRef);

  const commit = () => {
    patchNodeData(id, { label: draft });
    stopEdit();
  };
  useRegisterActiveCommit(isEditing, `node:${id}`, commit);

  const begin = () => focusSync(() => startEdit(`node:${id}`), inputRef);

  return (
    <SpatialNodeShell id={id} data={data} selected={selected} minWidth={130} minHeight={72} onEditClick={begin}>
      <div
        className="pn-canvas-decision"
        onDoubleClick={(e) => {
          if (readOnly) return;
          e.stopPropagation();
          begin();
        }}
      >
        <svg className="pn-canvas-decision-svg" viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
          <polygon
            points="50,2 98,30 50,58 2,30"
            fill="rgb(var(--pn-surface-2))"
            stroke={selected ? 'rgb(var(--pn-accent))' : stroke}
            strokeWidth={selected ? 2.5 : 2}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="relative z-10 min-w-0 max-w-full text-center">
          {isEditing ? (
            <input
              ref={inputRef}
              data-canvas-edit-input={id}
              dir="auto"
              className="pn-canvas-input nodrag nopan nowheel text-center font-medium"
              value={draft}
              maxLength={MAX_CANVAS_TEXT_LEN}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' || e.key === 'Escape') {
                  e.preventDefault();
                  commit();
                }
              }}
            />
          ) : (
            <span dir="auto" className="block truncate text-body font-medium text-pn">
              {data.label ? <CanvasNoteText text={data.label} /> : t('canvas.tools.decisionNode')}
            </span>
          )}
        </div>
      </div>
    </SpatialNodeShell>
  );
}

/** Nested swimlane group container. */
function GroupNode({ id, data, selected }: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation('notes');
  const { readOnly, editingId, startEdit, stopEdit, patchNodeData } = useCanvasCallbacks();
  const isEditing = editingId === `node:${id}` && !readOnly;
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(data.label ?? '');
  const accent = accentVar(data.accent);

  useEffect(() => {
    setDraft(data.label ?? '');
  }, [data.label]);

  useFocusOnEdit(isEditing, inputRef);

  const commit = () => {
    patchNodeData(id, { label: draft });
    stopEdit();
  };
  useRegisterActiveCommit(isEditing, `node:${id}`, commit);

  const begin = () => focusSync(() => startEdit(`node:${id}`), inputRef);

  return (
    <SpatialNodeShell id={id} data={data} selected={selected} minWidth={180} minHeight={120} onEditClick={begin}>
      <div
        className="pn-canvas-group"
        data-selected={selected ? 'true' : undefined}
        style={accent ? ({ '--pn-branch-color': accent } as CSSProperties) : undefined}
      >
        {isEditing ? (
          <input
            ref={inputRef}
            data-canvas-edit-input={id}
            dir="auto"
            className="pn-canvas-input nodrag nopan nowheel font-semibold"
            value={draft}
            maxLength={MAX_CANVAS_TEXT_LEN}
            placeholder={t('canvas.node.groupLabelPlaceholder')}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault();
                commit();
              }
            }}
          />
        ) : (
          <div
            dir="auto"
            className="inline-block truncate text-small font-semibold text-pn-muted cursor-text"
            onDoubleClick={(e) => {
              if (readOnly) return;
              e.stopPropagation();
              begin();
            }}
          >
            {data.label ? <CanvasNoteText text={data.label} /> : t('canvas.tools.groupBox')}
          </div>
        )}
      </div>
    </SpatialNodeShell>
  );
}

/** Color swatch card: strict #RRGGBB color block + editable hex code + label. */
function SwatchNode({ id, data, selected }: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation('notes');
  const { readOnly, editingId, startEdit, stopEdit, patchNodeData } = useCanvasCallbacks();
  const safeHex = sanitizeCanvasHex(data.hex) ?? DEFAULT_SWATCH_HEX;
  const editingLabel = editingId === `node:${id}` && !readOnly;
  const editingHex = editingId === `node:${id}:hex` && !readOnly;

  const pickerRef = useRef<HTMLInputElement>(null);
  const labelRef = useRef<HTMLInputElement>(null);
  const hexRef = useRef<HTMLInputElement>(null);

  const [labelDraft, setLabelDraft] = useState(data.label ?? '');
  const [hexDraft, setHexDraft] = useState(safeHex);

  useEffect(() => {
    setLabelDraft(data.label ?? '');
    setHexDraft(sanitizeCanvasHex(data.hex) ?? DEFAULT_SWATCH_HEX);
  }, [data.label, data.hex]);

  useFocusOnEdit(editingLabel, labelRef);
  useFocusOnEdit(editingHex, hexRef);

  const beginLabel = () => focusSync(() => startEdit(`node:${id}`), labelRef);
  const beginHex = () => focusSync(() => startEdit(`node:${id}:hex`), hexRef);

  const commitLabel = () => {
    patchNodeData(id, { label: labelDraft });
    stopEdit();
  };

  const commitHex = () => {
    const trimmed = hexDraft.trim();
    const candidate = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
    const valid = sanitizeCanvasHex(candidate);
    if (valid) {
      patchNodeData(id, { hex: valid });
      setHexDraft(valid);
    } else {
      setHexDraft(safeHex);
    }
    stopEdit();
  };

  useRegisterActiveCommit(editingLabel, `node:${id}`, commitLabel);
  useRegisterActiveCommit(editingHex, `node:${id}:hex`, commitHex);

  return (
    <SpatialNodeShell id={id} data={data} selected={selected} colorMode="none" minWidth={112} minHeight={108} onEditClick={beginLabel}>
      <div className="pn-canvas-card p-1.5 gap-1.5" data-selected={selected ? 'true' : undefined}>
        <input
          ref={pickerRef}
          type="color"
          aria-label={t('canvas.tools.swatch')}
          value={safeHex}
          className="sr-only"
          onChange={(e) => {
            const next = sanitizeCanvasHex(e.target.value);
            if (next) patchNodeData(id, { hex: next });
          }}
        />
        <div
          className="relative min-h-[2.75rem] flex-1 rounded-md border border-divider/60"
          style={{ backgroundColor: safeHex }}
          onDoubleClick={(e) => {
            if (readOnly) return;
            e.stopPropagation();
            pickerRef.current?.click();
          }}
        >
          {selected && !readOnly && (
            <span className="nodrag nopan absolute bottom-1 end-1 rounded bg-surface-2/85">
              <IconButton
                label={t('canvas.tools.swatch')}
                onClick={(e) => {
                  e.stopPropagation();
                  pickerRef.current?.click();
                }}
              >
                <PencilSimple size={12} />
              </IconButton>
            </span>
          )}
        </div>
        <div className="px-1 pb-0.5 min-w-0">
          {editingLabel ? (
            <input
              ref={labelRef}
              data-canvas-edit-input={id}
              dir="auto"
              className="pn-canvas-input nodrag nopan nowheel font-semibold"
              value={labelDraft}
              maxLength={MAX_CANVAS_TEXT_LEN}
              placeholder={t('canvas.node.swatchLabelPlaceholder')}
              onChange={(e) => setLabelDraft(e.target.value)}
              onBlur={commitLabel}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' || e.key === 'Escape') {
                  e.preventDefault();
                  commitLabel();
                }
              }}
            />
          ) : (
            <div
              dir="auto"
              className="truncate text-body font-semibold text-pn cursor-text"
              onDoubleClick={(e) => {
                if (readOnly) return;
                e.stopPropagation();
                beginLabel();
              }}
            >
              {data.label ? <CanvasNoteText text={data.label} /> : t('canvas.node.swatchLabelPlaceholder')}
            </div>
          )}
          {editingHex ? (
            <input
              ref={hexRef}
              data-canvas-edit-input={`${id}:hex`}
              dir="ltr"
              className="pn-canvas-input nodrag nopan nowheel font-mono text-small uppercase text-pn-muted"
              value={hexDraft}
              maxLength={7}
              placeholder={t('canvas.node.swatchHexPlaceholder')}
              onChange={(e) => setHexDraft(e.target.value)}
              onBlur={commitHex}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' || e.key === 'Escape') {
                  e.preventDefault();
                  commitHex();
                }
              }}
            />
          ) : (
            <div
              dir="ltr"
              className="truncate font-mono text-small uppercase text-pn-muted cursor-text"
              onDoubleClick={(e) => {
                if (readOnly) return;
                e.stopPropagation();
                beginHex();
              }}
            >
              {safeHex}
            </div>
          )}
        </div>
      </div>
    </SpatialNodeShell>
  );
}

/** Static nodeTypes registry (never recreated during render). */
export const CANVAS_NODE_TYPES = {
  mind: MindNode,
  richNote: RichNoteNode,
  sticky: StickyNode,
  checklist: ChecklistNode,
  embed: NoteEmbedNode,
  bookmark: BookmarkNode,
  media: MediaNode,
  swatch: SwatchNode,
  pill: PillNode,
  decision: DecisionNode,
  groupBox: GroupNode,
};
