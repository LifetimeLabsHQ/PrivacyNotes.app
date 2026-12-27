import type { Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, type PluginValue } from '@codemirror/view';
import type { VimController, VimExtensionConfig } from './types';
import { vimBaseTheme, vimDecorations } from './decorations';
import { vimInitConfigFacet, vimStateField } from './state';
import { undoTree } from './undoTree';
import { pastEnd } from './viewport';
import { VimEngine } from './engine';

const controllerMap = new WeakMap<EditorView, VimEngine>();

/** Retrieve the active `VimController` for a CodeMirror 6 `EditorView`, or `null` if not enabled. */
export function getVimController(view: EditorView): VimController | null {
  return controllerMap.get(view) ?? null;
}

/** Whether a command is at work now, in whichever editor, and one that is gone. */
export const isCommandRunning = (): boolean => VimEngine.running > 0;

/** The vim engine for a CodeMirror 6 editor: its state, what it marks in the text, and its controller. Whoever sets it up gives it the keys. */
export function vim(config: VimExtensionConfig = {}): Extension {
  const plugin = ViewPlugin.fromClass(
    class VimPlugin implements PluginValue {
      readonly engine: VimEngine;

      constructor(private readonly view: EditorView) {
        this.engine = new VimEngine(view, config);
        controllerMap.set(view, this.engine);
      }

      destroy(): void {
        this.engine.destroy();
        controllerMap.delete(this.view);
      }
    },
  );

  const extensions: Extension[] = [
    vimInitConfigFacet.of({ options: config.options }),
    vimStateField,
    undoTree,
    pastEnd,
    vimDecorations,
    vimBaseTheme,
    plugin,
    EditorView.domEventHandlers({
      // The browser's own undo and redo, from its menu.
      beforeinput(event, view) {
        const kind = { historyUndo: 'u', historyRedo: 'redo' }[event.inputType] as 'u' | 'redo' | undefined;
        if (!kind) return false;
        controllerMap.get(view)?.undoOrRedo(kind);
        return true;
      },
    }),
  ];

  return extensions;
}

// Public type & utility exports
export type {
  PromptHistories,
  RegisterContent,
  RegisterType,
  SaidByApp,
  VimAsyncPutRequest,
  VimClipboardRequest,
  VimController,
  VimExtensionConfig,
  VimMode,
  VimOptions,
  VimViewportHooks,
  VimStateSnapshot,
  VisualState,
} from './types';

export { RegisterBank } from './registers';
export { mapCommandNamed, MappingRegistry, sameKey, type MapCommand, type MapMode } from './mappings';
export { namedKey } from './keyNames';
export { APP_OWNED_KEY, chordChar, isKeyName, tokenizeKeys, keyFromKeyboardEvent, modifiedNamedKey } from './keyNotation';
export { DEFAULT_VIM_OPTIONS, whichwrapOf, withFlags } from './options';
export { readNumber } from './exprFunctions';
export {
  vimStateField,
  vimStateEffect,
  vimTransactionAnnotation,
  insertLike,
  passing,
  createEmptyPending,
  type VimEngineState,
  type VimPatch,
} from './state';
export { recordMacroKeys } from './macros';
export { placeThrough } from './marks';
export { askOn } from './exConfirm';
export { finishOneShot } from './insertExit';
export { confirmThrough, insertCaret, insertionThrough, lineAfter } from './outsideEdit';
export { insertRegister } from './insertText';
export { resumeInsertion } from './insertSession';
export { undoTree } from './undoTree';
export { desiredColumn, keptCol, sameColumn } from './motions';
export { getVisualBounds } from './visual';
export { replaceSelection, selectedText } from './visualOperators';
export { blockColumns, blockRows, selectionSize } from './visualArea';
export { makeIndent } from './formatters';
export { charEndAt, colFromDisplayCol, displayColOf, lastCharStart, prevCharPos } from './unicode';
