import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

// ProseMirror replays Backspace while reading a native deletion. A TipTap
// command that declines the key can still dispatch an empty transaction,
// restoring the old DOM text and clearing WebView2's spelling markers.
// Run before the keymaps and let the actual edit through.
export const NativeDelete = Extension.create({
  name: 'nativeDelete',
  priority: 1100,
  addProseMirrorPlugins() {
    let replaying = false;
    return [new Plugin({
      key: new PluginKey('nativeDelete'),
      props: {
        handleKeyDown(_view, event) {
          if (event.key === 'Backspace' && !event.isTrusted) {
            replaying = true;
            queueMicrotask(() => { replaying = false; });
          }
          return false;
        },
      },
      filterTransaction(tr) {
        return !replaying || tr.docChanged || tr.selectionSet || tr.storedMarksSet ||
          tr.scrolledIntoView || !tr.isGeneric;
      },
    })];
  },
});
