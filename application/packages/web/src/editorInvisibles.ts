/**
 * Space builder for the invisible-characters overlay. The extension's
 * `marks: []` splits a link into one <a> per word; omitting `marks` resolves
 * them from the live doc, where captured ones go stale after AddMarkStep.
 */

import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, AllSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { changedRanges } from './changedRanges';
import {
  HardBreakNode,
  InvisibleCharacters,
  ParagraphNode,
  SpaceCharacter,
  type InvisibleCharacter,
  type InvisibleNode,
} from '@tiptap/extension-invisible-characters';

/** The extension's own widget factory, minus the `marks: []`. `key` and `side`
 *  are copied verbatim so decoration identity and ordering are unchanged. */
function spaceWidget(pos: number): Decoration {
  return Decoration.widget(
    pos,
    () => {
      const el = document.createElement('span');
      el.classList.add('tiptap-invisible-character');
      el.classList.add('tiptap-invisible-character--space');
      return el;
    },
    { key: 'space', side: 1000 },
  );
}

/** Mirrors InvisibleCharacter.createDecoration (its own textBetween walk is
 *  private), differing only in the widget it builds. */
class MarkPreservingSpaceCharacter extends SpaceCharacter {
  createDecoration(from: number, to: number, doc: PMNode, decorations: DecorationSet): DecorationSet {
    const widgets: Decoration[] = [];
    doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isText || !node.text) return;
      const offset = Math.max(from, pos) - pos;
      const text = node.text.slice(offset, to - pos);
      for (let i = 0; i < text.length; i++) {
        if (this.test(text[i]!)) widgets.push(spaceWidget(pos + offset + i));
      }
    });
    return widgets.length === 0 ? decorations : decorations.add(doc, widgets);
  }
}

/**
 * Paints pilcrows via a node decoration class (`pn-invis-p`, styled in
 * index.css) instead of upstream's widget, whose `contenteditable="false"`
 * span and separator `<br>` break multi-line drag selection in Chromium.
 */
class CssParagraphMarker extends ParagraphNode {
  createDecoration(from: number, to: number, doc: PMNode, decorations: DecorationSet): DecorationSet {
    let next = decorations;
    const toAdd: Decoration[] = [];
    doc.nodesBetween(from, to, (node, pos) => {
      if (!this.test(node)) return;
      const end = pos + node.nodeSize;
      const old = next.find(pos, end, (spec) => spec.key === this.type);
      if (old.length) next = next.remove(old);
      toAdd.push(Decoration.node(pos, end, { class: 'pn-invis-p' }, { key: this.type }));
    });
    return toAdd.length === 0 ? next : next.add(doc, toAdd);
  }
}

/**
 * The default builder list with our space and paragraph builders swapped in.
 * `builders` REPLACES the defaults, so the line-break builder is re-listed.
 * A fresh array per call: the plugin sorts it in place on every pass.
 */
export function invisibleCharacterBuilders(): (InvisibleCharacter | InvisibleNode)[] {
  return [new MarkPreservingSpaceCharacter(), new CssParagraphMarker(), new HardBreakNode()];
}

const lazyInvisiblesKey = new PluginKey<{ visible: boolean; decorations: DecorationSet | null }>(
  'invisibleCharacters',
);

/** The doc ranges this transaction touched, as the package's private
 *  getUpdatedRanges finds them; the whole doc for an attribute step. */
function updatedRanges(tr: Transaction): [number, number][] {
  return changedRanges(tr) ?? [[0, tr.doc.content.size]];
}

/**
 * InvisibleCharacters with lazy decorations: upstream builds every widget at
 * init even hidden (~600 ms at a few thousand blocks); this builds none while
 * hidden. `toggleInvisibleCharacters` and `storage.visibility()` read plugin
 * state by key, so both are re-pointed at ours.
 */
export const LazyInvisibleCharacters = InvisibleCharacters.extend({
  addProseMirrorPlugins() {
    const options = this.options;
    const buildBetween = (from: number, to: number, doc: PMNode, decorations: DecorationSet) =>
      [...options.builders]
        .sort((a, b) => (a.priority > b.priority ? 1 : -1))
        .reduce((set, builder) => builder.createDecoration(from, to, doc, set), decorations);
    const buildAll = (state: EditorState) => {
      const { $from, $to } = new AllSelection(state.doc);
      return buildBetween($from.pos, $to.pos, state.doc, DecorationSet.empty);
    };
    return [
      new Plugin({
        key: lazyInvisiblesKey,
        state: {
          init: (_config, state) => ({
            visible: options.visible,
            decorations: options.visible ? buildAll(state) : null,
          }),
          apply: (tr, pluginState, _old, currentState) => {
            const meta = tr.getMeta('setInvisibleCharactersVisible') as boolean | undefined;
            const visible = meta === undefined ? pluginState.visible : meta;
            if (!visible) return { visible, decorations: null };
            let decorations = pluginState.decorations;
            if (decorations === null) {
              decorations = buildAll(currentState);
            } else if (tr.docChanged) {
              decorations = updatedRanges(tr).reduce(
                (set, [from, to]) => buildBetween(from, to, currentState.doc, set),
                decorations.map(tr.mapping, tr.doc),
              );
            }
            return { visible, decorations };
          },
        },
        props: {
          decorations(state) {
            const ps = lazyInvisiblesKey.getState(state);
            return ps?.visible && ps.decorations ? ps.decorations : DecorationSet.empty;
          },
        },
      }),
    ];
  },
  onBeforeCreate() {
    this.storage.visibility = () => lazyInvisiblesKey.getState(this.editor.state)?.visible ?? false;
  },
  addCommands() {
    return {
      ...this.parent?.(),
      toggleInvisibleCharacters: () => ({ dispatch, tr, state }) => {
        const visibility = !(lazyInvisiblesKey.getState(state)?.visible ?? false);
        if (dispatch) tr.setMeta('setInvisibleCharactersVisible', visibility);
        return true;
      },
    };
  },
});
