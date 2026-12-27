import { Prec, type Extension } from '@codemirror/state';
import { EditorView, logException } from '@codemirror/view';
import { getVimController, keyFromKeyboardEvent } from './engine/index';
import { clipboardCancels, clipboardHolds, holdKey, setActiveClipboardView } from './clipboardRegisters';
import { cancelRead, escapeIntoVim, vimInputPending, vimTakesEscape } from './escapeGuard';
import { isMappedInMode } from './mappings';
import { APP_KEYS, matchesKey } from '../shortcutMatch';
import { IS_MAC } from './systemKeys';
import { vimHosts } from './viewportShim';
import type { VimHost } from './vimTypes';

/** `VimHost.isAppChord` of the editor's host. */
export const isAppChord = (view: EditorView, event: KeyboardEvent): boolean => vimHosts.get(view)?.isAppChord(event) ?? false;

function ctrlTokenOf(event: KeyboardEvent): '<C-c>' | '<C-[>' | '<C-w>' | null {
  if (event.altKey) return null;
  const token = keyFromKeyboardEvent(event);
  return token === '<C-c>' || token === '<C-[>' || token === '<C-w>' ? token : null;
}

/**
 * Ctrl keys on the vim editor (spec 5 & 6.5): Ctrl+C/Ctrl+[ never copy and
 * cancel clipboard reads or act as Esc; normal/visual Ctrl+W cancels pending
 * ops, runs a user map, or passes to the app, but not on a Mac; find/replace runs last.
 */
export function ctrlKeys(host: VimHost): Extension {
  return [
    Prec.highest(
      EditorView.domEventHandlers({
        keydown(event, view) {
          const ctrl = getVimController(view);
          if (!ctrl) return false;
          const token = ctrlTokenOf(event);
          if (!token) return false;

          setActiveClipboardView(view);
          const snap = ctrl.getState();

          if (token === '<C-c>' || token === '<C-[>') {
            const cancels = clipboardCancels(view);
            if (!cancels && clipboardHolds(view)) return false;
            try {
              if (cancels) {
                cancelRead(view);
              } else if (isMappedInMode(snap.mode, snap.pendingOperator !== null, token)) {
                ctrl.handleKey(token);
              } else if (vimTakesEscape(view)) {
                if (!escapeIntoVim(view, token)) holdKey(view, event);
              }
            } catch (e) {
              logException(view.state, e);
            } finally {
              event.preventDefault();
              event.stopPropagation();
            }
            return true;
          }

          // token === '<C-w>', which on a Mac closes nothing: the router gives it to vim, or the key behind it would run by itself.
          if (IS_MAC || snap.mode === 'insert' || snap.mode === 'replace' || snap.prompt) return false;
          if (clipboardHolds(view)) return false;

          const pending = vimInputPending(view) || ctrl.hasPendingMapping() || snap.oneShotNormal;
          if (pending) {
            try {
              if (snap.oneShotNormal) {
                ctrl.cancelPendingMapping();
                ctrl.handleKey('<Esc>');
              } else {
                ctrl.clearPending();
              }
            } catch (e) {
              logException(view.state, e);
            } finally {
              event.preventDefault();
              event.stopPropagation();
            }
            return true;
          }

          if (isMappedInMode(snap.mode, false, '<C-w>')) {
            try {
              ctrl.handleKey('<C-w>');
            } catch (e) {
              logException(view.state, e);
            } finally {
              event.preventDefault();
              event.stopPropagation();
            }
            return true;
          }

          return false;
        },
      }),
    ),
    Prec.lowest(
      EditorView.domEventHandlers({
        keydown(event) {
          const replace = matchesKey(event, APP_KEYS.findReplace, true);
          if (!replace && !matchesKey(event, APP_KEYS.find, true)) return false;
          if (!host.openFind(replace)) return false;
          event.preventDefault();
          return true;
        },
      }),
    ),
  ];
}
