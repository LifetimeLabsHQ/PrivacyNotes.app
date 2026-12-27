import type { ExcalidrawImperativeAPI, PointerDownState } from '@excalidraw/excalidraw/types';

// Excalidraw counts a palm and a pen as a pinch before checking pen mode.
// Its window listeners also accept another pointer's moves and releases.
export function protectPenStrokes(host: HTMLElement, apiRef: React.RefObject<ExcalidrawImperativeAPI | null>): () => void {
  const touches = new Set<number>();
  let pen: number | null = null;
  let stroke: { last: PointerEvent; pointer: PointerDownState } | null = null;
  let unsubscribe: (() => void) | undefined;
  const onPointer = (event: PointerEvent) => {
    const { target, pointerId: id, pointerType, type } = event;
    if (!(target instanceof HTMLCanvasElement) || (pointerType !== 'touch' && pointerType !== 'pen')) return;
    if (type === 'pointerdown') {
      const api = apiRef.current;
      if (!api) return;
      unsubscribe ??= api.onPointerDown((tool, pointer, down) => {
        if (down.pointerType !== 'mouse' && (tool.type === 'freedraw' || tool.type === 'eraser')) {
          stroke = { last: down.nativeEvent, pointer };
        }
      });
      if (pointerType === 'touch') {
        if (pen !== null) return event.stopPropagation();
        touches.add(id);
      } else {
        const tool = api.getAppState().activeTool.type;
        if (tool !== 'freedraw' && tool !== 'eraser' && event.button !== 5) return;
        for (const pointerId of touches) {
          target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId, pointerType: 'touch' }));
        }
        pen = id;
      }
      stroke = null;
      return;
    }
    if (pointerType === 'touch' && !touches.has(id)) return event.stopPropagation();
    if (type === 'pointermove') {
      if (pointerType === 'pen' && stroke?.last.pointerType === 'touch') return event.stopPropagation();
      if (stroke?.last.pointerId === id) stroke.last = event;
      return;
    }
    touches.delete(id);
    if (pen === id) pen = null;
    if (stroke?.last.pointerId !== id) return;
    // Cancel drops the pointer from the gesture but leaves the stroke open.
    // Finish it here before the next down supplies an unrelated endpoint.
    const { last, pointer } = stroke;
    stroke = null;
    if (type !== 'pointerup') pointer.eventListeners.onUp?.(last);
  };
  const events = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'] as const;
  for (const name of events) host.addEventListener(name, onPointer, true);
  return () => {
    for (const name of events) host.removeEventListener(name, onPointer, true);
    unsubscribe?.();
  };
}
