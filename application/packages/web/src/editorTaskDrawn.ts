import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

/**
 * A task item skips layout until the browser decides at its next frame that
 * it is on screen (`content-visibility: auto` in editor-lists.css). The tasks
 * around the caret and inside a selection carry a class that draws them now.
 */
export function taskDrawnPlugin(taskItemName: string): Plugin {
  return new Plugin({
    key: new PluginKey('taskCaretDrawn'),
    props: {
      // A decoration, never a classList change on the item: ProseMirror
      // redraws an item whose attributes change under it, and the redraw
      // re-ran the change without end, freezing the tab.
      decorations: (state) => {
        const { $head, from, to, empty } = state.selection;
        const decorations: Decoration[] = [];
        // A key typed right after Enter made a task reached it before it was
        // drawn, and the browser put the words into the next drawn block.
        for (let depth = $head.depth; depth > 0; depth--) {
          const node = $head.node(depth);
          if (node.type.name !== taskItemName) continue;
          const pos = $head.before(depth);
          decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'pn-task-caret' }));
        }
        // iOS WebKit left a task made inside a selection blank once the
        // selection went away; the class leaving makes it look again.
        if (!empty) {
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (node.type.name === taskItemName) {
              decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'pn-task-in-selection' }));
            }
            return !node.isTextblock;
          });
        }
        // Null when no task is marked, so the view skips this plugin.
        return decorations.length ? DecorationSet.create(state.doc, decorations) : null;
      },
    },
  });
}
