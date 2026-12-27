/**
 * The fill script. The background injects it only when the person chooses Fill
 * or presses the login key; no page can load it. It runs in the isolated world
 * and exposes `probe` and `fill`; a fill is taken only for the run just probed.
 */
import { browser } from 'wxt/browser';
import { destinationReport, fill, fillCard, fillIdentity, fillNewPassword, fillText, frameLayout, probe, probeCard, probeIdentity } from '../src/fill/engine';
import type { FillApi, FillCardProbeMessage, FillIdentityProbeMessage, FillProbeMessage } from '../src/fill/types';

export default defineUnlistedScript(() => {
  const scope = globalThis as { __pnFill?: FillApi };
  if (scope.__pnFill) return;
  const open = new Set<string>();
  const isHttpFrame = (): boolean => {
    const proto = globalThis.location?.protocol;
    return proto === undefined || proto === 'http:' || proto === 'https:';
  };
  const track = (runId: string): void => {
    if (open.size >= 4) open.delete(open.values().next().value!);
    open.add(runId);
  };

  function runProbe<M extends FillProbeMessage | FillIdentityProbeMessage | FillCardProbeMessage>(
    runId: string, type: M['type'], read: (doc: Document) => M['report'],
  ): boolean {
    track(runId);
    let report: M['report'] = null;
    if (isHttpFrame()) {
      try {
        report = read(document);
      } catch {
        report = null;
      }
    }
    // Always an answer, so the background does not wait for this frame.
    void browser.runtime.sendMessage({ type, runId, report }).catch(() => undefined);
    return true;
  }

  async function runFill<Request extends { runId: string }, Result>(
    request: Request, write: (doc: Document, request: Request) => Promise<Result>, fallback: Result,
  ): Promise<Result> {
    if (!isHttpFrame() || !request.runId || !open.has(request.runId)) return fallback;
    open.clear();
    try {
      return await write(document, request);
    } catch {
      return fallback;
    }
  }

  scope.__pnFill = {
    frameLayout: () => (isHttpFrame() ? frameLayout(window) : null),
    destinations(runId, mode, targetId) {
      return isHttpFrame() && open.has(runId) ? destinationReport(document, mode, targetId) : null;
    },
    probe: (runId) => runProbe<FillProbeMessage>(runId, 'fillProbe', probe),
    fill: (request) => runFill(request, fill, { filled: [], waiting: false }),
    fillText: (request) => runFill(request, fillText, { filled: [], waiting: false }),
    fillNewPassword: (request) => runFill(request, fillNewPassword, { filled: [], waiting: false }),
    probeIdentity: (runId) => runProbe<FillIdentityProbeMessage>(runId, 'fillIdentityProbe', probeIdentity),
    fillIdentity: (request) => runFill(request, fillIdentity, { filled: 0 }),
    probeCard: (runId) => runProbe<FillCardProbeMessage>(runId, 'fillCardProbe', probeCard),
    fillCard: (request) => runFill(request, fillCard, { filled: 0 }),
  };
});
