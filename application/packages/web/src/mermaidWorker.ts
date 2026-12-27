import { register, render } from 'pele/core';
import er from 'pele/diagrams/er';
import flowchart from 'pele/diagrams/flowchart';
import sequence from 'pele/diagrams/sequence';

register(flowchart, sequence, er);

// Bound layout and the decoded image independently. Even a short chain can
// produce a very tall SVG.
self.onmessage = (event: MessageEvent<unknown>) => {
  // The dedicated worker receives text over its private port, with an empty origin.
  if (event.origin !== '' || typeof event.data !== 'string') return;
  try {
    const { svg, width, height } = render(event.data, {
      links: false, images: false, maxEdges: 150, outputLimit: 512_000,
    });
    self.postMessage(width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 16_000_000
      ? svg : null);
  } catch {
    // Parse errors can contain note text.
    self.postMessage(null);
  }
};
