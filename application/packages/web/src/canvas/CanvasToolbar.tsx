/**
 * Native PrivacyNotes Canvas toolbar built strictly with `ToolbarBtn` and
 * `FormatBarContext` so top/bottom placement, narrow panes (390px phone),
 * RTL layout, and hover tooltips match the Markdown & Drawing editors.
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Button, ButtonRow, Divider, Popover, TextField } from '../ui';
import { COLOR_MENU_WIDTH, ColorSwatchRow } from '../ColorSwatch';
import type { LookColor } from '../itemStyles';
import { TB_ICON, TipSideContext, ToolbarBtn } from '../editorToolbarParts';
import { FormatBarContext } from '../formatBarContext';
import { bindingKeyText, keyText } from '../shortcutMatch';
import { isTouchOnly } from '../touchOnly';
import { useIsTouchDevice } from '../useIsMobile';
import {
  ArrowElbowDownRight, ArrowsInSimple, ArrowUUpLeft, ArrowUUpRight, BookmarkSimple,
  BoundingBox, CheckSquare, DotsNine, FlowArrow, GitBranch, GitFork, HandPalm,
  Keyboard, LinkSimple, Magnet, MagnifyingGlassMinus, MagnifyingGlassPlus,
  MapTrifold, NotePencil, Palette, PencilSimple, PlusSquare, Rectangle, Diamond,
  SquaresFour, Sticker, Swatches, Image as ImageIcon,
} from '../icons';
import { normalizeUserCanvasLink, type CanvasBgStyle, type CanvasKind, type CanvasNodeType } from './doc';

export interface CanvasToolbarState {
  kind: CanvasKind;
  hasSelection: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canCollapse: boolean;
  canColorBranch: boolean;
  toolMode: 'pan' | 'lasso';
  snapGrid: boolean;
  bg: CanvasBgStyle;
  showMiniMap: boolean;
  selectedAccent?: LookColor | null;
  selectedInheritedAccent?: LookColor | null;
  selectedLink?: string;
}

export type SpatialCardOption = Exclude<CanvasNodeType, 'mind'>;

export function CanvasToolbar({
  state,
  readOnly,
  slot,
  onAddMindChild,
  onAddMindSibling,
  onEditSelected,
  onToggleCollapse,
  onSetBranchAccent,
  onSetNodeLink,
  onConvertToBoard,
  onAddSpatialNode,
  onSetToolMode,
  onToggleSnapGrid,
  onSetBg,
  onToggleMiniMap,
  onUndo,
  onRedo,
  onZoomIn,
  onZoomOut,
  onFitView,
  onShowKeys,
}: {
  state: CanvasToolbarState;
  readOnly: boolean;
  slot?: HTMLElement | null;
  onAddMindChild: () => void;
  onAddMindSibling: () => void;
  onEditSelected: () => void;
  onToggleCollapse: () => void;
  onSetBranchAccent: (accent: string | undefined) => void;
  onSetNodeLink: (link: string | undefined) => void;
  onConvertToBoard: () => void;
  onAddSpatialNode: (type: SpatialCardOption) => void;
  onSetToolMode: (mode: 'pan' | 'lasso') => void;
  onToggleSnapGrid: () => void;
  onSetBg: (bg: CanvasBgStyle) => void;
  onToggleMiniMap: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
  onShowKeys: () => void;
}) {
  const { t } = useTranslation('notes');
  const place = useContext(FormatBarContext).position;
  const atBottom = slot !== undefined && place === 'bottom';
  const inSlot = atBottom && !!slot;
  const touch = useIsTouchDevice();
  const isMind = state.kind === 'mindmap';

  const [addOpen, setAddOpen] = useState(false);
  const [bgOpen, setBgOpen] = useState(false);
  const [colorOpen, setColorOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState(state.selectedLink ?? '');
  const [linkInvalid, setLinkInvalid] = useState(false);

  const addRef = useRef<HTMLButtonElement>(null);
  const bgRef = useRef<HTMLButtonElement>(null);
  const colorRef = useRef<HTMLButtonElement>(null);
  const linkRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setLinkDraft(state.selectedLink ?? '');
    setLinkInvalid(false);
  }, [state.selectedLink, linkOpen]);

  function saveLink() {
    const link = normalizeUserCanvasLink(linkDraft);
    if (linkDraft.trim() && !link) {
      setLinkInvalid(true);
      return;
    }
    onSetNodeLink(link);
    setLinkOpen(false);
  }

  useEffect(() => {
    if (!state.canColorBranch) setColorOpen(false);
  }, [state.canColorBranch]);

  useEffect(() => {
    if (!state.hasSelection) setLinkOpen(false);
  }, [state.hasSelection]);

  const cardOptions: { type: SpatialCardOption; label: string; Icon: typeof NotePencil }[] = [
    { type: 'richNote', label: t('canvas.tools.richNote'), Icon: NotePencil },
    { type: 'sticky', label: t('canvas.tools.sticky'), Icon: Sticker },
    { type: 'checklist', label: t('canvas.tools.checklist'), Icon: CheckSquare },
    { type: 'embed', label: t('canvas.tools.embed'), Icon: GitBranch },
    { type: 'bookmark', label: t('canvas.tools.bookmark'), Icon: BookmarkSimple },
    { type: 'media', label: t('canvas.tools.media'), Icon: ImageIcon },
    { type: 'swatch', label: t('canvas.tools.swatch'), Icon: Swatches },
    { type: 'pill', label: t('canvas.tools.pill'), Icon: Rectangle },
    { type: 'decision', label: t('canvas.tools.decisionNode'), Icon: Diamond },
    { type: 'groupBox', label: t('canvas.tools.groupBox'), Icon: BoundingBox },
  ];

  const bgOptions: { value: CanvasBgStyle; label: string }[] = [
    { value: 'dots', label: t('canvas.tools.bgDots') },
    { value: 'lines', label: t('canvas.tools.bgLines') },
    { value: 'cross', label: t('canvas.tools.bgCross') },
    { value: 'none', label: t('canvas.tools.bgNone') },
  ];

  const divider = <Divider vertical />;

  const bar = (
    <TipSideContext.Provider value={atBottom ? 'above' : 'below'}>
      <div
        role="toolbar"
        aria-label={t('canvas.tools.label')}
        className={`shrink-0 ${inSlot ? '' : `border-divider bg-surface-2/90 ${atBottom ? 'order-last border-t' : 'border-b'}`}`}
      >
        <div className={`flex items-center gap-0.5 px-3 sm:px-6 py-1 ${touch ? 'overflow-x-auto pn-format-strip' : 'flex-wrap'}`}>
          {!readOnly && isMind && (
            <>
              <ToolbarBtn label={t('canvas.tools.addChild')} keys={bindingKeyText({ key: 'Tab' })} onClick={onAddMindChild}><GitFork size={TB_ICON} /></ToolbarBtn>
              <ToolbarBtn label={t('canvas.tools.addSibling')} keys={bindingKeyText({ key: 'Enter' })} onClick={onAddMindSibling}><ArrowElbowDownRight size={TB_ICON} /></ToolbarBtn>
              <ToolbarBtn label={t('canvas.tools.editSelected')} keys={bindingKeyText({ key: 'F2' })} disabled={!state.hasSelection} onClick={onEditSelected}><PencilSimple size={TB_ICON} /></ToolbarBtn>
              <ToolbarBtn label={t('canvas.tools.collapse')} keys="Space" disabled={!state.canCollapse} onClick={onToggleCollapse}><FlowArrow size={TB_ICON} /></ToolbarBtn>
              <ToolbarBtn label={t('canvas.tools.branchColor')} btnRef={colorRef} active={colorOpen} hideTip={colorOpen} disabled={!state.canColorBranch} onClick={() => setColorOpen((o) => !o)}><Palette size={TB_ICON} /></ToolbarBtn>
              <ToolbarBtn label={t('canvas.tools.linkTarget')} btnRef={linkRef} active={linkOpen} hideTip={linkOpen} disabled={!state.hasSelection} onClick={() => setLinkOpen((o) => !o)}><LinkSimple size={TB_ICON} /></ToolbarBtn>
              {divider}
            </>
          )}

          {!readOnly && !isMind && (
            <>
              <ToolbarBtn label={t('canvas.tools.addCard')} btnRef={addRef} active={addOpen} hideTip={addOpen} onClick={() => setAddOpen((o) => !o)}><PlusSquare size={TB_ICON} /></ToolbarBtn>
              <ToolbarBtn label={t('canvas.tools.swatch')} onClick={() => onAddSpatialNode('swatch')}><Swatches size={TB_ICON} /></ToolbarBtn>
              <ToolbarBtn label={t('canvas.tools.editSelected')} keys={bindingKeyText({ key: 'F2' })} disabled={!state.hasSelection} onClick={onEditSelected}><PencilSimple size={TB_ICON} /></ToolbarBtn>
              {divider}
              <ToolbarBtn label={t('canvas.tools.panTool')} active={state.toolMode === 'pan'} onClick={() => onSetToolMode('pan')}><HandPalm size={TB_ICON} /></ToolbarBtn>
              <ToolbarBtn label={t('canvas.tools.lassoTool')} active={state.toolMode === 'lasso'} onClick={() => onSetToolMode('lasso')}><BoundingBox size={TB_ICON} /></ToolbarBtn>
              <ToolbarBtn label={t('canvas.tools.snapGrid')} active={state.snapGrid} onClick={onToggleSnapGrid}><Magnet size={TB_ICON} /></ToolbarBtn>
              {divider}
            </>
          )}

          {!readOnly && (
            <>
              <ToolbarBtn label={t('editor.undo')} keys={keyText('undo')} disabled={!state.canUndo} onClick={onUndo}><ArrowUUpLeft size={TB_ICON} /></ToolbarBtn>
              <ToolbarBtn label={t('editor.redo')} keys={keyText('redo')} disabled={!state.canRedo} onClick={onRedo}><ArrowUUpRight size={TB_ICON} /></ToolbarBtn>
              <ToolbarBtn label={t('canvas.tools.bgStyle')} btnRef={bgRef} active={bgOpen} hideTip={bgOpen} onClick={() => setBgOpen((o) => !o)}><DotsNine size={TB_ICON} /></ToolbarBtn>
              {isMind && (
                <ToolbarBtn label={t('canvas.convertToBoard')} onClick={onConvertToBoard}><SquaresFour size={TB_ICON} /></ToolbarBtn>
              )}
              {divider}
            </>
          )}

          <ToolbarBtn label={t('canvas.tools.minimap')} active={state.showMiniMap} onClick={onToggleMiniMap}><MapTrifold size={TB_ICON} /></ToolbarBtn>
          <ToolbarBtn label={t('media:viewer.zoomOut')} onClick={onZoomOut}><MagnifyingGlassMinus size={TB_ICON} /></ToolbarBtn>
          <ToolbarBtn label={t('media:viewer.zoomIn')} onClick={onZoomIn}><MagnifyingGlassPlus size={TB_ICON} /></ToolbarBtn>
          <ToolbarBtn label={t('canvas.tools.fitView')} onClick={onFitView}><ArrowsInSimple size={TB_ICON} /></ToolbarBtn>
          {!isTouchOnly() && !touch && (
            <ToolbarBtn label={t('common:palette.commands.help')} keys="?" onClick={onShowKeys}><Keyboard size={TB_ICON} /></ToolbarBtn>
          )}
        </div>

        <Popover open={addOpen} anchorRef={addRef} onClose={() => setAddOpen(false)} title={t('canvas.tools.addCard')} className="w-56 z-[60]">
          <div className="flex flex-col gap-0.5">
            {cardOptions.map(({ type, label, Icon }) => (
              <button
                key={type}
                type="button"
                onClick={() => {
                  onAddSpatialNode(type);
                  setAddOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-body text-start text-pn-soft hover:bg-pn/5 transition cursor-pointer"
              >
                <span className="text-accent"><Icon size={15} /></span>
                <span>{label}</span>
              </button>
            ))}
          </div>
        </Popover>

        <Popover open={bgOpen} anchorRef={bgRef} onClose={() => setBgOpen(false)} title={t('canvas.tools.bgStyle')} className="w-44 z-[60]">
          <div className="flex flex-col gap-0.5">
            {bgOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onSetBg(opt.value);
                  setBgOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-body text-start transition cursor-pointer ${
                  state.bg === opt.value ? 'bg-accent/15 text-accent font-medium' : 'text-pn-soft hover:bg-pn/5'
                }`}
              >
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        </Popover>

        <Popover open={colorOpen} anchorRef={colorRef} onClose={() => setColorOpen(false)} title={t('canvas.tools.branchColor')} className={`${COLOR_MENU_WIDTH} z-[60] !overflow-visible`}>
          <div className="px-2 pb-1.5 pt-1">
            <ColorSwatchRow
              selected={state.selectedAccent ?? 'none'}
              inherited={state.selectedAccent ? null : (state.selectedInheritedAccent ?? null)}
              noneLabel={t('shell:noteOptionsMenu.colorNone')}
              colorLabel={(c) => t(`editor:color.names.${c}`)}
              labelSide="below"
              onPick={(c) => {
                onSetBranchAccent(c ?? undefined);
                setColorOpen(false);
              }}
            />
          </div>
        </Popover>

        <Popover open={linkOpen} anchorRef={linkRef} onClose={() => setLinkOpen(false)} title={t('canvas.tools.linkTarget')} className="w-72 z-[60]">
          <div className="space-y-2.5">
            <TextField
              dir="auto"
              value={linkDraft}
              aria-label={t('canvas.tools.linkTarget')}
              hint={t('canvas.tools.linkPlaceholder')}
              error={linkInvalid && t('canvas.tools.linkInvalid')}
              onChange={(e) => {
                setLinkDraft(e.target.value);
                setLinkInvalid(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  saveLink();
                }
              }}
            />
            <ButtonRow gap="gap-1.5">
              {state.selectedLink && (
                <Button
                  icon={<LinkSimple size={14} />}
                  variant="secondary"
                  onClick={() => {
                    onSetNodeLink(undefined);
                    setLinkOpen(false);
                  }}
                >
                  {t('canvas.tools.clearLink')}
                </Button>
              )}
              <Button action="save" onClick={saveLink} />
            </ButtonRow>
          </div>
        </Popover>
      </div>
    </TipSideContext.Provider>
  );

  if (inSlot) return createPortal(bar, slot);
  return slot === undefined || atBottom ? bar : <div className="pn-content-col shrink-0">{bar}</div>;
}
