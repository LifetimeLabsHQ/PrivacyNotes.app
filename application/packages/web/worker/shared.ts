import type { ClipEnv } from '../clipFetchRoute';

export interface Env extends ClipEnv {
  ASSETS: Fetcher;
  /**
   * Aggregate campaign counter. Server-side by requirement: the privacy
   * policy says no client-side code runs for analytics, so every count must
   * fall out of the request itself. Never add an in-page beacon.
   */
  CAMPAIGNS?: AnalyticsEngineDataset;
  /** A GitHub token that can only read public data, for the live counts on
   *  /themes. Absent, the page keeps the counts it was built with. */
  GITHUB_TOKEN?: string;
}

/** Minimal shape of the Analytics Engine binding (no extra types package). */
interface AnalyticsEngineDataset {
  writeDataPoint(event: {
    indexes?: string[];
    blobs?: string[];
    doubles?: number[];
  }): void;
}

/**
 * The rest of the Cloudflare runtime this file uses, typed by hand for the
 * same reason. Each shape is only the subset called here, so the Worker type
 * check (tsconfig.worker.json) reports a call outside it instead of letting
 * it reach the edge unchecked.
 */
interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

/** The module Worker contract: the runtime calls `fetch` for every request. */
export interface ExportedHandler<E> {
  fetch?(request: Request, env: E, ctx: ExecutionContext): Response | Promise<Response>;
}

/**
 * Work that must outlive the response. The runtime cancels a promise that is
 * still running when the response is done, so an edge-cache write that is not
 * handed to `waitUntil` never lands and every request is a miss.
 */
export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

interface RewriterElement {
  append(content: string, options?: { html?: boolean }): RewriterElement;
  getAttribute(name: string): string | null;
  remove(): RewriterElement;
  setAttribute(name: string, value: string): RewriterElement;
  setInnerContent(content: string): RewriterElement;
}

declare global {
  interface CacheStorage {
    /** The zone's edge cache, which both image proxies read and write. */
    readonly default: Cache;
  }
  interface RequestInit {
    /** Cloudflare's cache controls for a subrequest the Worker makes. */
    cf?: { cacheTtl?: number; cacheEverything?: boolean };
  }
  class HTMLRewriter {
    on(
      selector: string,
      handlers: { element?(element: RewriterElement): void | Promise<void> },
    ): HTMLRewriter;
    transform(response: Response): Response;
  }
}

// One Worker serves every hostname of the zone: the apex (marketing), use.
// (the app), try. (the demo) and pay. (the card checkout only). The Worker
// cannot import app code, so these mirror src/hosts.ts by hand; keep them in
// sync.
export const APEX_HOST = 'privacynotes.app';
export const DEMO_HOST = 'try.privacynotes.app';
export const APEX_ORIGIN = 'https://privacynotes.app';

export const LOCALE_SLUGS = new Set([
  '/en',
  '/de',
  '/fr',
  '/it',
  '/es',
  '/nl',
  '/pl',
  '/pt',
  '/br',
  '/ja',
  '/ko',
  '/cn',
  '/tw',
  '/ca',
  '/cs',
  '/tr',
  '/sv',
  '/ar',
  '/uk',
  '/ru',
  '/th',
  '/sk',
]);

/**
 * A redirect target with an empty fragment of its own. Without one, the
 * browser carries the old fragment, where an auth server puts its tokens,
 * over to the page that loads a payment script or to another site. Other
 * redirects keep the inherited fragment, so a link's anchor survives the hop.
 */
export const withEmptyFragment = (target: string): string => `${target}#`;
