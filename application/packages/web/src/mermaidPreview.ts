import i18n from './i18n';
import { raceBounded } from './raceBounded';

// One pending layout across all blocks. A new request cancels the old one
// so repeated taps cannot pile up workers on a phone.
let cancelPending: (() => void) | undefined;

export function addMermaidPreview(pre: HTMLElement, head: HTMLElement, buttonClass: string, source: () => string) {
  const button = document.createElement('button');
  button.type = 'button';
  // theme-ok: the code toolbar is dark in every theme
  button.className = `pn-mermaid-toggle ${buttonClass} px-2 bg-neutral-700/80 text-neutral-100 hover:bg-neutral-700`;
  button.textContent = i18n.t('trackers:config.preview');
  head.prepend(button);
  const panel = document.createElement('span');
  panel.contentEditable = 'false';
  panel.className = 'pn-mermaid-panel';
  panel.setAttribute('role', 'status');
  pre.append(panel);

  let cancel: (() => void) | undefined;
  function stop() {
    cancel?.();
    cancel = undefined;
    if (cancelPending === reset) cancelPending = undefined;
  }
  function reset() {
    stop();
    pre.classList.remove('pn-mermaid-preview');
    panel.replaceChildren();
    button.textContent = i18n.t('trackers:config.preview');
  }
  function failed(unavailable = false) {
    reset();
    panel.textContent = i18n.t(unavailable ? 'editor:codeBlock.diagramUnavailable' : 'editor:codeBlock.diagramFailed');
  }

  button.onclick = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    button.focus({ preventScroll: true });
    if (pre.classList.contains('pn-mermaid-preview')) return reset();
    const text = source();
    if (text.length > 16_384) return failed();
    cancelPending?.();
    pre.classList.add('pn-mermaid-preview');
    button.textContent = i18n.t('shell:clipper.sourceLabel');
    panel.textContent = i18n.t('common:state.loading');
    try {
      const worker = new Worker(new URL('./mermaidWorker.ts', import.meta.url), { type: 'module' });
      const result = new Promise<string | null | undefined>((resolve) => {
        cancel = () => { worker.terminate(); resolve(null); };
        worker.onerror = (error) => { error.preventDefault(); resolve(undefined); };
        worker.onmessage = ({ data }: MessageEvent<string | null>) => resolve(data);
      });
      const pending = cancel;
      cancelPending = reset;
      worker.postMessage(text);
      const { value } = await raceBounded(result, 4000, null);
      if (pending !== cancel) return;
      if (!value) return failed(value === undefined);
      stop();
      // Keep generated SVG in image mode, outside the editable DOM.
      const image = document.createElement('img');
      image.alt = i18n.t('editor:codeBlock.diagramAlt');
      image.draggable = false;
      image.onerror = () => { if (panel.contains(image)) failed(); };
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(value);
      panel.replaceChildren(image);
    } catch {
      failed(true);
    }
  };
  return {
    panel, reset,
    destroy() {
      reset();
      panel.remove();
      button.remove();
    },
  };
}
