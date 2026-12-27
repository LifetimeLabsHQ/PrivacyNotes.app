import type { Controls } from './widgetParts.ts';

type Mount = (ui: Controls) => void | (() => void);

// Code-split each widget's mount handler so pages only fetch and mount widgets visitors open.
const loaders = import.meta.glob<Mount>('./widgets/*.ts', { import: 'mount' });

async function hydrate(example: HTMLElement) {
  if (example.dataset.mounted) return;
  example.dataset.mounted = '1';
  const load = loaders[`./widgets/${example.dataset.widget}.ts`];
  if (!load) return;
  const mount = await load();
  const original = example.querySelector<HTMLElement>('.ex-window')!;
  const initial = original.cloneNode(true) as HTMLElement;
  function start(root: HTMLElement) {
    const dispose = mount({
      root,
      action: root.querySelector('.ex-action')!,
      status: root.querySelector('[role="status"]')!,
    });
    root.querySelector('.ex-reset')!.addEventListener('click', () => {
      dispose?.();
      const fresh = initial.cloneNode(true) as HTMLElement;
      root.replaceWith(fresh);
      start(fresh);
      fresh.querySelector<HTMLButtonElement>('.ex-reset')!.focus({ preventScroll: true });
    });
  }
  example.hidden = false;
  start(original);
}

const immediate: Promise<void>[] = [];

for (const example of document.querySelectorAll<HTMLElement>('[data-widget]')) {
  const disclosure = example.closest('details');
  if (disclosure && !disclosure.open) {
    disclosure.addEventListener('toggle', () => {
      if (disclosure.open) void hydrate(example);
    });
  } else {
    immediate.push(hydrate(example));
  }
}

await Promise.all(immediate);
