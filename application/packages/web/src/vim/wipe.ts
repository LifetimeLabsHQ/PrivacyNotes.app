import { EditorView } from '@codemirror/view';
import { getVimController, isCommandRunning } from './engine/index';
import { cancelHeldKeys, resetClipboardState } from './clipboardRegisters';
import { clearSharedHistories, forgetCarets } from './CodeMirrorSurface';
import { dropHeldText } from './heldText';
import { removeAllAdded } from './mappings';
import { clearBars, getRecordingView, redrawBars, setGlobalRecording } from './modeBar';
import { typeOutText } from './optionalKeys';
import { resetOptions } from './options';
import { mountedVimViews, vimSends } from './viewportShim';
import { applyVimrc, parseVimrc } from './vimrc';

/** Every live Vim EditorView currently mounted in the document or not yet destroyed. */
export function liveVimViews(): ReadonlySet<EditorView> {
  const views = new Set<EditorView>();
  for (const el of document.querySelectorAll<HTMLElement>('.cm-editor')) {
    const view = EditorView.findFromDOM(el);
    if (view && getVimController(view)) views.add(view);
  }
  for (const view of mountedVimViews) {
    if (getVimController(view)) views.add(view);
  }
  return views;
}

/**
 * End an active macro recording.
 * When `gone` is true (an editor unmounted during a note switch), keep recording
 * alive if the view that started it is still mounted in another pane.
 */
export function endRecording(gone?: boolean): void {
  const recView = getRecordingView();
  if (gone && recView && liveVimViews().has(recView)) return;
  if (recView) {
    try {
      getVimController(recView)?.stopRecording();
    } catch {
      /* view may already be destroyed */
    }
  }
  for (const view of liveVimViews()) {
    try {
      getVimController(view)?.stopRecording();
    } catch {
      /* continue */
    }
  }
  setGlobalRecording(null, null);
  redrawBars();
}

/**
 * Forgets what Vim remembers in every live editor and applies the stored `vimrc` again;
 * text, mode and undo stay. What an input method still composes is no text yet, and
 * goes too. A command that had the app lock still notes down what it was: then all goes again.
 */
export function wipeAll(vimrc: string): void {
  if (isCommandRunning()) queueMicrotask(() => wipeAll(vimrc));
  const run = (step: () => void) => {
    try {
      step();
    } catch (err) {
      console.error(err);
    }
  };

  let views: EditorView[] = [];
  run(() => {
    views = [...liveVimViews()];
  });
  const each = (step: (v: EditorView) => void) => views.forEach((v) => run(() => step(v)));

  each(dropHeldText);
  each(typeOutText);
  each((v) => vimSends.get(v)?.());
  run(() => endRecording());
  each((v) => cancelHeldKeys(v));
  each((v) => getVimController(v)?.wipeAll(true));
  run(resetClipboardState);
  run(clearSharedHistories);
  run(forgetCarets);
  run(() => removeAllAdded('prompt'));
  run(() => {
    const read = parseVimrc(vimrc);
    if (read.errors.some((e) => e.line === 0)) resetOptions();
    else applyVimrc(read);
  });
  run(clearBars);
}
