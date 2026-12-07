/**
 * Custom smart wire edge for PrivacyNotes Canvas (`type: 'smart'`).
 * Supports Curved (Bezier), Stepped (SmoothStep), Straight, Dashed, Animated
 * Flow, optional Closed Arrowhead, and clickable inline label editing.
 *
 * Imports ONLY types from `@xyflow/react`; runtime components and path math
 * come through `CanvasCallbacksContext`.
 */
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Edge, EdgeProps } from '@xyflow/react';
import { useTranslation } from 'react-i18next';
import { MAX_CANVAS_TEXT_LEN, type CanvasEdgeCurve, type CanvasStoredEdgeData } from './doc';
import { useCanvasCallbacks, useRegisterActiveCommit } from './nodeContext';
import { accentVar } from './nodes';

type CanvasSmartEdgeData = CanvasStoredEdgeData & Record<string, unknown>;
export type CanvasFlowEdge = Edge<CanvasSmartEdgeData>;

function SmartEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  markerEnd,
  data,
}: EdgeProps<CanvasFlowEdge>) {
  const { t } = useTranslation('notes');
  const { xy, readOnly, editingId, multiSelectCount, ctxMenuOpen, startEdit, stopEdit, patchEdgeData } = useCanvasCallbacks();
  const isEditing = editingId === `edge:${id}` && !readOnly;
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(data?.label ?? '');

  useEffect(() => {
    setDraft(data?.label ?? '');
  }, [data?.label]);

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isEditing]);

  const commit = () => {
    patchEdgeData(id, { label: draft.trim() || undefined });
    stopEdit();
  };

  useRegisterActiveCommit(isEditing, `edge:${id}`, commit);

  if (!xy) return null;
  const { BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, getStraightPath } = xy;

  const curve: CanvasEdgeCurve = data?.curve ?? 'bezier';
  const [edgePath, labelX, labelY] =
    curve === 'straight'
      ? getStraightPath({ sourceX, sourceY, targetX, targetY })
      : curve === 'step'
        ? getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 10 })
        : getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });

  const dashed = !!data?.dashed;
  const hasArrow = data?.arrow !== false;
  const edgeColor = accentVar(data?.accent) ?? 'rgb(var(--pn-text-muted) / 0.72)';

  const beginEdit = () => {
    if (readOnly) return;
    flushSync(() => startEdit(`edge:${id}`));
    inputRef.current?.focus();
  };

  const showLabelPill = Boolean(data?.label) || (selected && !readOnly && multiSelectCount === 0 && !ctxMenuOpen);

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={hasArrow ? markerEnd : undefined}
        style={{
          stroke: selected ? 'rgb(var(--pn-accent))' : edgeColor,
          strokeWidth: selected ? 2.5 : 2,
          ...(dashed ? { strokeDasharray: '6 4' } : {}),
        }}
      />
      {(isEditing || showLabelPill) && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'all',
            }}
          >
            {isEditing ? (
              <input
                ref={inputRef}
                dir="auto"
                className="pn-canvas-edge-pill pn-canvas-input text-center"
                value={draft}
                maxLength={MAX_CANVAS_TEXT_LEN}
                placeholder={t('canvas.edge.labelPlaceholder')}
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
              <button
                type="button"
                dir="auto"
                className="pn-canvas-edge-pill"
                data-selected={selected ? 'true' : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!readOnly) beginEdit();
                }}
              >
                {data?.label || t('canvas.edge.labelPlaceholder')}
              </button>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const CANVAS_EDGE_TYPES = {
  smart: SmartEdgeComponent,
};
