import { MATH_RENDER_OPTIONS, withinMathRenderBudget } from './mathRenderBudget';
import type { KatexOptions } from 'katex';
import type { NodeViewRendererProps } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { NodeView } from '@tiptap/pm/view';
import i18n from './i18n';
import { isImeComposing } from './imeComposing';

type KatexRender = (latex: string, element: HTMLElement, options?: KatexOptions) => void;
let katexRender: KatexRender | null = null;
let katexPromise: Promise<KatexRender> | null = null;

// Load KaTeX JS and CSS on first math node so notes without equations pay
// zero bytes on the boot path.
function loadKatex(): Promise<KatexRender> {
  if (!katexPromise) {
    katexPromise = Promise.all([
      import('katex'),
      import('katex/dist/katex.min.css'),
    ]).then(([mod]) => {
      katexRender = mod.default.render;
      return katexRender;
    });
  }
  return katexPromise;
}

type MathViews = Set<(editable: boolean) => void>;

// Silent setEditable calls still update the ProseMirror view. A lock can
// come and go before blur, so the open draft must close synchronously.
export function mathEditability(views: MathViews) {
  return new Plugin({
    key: new PluginKey('mathEditability'),
    view(view) {
      let editable = view.editable;
      return {
        update(current) {
          if (current.editable === editable) return;
          editable = current.editable;
          for (const sync of views) sync(editable);
        },
      };
    },
  });
}

/**
 * Math node view: KaTeX output that swaps to its LaTeX source in place. It stays
 * a NODE: as text, prosemirror-markdown's `esc` doubles every backslash per save.
 * Commit on blur turns it back: no keystroke ever completes the `$$...$$` rule.
 */
export function mathNodeView(views: MathViews, config: { block: boolean; katexOptions?: KatexOptions }) {
  const { block, katexOptions } = config;

  return ({ node, getPos, editor }: NodeViewRendererProps): NodeView => {
    let current = node;
    let editing = false;

    const dom = document.createElement(block ? 'div' : 'span');
    dom.className = 'tiptap-mathematics-render';
    if (editor.isEditable) dom.classList.add('tiptap-mathematics-render--editable');
    dom.dataset['type'] = block ? 'block-math' : 'inline-math';

    // KaTeX replaces the whole content of its target, so it gets a child of
    // its own rather than the wrapper - the source input is the wrapper's
    // other child and has to survive every re-render.
    const rendered = document.createElement(block ? 'div' : 'span');
    rendered.classList.add('pn-math-rendered');
    if (block) rendered.classList.add('block-math-inner');

    const input = document.createElement('textarea');
    input.className = 'pn-math-source';
    input.dir = 'ltr';
    input.rows = 1;
    input.spellcheck = false;
    input.setAttribute('aria-label', i18n.t('editor:math.sourceLabel'));
    input.style.display = 'none';

    dom.appendChild(rendered);
    dom.appendChild(input);

    let destroyed = false;
    let latestLatex = '';

    function renderLatex(latex: string): void {
      latestLatex = latex;
      if (!withinMathRenderBudget(latex)) {
        rendered.textContent = latex;
        dom.classList.add('math-error');
        return;
      }
      if (!katexRender) {
        rendered.textContent = latex;
        dom.classList.remove('math-error');
        void loadKatex().then(
          () => {
            if (!destroyed && latestLatex === latex) renderLatex(latex);
          },
          () => {},
        );
        return;
      }
      try {
        katexRender(latex, rendered, { ...katexOptions, ...MATH_RENDER_OPTIONS });
        dom.classList.remove('math-error');
      } catch {
        rendered.textContent = latex;
        dom.classList.add('math-error');
      }
    }

    function paint(): void {
      const latex = (current.attrs['latex'] as string) ?? '';
      dom.setAttribute('data-latex', latex);
      renderLatex(latex);
    }

    function sizeInput(): void {
      input.style.height = 'auto';
      input.style.height = `${Math.max(32, input.scrollHeight)}px`;
    }

    function open(): void {
      if (editing || !editor.isEditable) return;
      editing = true;
      dom.classList.add('pn-math-editing');
      input.value = (current.attrs['latex'] as string) ?? '';
      input.style.display = 'block';
      sizeInput();
      input.focus();
      input.select();
    }

    /**
     * `focusEditor` is false on blur: the blur already moved the caret
     * somewhere the user chose, and pulling focus back would undo that.
     */
    function close(commit: boolean, focusEditor: boolean): void {
      if (!editing) return;
      editing = false;
      dom.classList.remove('pn-math-editing');
      input.style.display = 'none';
      paint();
      if (!editor.isEditable) {
        input.value = '';
        return;
      }
      const pos = getPos();
      const latex = input.value.trim();
      if (!commit || pos == null || latex === ((current.attrs['latex'] as string) ?? '')) {
        if (focusEditor) editor.commands.focus();
        return;
      }
      const chain = editor.chain();
      if (focusEditor) chain.focus();
      chain
        .command(({ tr }) => {
          const target = tr.doc.nodeAt(pos);
          if (!target || target.type !== current.type) return false;
          // An emptied source deletes the formula. The alternative is an
          // empty node that renders as nothing and cannot be clicked again.
          if (latex) tr.setNodeMarkup(pos, undefined, { ...target.attrs, latex });
          else tr.delete(pos, pos + target.nodeSize);
          return true;
        })
        .run();
    }

    // mousedown rather than click, so ProseMirror never makes a node
    // selection we would immediately have to fight for focus.
    const onMouseDown: EventListener = (event) => {
      if (editing) return;
      event.preventDefault();
      open();
    };
    const onKeyDown: EventListener = (event) => {
      // Every key typed here belongs to the source line, so none of them
      // reach the window-level shortcuts. Escape is the one that bites: it
      // closes the open note from anywhere, text fields included, so an
      // Escape meant to discard a formula edit closed the note instead.
      event.stopPropagation();
      const key = event as KeyboardEvent;
      if (isImeComposing(key)) return;
      if (key.key === 'Escape') {
        event.preventDefault();
        close(false, true);
        return;
      }
      if (key.key === 'Enter' && !key.shiftKey) {
        event.preventDefault();
        close(true, true);
      }
    };
    const onBlur: EventListener = () => close(true, false);
    const onInput: EventListener = () => {
      sizeInput();
      renderLatex(input.value);
    };

    const syncEditable = (editable: boolean) => {
      dom.classList.toggle('tiptap-mathematics-render--editable', editable);
      if (!editable) close(false, false);
    };
    views.add(syncEditable);
    dom.addEventListener('mousedown', onMouseDown);
    input.addEventListener('keydown', onKeyDown);
    input.addEventListener('input', onInput);
    input.addEventListener('blur', onBlur);
    paint();

    return {
      dom,
      update(updated) {
        if (updated.type !== current.type) return false;
        current = updated;
        if (!editing) paint();
        return true;
      },
      // The node is an atom with no editable content, and while the source
      // input is open every keystroke belongs to it.
      stopEvent: () => true,
      ignoreMutation: () => true,
      destroy() {
        destroyed = true;
        views.delete(syncEditable);
        dom.removeEventListener('mousedown', onMouseDown);
        input.removeEventListener('keydown', onKeyDown);
        input.removeEventListener('input', onInput);
        input.removeEventListener('blur', onBlur);
      },
    };
  };
}
