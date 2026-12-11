import type { LookColor } from '../../itemStyles';
import type { GraphNodeKind, SavedGraphLayout, SavedNodePosition } from '../graphModel';
import type { ForceSimulation } from '../graphPhysics';


export interface GraphCanvasHandle {
  focusNode: (id: string, animate?: boolean) => void;
  getNodePosition: (id: string) => SavedNodePosition | null;
  exportPositions: () => SavedGraphLayout;
}

export type CanvasNodeKind = GraphNodeKind;

export interface CanvasNode {
  id: string;
  noteId?: string;
  folderId?: string | null;
  title: string;
  kind: CanvasNodeKind;
  colorKey: LookColor | null;
  tags: readonly string[];
  degree: number;
  inCount?: number;
  outCount?: number;
  memberCount?: number;
  snippet?: string;
}

export interface CanvasEdge {
  key: string;
  source: string;
  target: string;
  kind: 'link' | 'smart';
  whyText?: string;
  why?: unknown;
}

export interface GraphCanvasProps {
  nodes: readonly CanvasNode[];
  edges: readonly CanvasEdge[];
  selectedId: string | null;
  onSelectNode: (id: string | null) => void;
  onOpenNode: (id: string, opts?: { newTab?: boolean }) => void;
  onExpandFolderHub?: (folderId: string) => void;
  onCreateLink?: (sourceId: string, targetId: string) => void;
  onNodeContextMenu?: (nodeId: string, clientX: number, clientY: number) => void;
  showArrows: boolean;
  showAllLabels: boolean;
  showFolderHalos: boolean;
  folderLabels?: ReadonlyMap<string, { label: string; colorKey: string | null }>;
  repelStrength: number;
  searchMatchIds?: ReadonlySet<string> | null;
  savedPositions?: ReadonlyMap<string, SavedNodePosition> | SavedGraphLayout | null;
  onPositionsSettled?: (positions: Map<string, SavedNodePosition>) => void;
  layoutEpoch?: number;
  /** When true, dragging anywhere (even starting on a node) pans the canvas safely without moving or pinning nodes. */
  layoutLocked?: boolean;
  /** A small box (a Home card): the fit keeps a thin margin, where the
   *  pane's margins left the nodes a third of the box, and the graph fits
   *  again when the box changes size and when the layout comes to rest. The
   *  page keeps its scroll: the plain wheel and one finger are the page's,
   *  Ctrl or Cmd with the wheel and two fingers zoom and move the graph. */
  compact?: boolean;
  canvasUnavailableLabel?: string;
  dark: boolean;
  ariaLabel: string;
}

export interface GraphThemePalette {
  surface: string;
  text: string;
  soft: string;
  muted: string;
  divider: string;
  accent: string;
  warning: string;
  success: string;
  ringWhite: string;
  labels: Record<LookColor, string>;
}

export interface GraphCanvasFonts {
  sans: string;
  metaPx: number;
  smallPx: number;
  compactPx: number;
}

export interface HoverTipState {
  node: CanvasNode;
  x: number;
  y: number;
}

export type CursorStyle = 'grab' | 'grabbing' | 'pointer' | 'crosshair';

export interface CameraState {
  panX: number;
  panY: number;
  zoom: number;
}

export interface CameraAnimation {
  fromPanX: number;
  fromPanY: number;
  fromZoom: number;
  toPanX: number;
  toPanY: number;
  toZoom: number;
  start: number;
  duration: number;
}

export interface HoverAnimationState {
  targetId: string | null;
  displayId: string | null;
  progress: number;
  startProgress: number;
  startTime: number;
}

export interface CanvasSize {
  width: number;
  height: number;
}

export interface GraphLookup {
  byId: Map<string, CanvasNode>;
  adj: Map<string, Set<string>>;
  biLinks: Set<string>;
}

export interface PinchState {
  dist: number;
  midX: number;
  midY: number;
}

export interface NodeDragState {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
  altKey: boolean;
  threshold: number;
}

export interface PanDragState {
  pointerId: number;
  startX: number;
  startY: number;
  origPanX: number;
  origPanY: number;
  moved: boolean;
  threshold: number;
  hitNodeId: string | null;
  altKey: boolean;
}

export interface LinkDragState {
  sourceId: string;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
  targetId: string | null;
}

export interface LastClickState {
  id: string;
  time: number;
}

export interface LongPressState {
  timer: number;
  pointerId: number;
  startX: number;
  startY: number;
}

export interface GraphCanvasLiveProps {
  nodes: readonly CanvasNode[];
  edges: readonly CanvasEdge[];
  selectedId: string | null;
  showArrows: boolean;
  showAllLabels: boolean;
  showFolderHalos: boolean;
  folderLabels?: ReadonlyMap<string, { label: string; colorKey: string | null }>;
  searchMatchIds?: ReadonlySet<string> | null;
  onPositionsSettled?: (positions: Map<string, SavedNodePosition>) => void;
  layoutLocked: boolean;
  compact: boolean;
}

export interface DeferredHaloLabel {
  text: string;
  cx: number;
  cy: number;
  maxR: number;
  col: string;
}

export type TextWidthMeasurer = (font: string, text: string) => number;

export interface CanvasFrameContext {
  width: number;
  height: number;
  dark: boolean;
  zoom: number;
  toScreenX: (wx: number) => number;
  toScreenY: (wy: number) => number;
  positions: ReturnType<ForceSimulation['getPositions']>;
  nodes: readonly CanvasNode[];
  edges: readonly CanvasEdge[];
  showArrows: boolean;
  showAllLabels: boolean;
  showFolderHalos: boolean;
  folderLabels?: ReadonlyMap<string, { label: string; colorKey: string | null }>;
  searchMatchIds?: ReadonlySet<string> | null;
  byId: Map<string, CanvasNode>;
  biLinks: Set<string>;
  palette: GraphThemePalette;
  fonts: GraphCanvasFonts;
  hoverId: string | null;
  hoverP: number;
  hoverNeighbors: Set<string> | undefined;
  validSelected: string | null;
  selectedNeighbors: Set<string> | undefined;
  activeSpotId: string | null;
  searchActive: boolean;
  narrowSearch: boolean;
  showSearchHalos: boolean;
  measureCached: TextWidthMeasurer;
}
