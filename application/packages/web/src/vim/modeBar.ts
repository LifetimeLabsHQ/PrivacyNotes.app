import type { Extension } from '@codemirror/state';
import { EditorView, logException, showPanel, type Panel, type ViewUpdate } from '@codemirror/view';
import {
  chordChar,
  getVimController,
  selectionSize,
  type VimMode,
  type VimStateSnapshot,
  type VimController,
} from './engine/index';
import { promptField } from './promptField';
import { promptFields } from './promptFields';
import i18n from './vimLocale';
import { VIM_ERROR, VIM_INFO } from './messages';

const MODES: Partial<Record<VimMode, string>> = {
  insert: 'insert',
  replace: 'replace',
  visual: 'visual',
  'visual-line': 'visualLine',
  'visual-block': 'visualBlock',
};

/** Global macro recording state shared across all live mode bars. */
let globalRecordingReg: string | null = null;
let recordingView: EditorView | null = null;

export function setGlobalRecording(view: EditorView | null, reg: string | null): void {
  recordingView = reg ? view : null;
  globalRecordingReg = reg;
  redrawBars();
}

export function getRecordingView(): EditorView | null {
  return recordingView;
}

/** Editors a command switched away from (`:Formatted`): the prompt that ran it gives them no focus. */
const switchedAway = new WeakSet<EditorView>();
export function markSwitchedAway(view: EditorView): void {
  switchedAway.add(view);
}

/** Gives the keyboard back to an open prompt; false when there is none. */
export function focusPrompt(view: EditorView): boolean {
  const input = promptFields.get(view);
  if (input && input.ownerDocument.activeElement !== input) input.focus();
  return !!input;
}

const draws = new Set<() => void>();
const clears = new Set<() => void>();

/** Redraw every live mode bar (e.g. after recording starts/stops or wipe). */
export function redrawBars(): void {
  draws.forEach((draw) => draw());
}

/** Clear all live-region announcements, shown dialogs, and key slots across bars (E2EE wipe). */
export function clearBars(): void {
  globalRecordingReg = null;
  recordingView = null;
  clears.forEach((clear) => clear());
}

function createBar(view: EditorView): Panel {
  const dom = document.createElement('div');
  dom.className = 'cm-vim-panel pn-vim-mode-bar text-small';
  dom.dir = 'ltr';

  const status = document.createElement('span');
  status.setAttribute('role', 'status');

  const keys = document.createElement('span');
  keys.setAttribute('data-pn-vim-keys', '');
  keys.setAttribute('aria-hidden', 'true');
  keys.className = 'ms-auto';

  const said = document.createElement('span');
  said.setAttribute('aria-live', 'polite');
  said.className = 'sr-only';

  dom.append(status, keys, said);

  let promptWrap: HTMLElement | null = null;
  let promptPrefix: HTMLElement | null = null;
  let promptInput: HTMLInputElement | null = null;
  let showPromptLine: ReturnType<typeof promptField> | null = null;
  let msgWrap: HTMLElement | null = null;
  let lastAnnouncedMsg: { text: string; timestamp: number } | null = null;
  let promptKindShown: string | null = null;

  const removePrompt = () => {
    promptFields.delete(view);
    promptWrap?.remove();
    promptWrap = null;
    promptPrefix = null;
    promptInput = null;
    showPromptLine = null;
    promptKindShown = null;
  };

  const removeMsg = () => {
    lastAnnouncedMsg = null;
    msgWrap?.remove();
    msgWrap = null;
  };

  // A click beside the field leaves it the keyboard.
  dom.addEventListener('mousedown', (e) => {
    if (e.target !== promptInput && focusPrompt(view)) e.preventDefault();
  });

  const ensurePrompt = (prefixText: string, ariaLabel: string, confirmMode: boolean): HTMLInputElement => {
    const key = confirmMode ? 'confirm' : `prompt:${prefixText}`;
    if (promptWrap && promptInput && promptKindShown === key) {
      if (promptPrefix && promptPrefix.textContent !== prefixText) promptPrefix.textContent = prefixText;
      if (promptInput.getAttribute('aria-label') !== ariaLabel) promptInput.setAttribute('aria-label', ariaLabel);
      return promptInput;
    }
    removePrompt();
    const wrap = document.createElement('span');
    wrap.className = 'pn-vim-prompt';
    wrap.style.display = 'inline-flex';
    wrap.style.flex = '1';
    wrap.style.minWidth = '0';

    const pref = document.createElement('span');
    pref.textContent = prefixText;

    const input = document.createElement('input');
    input.type = 'text';
    input.setAttribute('aria-label', ariaLabel);
    input.style.border = 'none';
    input.style.outline = 'none';
    input.style.background = 'transparent';
    input.style.flex = '1';
    input.style.minWidth = '0';

    if (confirmMode) {
      input.readOnly = true;
      const answer = (ctrl: VimController, key: string) => {
        try {
          ctrl.handleKey(key);
        } catch (error) {
          logException(view.state, error);
        }
        if (!ctrl.getState().confirmActive) view.focus();
      };
      input.addEventListener('keydown', (e) => {
        const ctrl = getVimController(view);
        if (!ctrl) return;
        if (e.metaKey || e.altKey) return;
        if (e.ctrlKey) {
          const char = chordChar(e);
          if (char === 'c' || char === '[') {
            e.preventDefault();
            e.stopPropagation();
            answer(ctrl, '<Esc>');
          } else if (/^[ey]$/.test(char) && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            answer(ctrl, `<C-${char}>`);
          }
          return;
        }
        const k = e.key === 'Escape' ? '<Esc>' : e.key;
        if (/^(?:y|n|a|q|l|<Esc>)$/.test(k)) {
          e.preventDefault();
          e.stopPropagation();
          answer(ctrl, k);
          return;
        }
        if (e.key !== 'Tab' && !/^(?:Shift|Control|Alt|Meta)$/.test(e.key)) {
          e.preventDefault();
          e.stopPropagation();
        }
      });
    } else {
      showPromptLine = promptField(input, view, () => {
        if (!switchedAway.delete(view)) view.focus();
      });
    }

    wrap.append(pref, input);
    dom.prepend(wrap);
    promptWrap = wrap;
    promptPrefix = pref;
    promptInput = input;
    promptKindShown = key;
    promptFields.set(view, input);
    input.focus();
    return input;
  };

  const render = (snap: VimStateSnapshot) => {
    const recReg = snap.recordingReg ?? globalRecordingReg;
    const rec = recReg ? i18n.t('vim:recording', { name: recReg }) : '';
    const modeKey = snap.oneShotNormal && snap.mode === 'normal' ? 'insertOne' : MODES[snap.mode];

    if (snap.confirmActive) {
      removeMsg();
      const confirmPrompt = snap.prompt?.value ? `${snap.prompt.value} ` : 'replace (y/n/a/q/l/^E/^Y)? ';
      const input = ensurePrompt(confirmPrompt, confirmPrompt.trim(), true);
      if (document.activeElement !== input) input.focus();
      status.hidden = true;
      keys.textContent = '';
      said.replaceChildren();
      return;
    }

    if (snap.prompt) {
      removeMsg();
      const isCmd = snap.prompt.kind === 'ex' || snap.prompt.kind === 'expression';
      const label = i18n.t(isCmd ? 'common:palette.label' : 'common:actions.search');
      const input = ensurePrompt(snap.prompt.prefix, label, false);
      if (input === document.activeElement || input.value !== snap.prompt.value) showPromptLine?.(snap.prompt);
      status.hidden = true;
      keys.textContent = '';
      said.replaceChildren();
      return;
    }

    // A line drawn in the middle of a long macro takes the focus without having had
    // a key, and an edit from another device ends a question, so the focus goes back
    // to the text here. Not during the draw: that can run inside an update of the view.
    const focused = promptInput !== null && document.activeElement === promptInput && !switchedAway.has(view);
    removePrompt();
    if (focused) queueMicrotask(() => { if (dom.isConnected && document.activeElement === document.body) view.focus(); });

    if (snap.message) {
      const cls = snap.message.isError ? VIM_ERROR : VIM_INFO;
      if (!msgWrap) {
        msgWrap = document.createElement('div');
        msgWrap.setAttribute('aria-hidden', 'true');
        msgWrap.style.flex = '1';
        msgWrap.style.minWidth = '0';
        const inner = document.createElement('span');
        inner.className = 'cm-vim-message';
        inner.style.whiteSpace = 'pre';
        msgWrap.append(inner);
        dom.prepend(msgWrap);
      }
      msgWrap.className = cls;
      const inner = msgWrap.firstElementChild as HTMLElement;
      inner.textContent = snap.message.text;

      if (
        !lastAnnouncedMsg
        || lastAnnouncedMsg.text !== snap.message.text
        || lastAnnouncedMsg.timestamp !== snap.message.timestamp
      ) {
        lastAnnouncedMsg = { text: snap.message.text, timestamp: snap.message.timestamp };
        said.replaceChildren(snap.message.text);
      }
      status.hidden = true;
      if (status.textContent !== '') status.textContent = '';
    } else {
      removeMsg();
      said.replaceChildren();
      status.hidden = false;
      const statusText = [modeKey ? i18n.t(`vim:mode.${modeKey}`) : '', rec].filter(Boolean).join(' ');
      if (status.textContent !== statusText) status.textContent = statusText;
    }

    if (snap.mode === 'insert' || snap.mode === 'replace') {
      keys.textContent = '';
    } else {
      keys.textContent = snap.pendingKeys || snap.pendingMappingKeys || (snap.visual ? selectionSize(view.state.doc, snap.visual, snap.options.tabstop) : '');
    }
  };

  const draw = () => {
    const ctrl = getVimController(view);
    if (!ctrl) return;
    render(ctrl.getState());
  };

  const clear = () => {
    removePrompt();
    removeMsg();
    said.replaceChildren();
    keys.textContent = '';
    status.hidden = false;
    const ctrl = getVimController(view);
    const snap = ctrl?.getState();
    const modeKey = snap ? (snap.oneShotNormal && snap.mode === 'normal' ? 'insertOne' : MODES[snap.mode]) : undefined;
    status.textContent = modeKey ? i18n.t(`vim:mode.${modeKey}`) : '';
  };

  let unsub: (() => void) | null = null;
  let gone = false;
  const attach = () => {
    if (unsub || gone) return;
    const ctrl = getVimController(view);
    if (ctrl) {
      unsub = ctrl.subscribe((snap) => render(snap));
      render(ctrl.getState());
    }
  };

  draws.add(draw);
  clears.add(clear);
  attach();
  queueMicrotask(attach);

  const update = (u: ViewUpdate) => {
    if (!unsub) attach();
    if (u.selectionSet) draw();
  };

  const destroy = () => {
    gone = true;
    unsub?.();
    unsub = null;
    draws.delete(draw);
    clears.delete(clear);
    removePrompt();
    removeMsg();
  };

  return { dom, update, destroy };
}

/** The native CM6 Vim mode bar panel (spec 6.5, "Mode bar"). */
export function modeBar(): Extension {
  return [
    showPanel.of((view) => createBar(view)),
    // The text gives the focus on to an open prompt (after F6, or the find bar over it).
    EditorView.domEventHandlers({ focus: (_event, view) => { focusPrompt(view); return false; } }),
  ];
}
