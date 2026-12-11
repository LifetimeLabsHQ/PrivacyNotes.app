/**
 * The fill script. The background injects it only when the person chooses Fill
 * or presses the login key; no page can load it. It runs in the isolated world
 * and exposes `probe` and `fill`; a fill is taken only for the run just probed.
 */
import { browser } from 'wxt/browser';
import { fill, fillIdentity, fillNewPassword, probe, probeIdentity } from '../src/fill/engine';
import type { FillApi, FillIdentityProbeMessage, FillProbeMessage, FrameReport, IdentityProbeReport } from '../src/fill/types';

export default defineUnlistedScript(() => {
  const scope = globalThis as { __pnFill?: FillApi };
  if (scope.__pnFill) return;
  const open = new Set<string>();
  const track = (runId: string): void => {
    if (open.size >= 4) open.delete(open.values().next().value!);
    open.add(runId);
  };
  scope.__pnFill = {
    probe(runId) {
      track(runId);
      let report: FrameReport | null = null;
      try {
        report = probe(document);
      } catch {
        report = null;
      }
      // Always an answer, so the background does not wait for this frame.
      const message: FillProbeMessage = { type: 'fillProbe', runId, report };
      void browser.runtime.sendMessage(message).catch(() => undefined);
      return true;
    },
    async fill(request) {
      if (!request.runId || !open.has(request.runId)) return { filled: [], waiting: false };
      open.clear();
      try {
        return await fill(document, request);
      } catch {
        return { filled: [], waiting: false };
      }
    },
    async fillNewPassword(request) {
      try {
        return await fillNewPassword(document, request);
      } catch {
        return { filled: [], waiting: false };
      }
    },
    probeIdentity(runId) {
      track(runId);
      let report: IdentityProbeReport | null = null;
      try {
        report = probeIdentity(document);
      } catch {
        report = null;
      }
      const message: FillIdentityProbeMessage = { type: 'fillIdentityProbe', runId, report };
      void browser.runtime.sendMessage(message).catch(() => undefined);
      return true;
    },
    async fillIdentity(request) {
      if (!request.runId || !open.has(request.runId)) return { filled: 0 };
      open.clear();
      try {
        return await fillIdentity(document, request);
      } catch {
        return { filled: 0 };
      }
    },
  };
});
