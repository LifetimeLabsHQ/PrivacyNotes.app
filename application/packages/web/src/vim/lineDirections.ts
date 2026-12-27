import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';

// CodeMirror reads the computed direction for visual motion. Auto lets
// the browser resolve it again when the first strong character changes.
const autoDirection = Decoration.line({ attributes: { dir: 'auto' } });
function sourceDirections(view: EditorView) {
  const { doc } = view.state;
  const { from, to } = view.viewport;
  const start = doc.lineAt(from).number;
  const end = doc.lineAt(to).number;
  const lines = [];
  for (let i = start; i <= end; i++) lines.push(autoDirection.range(doc.line(i).from));
  return Decoration.set(lines);
}

const visibleLines = ViewPlugin.define((view) => ({
  decorations: sourceDirections(view),
  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged) this.decorations = sourceDirections(update.view);
  },
}), { decorations: (plugin) => plugin.decorations });

export const lineDirections = [EditorView.perLineTextDirection.of(true), visibleLines];
