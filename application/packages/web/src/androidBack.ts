/**
 * Bridge for the Android back button. MainActivity.kt evaluates
 * `window.__pnHandleBack()` on every back press: `true` means the web app
 * consumed it (closed an overlay, left selection mode or the open note); on
 * `false` the native side calls `moveTaskToBack(true)`. Inert elsewhere.
 */
import { createContext, useContext, useImperativeHandle, type RefObject } from 'react';

type BackHandler = () => boolean;

// Only the visible workspace owns this step, below overlays and above the
// shell's default navigation. React clears the ref on unmount or suspension.
export const PaneBackContext = createContext<RefObject<BackHandler | null> | null>(null);

export function useAndroidPaneBack(back: BackHandler) {
  useImperativeHandle(useContext(PaneBackContext), () => back);
}

export interface AndroidPredictiveBackHandlers {
  onStart: (swipeEdge: number) => void;
  onProgress: (progress: number, swipeEdge: number) => void;
  onCancel: () => void;
}

let handler: BackHandler | null = null;
const predictiveStack: AndroidPredictiveBackHandlers[] = [];

/** NotesView registers its layered back handler here (null to unregister). */
export function setAndroidBackHandler(h: BackHandler | null): void {
  handler = h;
}

/** Push Android predictive-back progress callbacks onto the LIFO stack (returns unsubscribe). */
export function pushAndroidPredictiveBackHandlers(h: AndroidPredictiveBackHandlers): () => void {
  predictiveStack.push(h);
  return () => {
    const idx = predictiveStack.lastIndexOf(h);
    if (idx !== -1) predictiveStack.splice(idx, 1);
  };
}

declare global {
  interface Window {
    /** Called by MainActivity.kt on every Android back press. */
    __pnHandleBack?: () => boolean;
    /** Called by MainActivity.kt on Android 14+ predictive-back gesture events. */
    __pnBackStart?: (swipeEdge: number) => void;
    __pnBackProgress?: (progress: number, swipeEdge: number) => void;
    __pnBackCancel?: () => void;
  }
}

/** Expose the global entry point; called once from main.tsx. */
export function installAndroidBackBridge(): void {
  window.__pnHandleBack = () => handler?.() ?? false;
  window.__pnBackStart = (swipeEdge: number) => predictiveStack.at(-1)?.onStart(swipeEdge);
  window.__pnBackProgress = (progress: number, swipeEdge: number) => predictiveStack.at(-1)?.onProgress(progress, swipeEdge);
  window.__pnBackCancel = () => predictiveStack.at(-1)?.onCancel();
}
