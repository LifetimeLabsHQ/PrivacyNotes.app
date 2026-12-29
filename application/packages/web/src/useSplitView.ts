import { useContext, useState } from 'react';
import { readSourcePreviewFirst, readSourcePreviewPref, useLineNumbersPref, writeSourcePreviewFirst, writeSourcePreviewPref } from './editorPrefs';
import { FormatBarContext } from './formatBarContext';
import { canSplitScreen, fitsSourcePreview, type SourcePreviewControls } from './sourcePreviewButtons';
import { useSteppedWidth } from './useElementSize';
import { useIsPhoneLayout } from './useIsMobile';

/**
 * Live preview and line numbers for every pane showing `MarkdownSourceEditor`
 * and `Editor`; one home so the panes cannot drift. Hiding the Live preview
 * toolbar item turns it off, so it never stays on with no button to close it.
 */
export function useSplitView({ pane, markdownShown, showMarkdown }: {
  /** The pane's scroller, measured for the 600 px fit. */
  pane: HTMLElement | null;
  /** The Markdown view is on screen and may take a preview. */
  markdownShown: boolean;
  /** Switches the pane to the Markdown view, for the formatted view's button. */
  showMarkdown: () => void;
}) {
  const { layout } = useContext(FormatBarContext);
  const phoneLayout = useIsPhoneLayout();
  const [on, setOn] = useState(readSourcePreviewPref);
  const [first, setFirst] = useState(readSourcePreviewFirst);
  const [paneWidth] = useSteppedWidth(pane, (w) => (fitsSourcePreview(w) ? 'wide' : 'narrow'));
  const fits = fitsSourcePreview(paneWidth);
  const setPref = (next: boolean) => {
    setOn(next);
    writeSourcePreviewPref(next);
  };
  // The button on every screen that can split; dimmed while the pane is too narrow.
  const screen = canSplitScreen() && !phoneLayout;
  const lineNumbersOn = useLineNumbersPref();
  return {
    split: markdownShown && on && fits && !layout.hidden.includes('splitView') && !phoneLayout,
    /** Which side the preview takes, remembered on this device as well. */
    first,
    lineNumbers: lineNumbersOn && !phoneLayout,
    /** The Markdown bar's Live preview and Swap sides buttons. */
    sourceControls: screen ? {
      on, fits,
      onToggle: () => setPref(!on),
      onSwap: () => { setFirst(!first); writeSourcePreviewFirst(!first); },
    } satisfies SourcePreviewControls : undefined,
    /** The formatted bar's Live preview button: opens the Markdown view with the preview on. */
    formattedControls: screen ? {
      on: false, fits,
      onToggle: () => { if (!on) setPref(true); showMarkdown(); },
    } satisfies SourcePreviewControls : undefined,
  };
}
