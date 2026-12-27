import { Node, type Editor, type Range } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { createContext, lazy, Suspense, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEventHandler } from 'react';
import { proUnlocked } from './demo';
import type { EditorProps } from './editorTypes';
import { ToolbarPanel, toolbarChain, useToolbarPopover } from './editorToolbarParts';
import i18n from './i18n';
import { useTranslation } from 'react-i18next';
import { BADGE_RE, badgeColor, badgeMarkdown, badgeType, readBadge, type Badge } from './badgeSyntax';
import { CALLOUT_BY_TYPE, CALLOUT_PICKER_TYPES } from './calloutTypes';
import { CalloutGrid } from './CalloutGrid';
import { atomDeleteKeys } from './editorAtomKeys';
import { escapeHtml } from './escapeHtml';
import { Shapes } from './icons';
import { isLookColor, setItemLook, type LookColor } from './itemStyles';
import { useLookPaths } from './looks/lookIconsLoader';
import { PathGlyph } from './looks/LookGlyph';
import { Button, SettingsSegmented, TextField, useProGate } from './ui';

export const CustomIconContext = createContext<Pick<EditorProps, 'isPro' | 'onOpenUpgrade'>>({});

export function useCustomIconLock() {
  const { isPro, onOpenUpgrade } = useContext(CustomIconContext);
  return proUnlocked(isPro) ? undefined : () => onOpenUpgrade?.(null);
}

export function CustomIconButton({ icon, onClose, onIcon, onPointerDown }: {
  icon?: string;
  onClose: () => void;
  onIcon: () => void;
  onPointerDown?: PointerEventHandler<HTMLButtonElement>;
}) {
  const { t } = useTranslation('editor');
  const { isPro, onOpenUpgrade } = useContext(CustomIconContext);
  const gate = useProGate(proUnlocked(isPro), () => onOpenUpgrade?.(null));
  const paths = useLookPaths(icon);
  return (
    <Button icon={paths ? <PathGlyph paths={paths} /> : <Shapes />} variant="secondary" pro={!isPro} className="w-full"
      onPointerDown={onPointerDown} onClick={() => { onClose(); gate(onIcon)(); }}>
      {t('callout.customIcon')}
    </Button>
  );
}

const LookPicker = lazy(() => import('./looks/LookPicker').then((m) => ({ default: m.LookPicker })));
export const badgeTypes = CALLOUT_PICKER_TYPES.filter((c) => badgeType(c.type));

// A draft keeps both choices out of the note until Done, so Cancel, Escape
// and backdrop dismissal never leave an insertion or a partial edit behind.
export function CustomLookPicker({ kind, icon = null, color = null, onApply, onClose }: {
  kind: 'badge' | 'callout';
  icon?: string | null;
  color?: LookColor | null;
  onApply: (icon?: string | null, color?: LookColor | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('editor');
  return (
    <Suspense fallback={null}>
      <LookPicker target={{ kind, lookKey: kind, name: t(kind === 'badge' ? 'badge.tab' : 'callout.label') }}
        styles={setItemLook({}, kind, { icon, color })}
        onPick={patch => onApply(patch.icon, patch.color === null || isLookColor(patch.color) ? patch.color : undefined)}
        onClose={onClose} />
    </Suspense>
  );
}

export function BadgePicker({ onPick, onPointerDown, edit }: {
  onPick: (type: Badge['type']) => void;
  onPointerDown?: PointerEventHandler<HTMLButtonElement>;
  edit?: {
    badge: Badge;
    change: (patch: Partial<Badge>) => void;
    close: () => void;
    custom: () => void;
    remove: () => void;
  };
}) {
  const { t } = useTranslation('editor');
  const grid = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  useLayoutEffect(() => {
    const selected = grid.current?.querySelector<HTMLElement>('[data-selected]');
    if (selected && grid.current) grid.current.scrollTop = selected.offsetTop - grid.current.clientHeight / 2 + selected.offsetHeight / 2;
  }, []);
  const styles = <CalloutGrid types={badgeTypes} onPick={onPick} onPointerDown={onPointerDown}
    selected={edit ? badgeTypes.findIndex(c => c.type === edit.badge.type) : undefined} />;
  if (!edit) return styles;
  const { badge, change, close, custom, remove } = edit;
  return (
    <>
      <TextField size="sm" label={t('badge.text')} value={draft ?? badge.label} dir="auto"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const label = e.target.value;
          if (readBadge(badgeMarkdown({ ...badge, label }))) {
            change({ label });
            setDraft(null);
          } else setDraft(label);
        }}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); close(); } }} />
      <SettingsSegmented fill label={t('shell:noteOptionsMenu.icon')} value={badge.icon}
        options={[
          { value: '', label: t('badge.defaultIcon') },
          { value: 'none', label: t('badge.noIcon') },
        ]}
        onChange={(icon) => change({ icon })} />
      {/* Keep the measured content height stable when the popover shrinks above the keyboard. */}
      <div ref={grid} className="relative max-h-56 shrink-0 overflow-y-auto">{styles}</div>
      <CustomIconButton icon={badge.icon === 'none' ? '' : badge.icon} onClose={close} onIcon={custom} />
      <Button action="remove" variant="secondary" className="w-full" onClick={remove}>{t('badge.remove')}</Button>
    </>
  );
}

function BadgeView({ node, editor, updateAttributes, getPos }: ReactNodeViewProps) {
  const { t } = useTranslation('editor');
  const { open, setOpen, wrapRef, popoverRef, pos } = useToolbarPopover('wrap', { shrink: true });
  const [icons, setIcons] = useState(false);
  const badge = node.attrs as Badge;
  const def = CALLOUT_BY_TYPE[badge.type];
  const paths = useLookPaths(badge.icon === 'none' ? null : badge.icon);
  const change = (patch: Partial<Badge>) => { if (editor.isEditable) updateAttributes(patch); };
  return (
    <NodeViewWrapper as="span" data-pn-badge={badgeMarkdown(badge)}>
      <span ref={wrapRef} role={editor.isEditable ? 'button' : undefined} tabIndex={editor.isEditable ? 0 : undefined}
        aria-expanded={editor.isEditable ? open : undefined}
        className="pn-badge cursor-text" style={{ '--badge-color': badgeColor(badge) } as CSSProperties} dir="auto"
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          const at = getPos();
          if (!editor.isEditable || at === undefined) return;
          // The padding belongs to the text line. Its direction can differ
          // from the badge label's own direction.
          const edge = e.detail > 0 && e.target === e.currentTarget;
          const rect = e.currentTarget.getBoundingClientRect();
          const left = e.clientX < rect.left + rect.width / 2;
          const before = edge && left !== (getComputedStyle(e.currentTarget.parentElement!).direction === 'rtl');
          editor.commands.setTextSelection(before ? at : at + node.nodeSize);
          if (edge) editor.view.focus();
          setOpen(!edge && !open);
        }}
        onKeyDown={(e) => {
          if (editor.isEditable && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(!open);
          }
        }}>
        <span className={editor.isEditable ? 'cursor-pointer' : ''}>
          {badge.icon !== 'none' && <>{paths ? <PathGlyph paths={paths} style={{ width: '1.1em', height: '1.1em' }} /> : <def.icon weight="bold" />}{'\u00a0'}</>}
          {badge.label}
        </span>
      </span>
      {open && editor.isEditable && (
        <ToolbarPanel popoverRef={popoverRef} pos={pos} role="group" aria-label={t('badge.edit')}
          className="bg-surface-1 border border-divider rounded-lg shadow-lg p-2 w-72 max-w-[calc(100vw-16px)] flex flex-col gap-2 overflow-y-auto overscroll-contain">
          <BadgePicker onPick={(type) => change({ type })} edit={{
            badge, change, close: () => setOpen(false), custom: () => setIcons(true),
            remove: () => {
              const at = getPos();
              if (at === undefined || !editor.isEditable) return;
              editor.view.dispatch(editor.state.tr.replaceWith(at, at + node.nodeSize, editor.schema.text(badge.label, node.marks)));
            },
          }} />
        </ToolbarPanel>
      )}
      {icons && editor.isEditable && <CustomLookPicker kind="badge" color={badge.color}
        icon={badge.icon && badge.icon !== 'none' ? badge.icon : null}
        onApply={(icon, color) => change({
          icon: icon === undefined ? badge.icon : icon ?? '',
          color: color === undefined ? badge.color : color,
        })}
        onClose={() => setIcons(false)} />}
    </NodeViewWrapper>
  );
}

// A badge replaces a single run only. Never flatten mixed marks, links, other
// inline objects or an entire multi-block selection to a plain label.
export function badgeSelection(editor: Pick<Editor, 'state'>) {
  const { selection, storedMarks } = editor.state;
  const { $from, $to, empty } = selection;
  if (!$from.sameParent($to) || !$from.parent.inlineContent || $from.parent.type.spec.code) return null;
  const part = $from.parent.content.cut($from.parentOffset, $to.parentOffset);
  const text = part.firstChild;
  if (!empty && (part.childCount !== 1 || !text?.isText || !text.text?.trim() || /[\p{Cc}]/u.test(text.text))) return null;
  const marks = empty ? storedMarks ?? $from.marks() : text!.marks;
  if (marks.some((m) => m.type.name === 'link' || m.type.name === 'code')) return null;
  return { label: text?.text, marks: marks.map((m) => m.toJSON()) };
}

export type InsertBadge = (type: Badge['type'], icon?: string, color?: LookColor | null) => void;

// Keep the original target while the picker has focus. A slash command is
// replaced only on confirmation and never becomes the badge label.
export function prepareBadgeInsert(editor: Editor, slash?: Range): InsertBadge | null {
  const selection = badgeSelection(editor);
  if (!selection) return null;
  const { doc } = editor.state;
  const { from, to } = slash ?? editor.state.selection;
  return (type, icon = '', color = null) => {
    if (editor.isDestroyed || !editor.isEditable || editor.state.doc !== doc) return;
    // Keep the pick separate from typing the command or continuing beside the badge.
    toolbarChain(editor).command(({ tr }) => { closeHistory(tr); return true; }).insertContentAt({ from, to }, {
      type: 'inlineBadge',
      attrs: { type, icon, color, label: selection.label ?? i18n.t(`editor:callout.types.${type}`) },
      marks: selection.marks,
    }).run();
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
}

interface InlineState {
  src: string;
  pos: number;
  posMax: number;
  push(type: string, tag: string, nesting: number): { content: string };
}

const token = new RegExp(BADGE_RE.source, 'y');
function parseBadge(state: InlineState, silent: boolean) {
  if (!state.src.startsWith(':badge[', state.pos)) return false;
  token.lastIndex = state.pos;
  const run = token.exec(state.src)?.[0];
  if (!run || state.pos + run.length > state.posMax || !readBadge(run)) return false;
  if (!silent) state.push('html_inline', '', 0).content = `<span data-pn-badge="${escapeHtml(run)}"></span>`;
  state.pos += run.length;
  return true;
}

export const InlineBadge = Node.create({
  name: 'inlineBadge',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,
  addAttributes: () => ({ type: { default: 'info' }, label: { default: '' }, icon: { default: '' }, color: { default: null } }),
  parseHTML: () => [{
    tag: 'span[data-pn-badge]',
    getAttrs: (el) => readBadge(el.getAttribute('data-pn-badge') ?? '') ?? false,
  }],
  renderHTML: ({ node }) => ['span', { 'data-pn-badge': badgeMarkdown(node.attrs as Badge) }, node.attrs.label],
  renderText: ({ node }) => node.attrs.label,
  addNodeView: () => ReactNodeViewRenderer(BadgeView),
  addKeyboardShortcuts() { return atomDeleteKeys(this.editor, this.type); },
  addStorage() {
    return { markdown: {
      serialize(state: { write(s: string): void }, node: { attrs: Badge }) { state.write(badgeMarkdown(node.attrs)); },
      parse: {
        setup(md: { inline: { ruler: { push(name: string, rule: typeof parseBadge): void } } }) {
          md.inline.ruler.push('pnBadge', parseBadge);
        },
      },
    } };
  },
});
