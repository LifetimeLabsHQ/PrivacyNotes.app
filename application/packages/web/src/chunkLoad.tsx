import { Component, lazy, Suspense, useEffect, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';

/**
 * Code split into chunks that load on first use, and what happens when one
 * fails to load. Vite raises `vite:preloadError` for a failed chunk, almost
 * always because the tab outlived a deploy and asks for a chunk hash the CDN
 * no longer has; one reload per tab session fetches the new entry bundle.
 */

const RELOADED_KEY = 'pn:reloaded-for-preload-error';
let prefetches = 0;

/**
 * `vite:preloadError` handler: reloads once per tab session; a second failure
 * falls through to the caller. Never offline (`pn:chunk-offline` says why),
 * never for a prefetch, and never during `loadChunkNoReload` (reports its own).
 */
export function onPreloadError(event: Event): void {
  if (prefetches > 0) return;
  if (!navigator.onLine) {
    window.dispatchEvent(new Event('pn:chunk-offline'));
    return;
  }
  try {
    if (sessionStorage.getItem(RELOADED_KEY) === '1') return;
    sessionStorage.setItem(RELOADED_KEY, '1');
  } catch {
    // Storage unavailable (strict privacy mode): skip reload so we cannot loop.
    return;
  }
  event.preventDefault();
  window.location.reload();
}

/** Fetch a chunk ahead of need, so it works offline later. */
export function prefetchChunk<T>(load: () => Promise<T>): Promise<T | null> {
  prefetches++;
  return load().catch(() => null).finally(() => { prefetches--; });
}

// Cold calls may land after the user has gone offline. Wait for a
// connection without keeping work alive after the owning view closes.
export function prefetchWhenOnline(load: () => Promise<unknown>, delay: number) {
  const prepare = () => prefetchChunk(load);
  const timer = window.setTimeout(() => {
    if (navigator.onLine) prepare();
    else window.addEventListener('online', prepare, { once: true });
  }, delay);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('online', prepare);
  };
}

/**
 * Load a chunk mid-edit without reloading: holds the prefetch guard so
 * `onPreloadError` stands aside, dispatches `pn:chunk-failed`/`offline` on
 * chunk fetch errors, logs non-chunk bugs, and resolves null on failure.
 */
export async function loadChunkNoReload<T>(load: () => Promise<T>): Promise<T | null> {
  prefetches++;
  try {
    return await load();
  } catch (err) {
    if (isChunkLoadError(err)) {
      window.dispatchEvent(new Event(navigator.onLine ? 'pn:chunk-failed' : 'pn:chunk-offline'));
    } else {
      console.error(err);
    }
    return null;
  } finally {
    prefetches--;
  }
}

/** The error a dynamic import throws when its chunk cannot be fetched. */
export function isChunkLoadError(err: unknown): boolean {
  return err instanceof Error
    && /dynamically imported module|module script failed|unable to preload/i.test(err.message);
}

type RetryView = ComponentType<{ onRetry: () => void }>;

/**
 * A missing chunk can close its modal or show a retry action inside a pane.
 * Any other error is rethrown to the boundary
 * above: a bug in a component must not read as a missing chunk.
 */
class ChunkBoundary extends Component<{ onError: () => void; failure?: RetryView; children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override componentDidCatch(error: unknown) {
    if (isChunkLoadError(error)) this.props.onError();
  }

  override render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    if (!isChunkLoadError(error)) throw error;
    const Failure = this.props.failure;
    return Failure ? <Failure onRetry={() => this.setState({ error: null })} /> : null;
  }
}

/** A lazy component that loads again after a failed load: React keeps a
 *  failed lazy load for good, so a fresh one replaces it. */
function retryingLazy<P extends object>(load: () => Promise<ComponentType<P>>, inline = false) {
  // WebKit can replay a failed offline import after reconnecting without
  // fetching again. Retrying it must not reload the page over an open edit.
  let failedOffline = false;
  const make = () => lazy(async () => {
    // A pane with a retry button explains the offline failure itself.
    const quiet = failedOffline || (inline && typeof navigator !== 'undefined' && !navigator.onLine);
    if (quiet) prefetches++;
    try {
      return { default: await load() };
    } finally {
      if (quiet) prefetches--;
    }
  });
  let Inner = make();
  return {
    Inner: () => Inner,
    remake: (notify = false) => {
      if (typeof window !== 'undefined') {
        if (!inline && (notify || failedOffline)) {
          window.dispatchEvent(new Event(navigator.onLine ? 'pn:chunk-failed' : 'pn:chunk-offline'));
        }
        failedOffline ||= !navigator.onLine;
      }
      Inner = make();
    },
  };
}

/**
 * Code-split a modal; the null Suspense fallback shows it a frame later. Never
 * wrap a component that renders an editor this way: see the Markdown imports in
 * NotesView.tsx for the crash a Suspense boundary above TipTap causes. A failed
 * chunk closes the modal (`onClose`); the next open loads it again.
 */
export function lazyModal<P extends object>(
  load: () => Promise<ComponentType<P>>,
): ComponentType<P> {
  const lazyLoad = retryingLazy(load);
  return function LazyModal(props: P) {
    const Inner = lazyLoad.Inner();
    const failed = () => {
      lazyLoad.remake(true);
      (props as { onClose?: () => void }).onClose?.();
    };
    return (
      <ChunkBoundary onError={failed}>
        <Suspense fallback={null}>
          <Inner {...props} />
        </Suspense>
      </ChunkBoundary>
    );
  };
}

/**
 * A lazy-loaded part of a window that is already open. Its caller keeps its
 * own Suspense fallback. A missing part stays empty until the next mount
 * unless it fills the pane, where the caller can offer a retry in place.
 */
export function lazyPart<P extends object>(
  load: () => Promise<ComponentType<P>>,
  failure?: RetryView,
): ComponentType<P> {
  const lazyLoad = retryingLazy(load, !!failure);
  // Read the fresh lazy component below the boundary on each retry.
  function Part(props: P) {
    const Inner = lazyLoad.Inner();
    return <Inner {...props} />;
  }
  return function LazyPart(props: P) {
    return (
      <ChunkBoundary onError={lazyLoad.remake} failure={failure}>
        <Part {...props} />
      </ChunkBoundary>
    );
  };
}

/**
 * Code-split a boot route without React 19's 300ms Suspense fallback throttle.
 * When a Suspense fallback commits and a lazy chunk resolves within 300ms,
 * React delays revealing the tree until the throttle expires; rendering the
 * fallback directly while pending paints on the first frame the module lands.
 */
export function createBootRoute<P extends object>(
  load: () => Promise<ComponentType<P>>,
) {
  let Loaded: ComponentType<P> | null = null;
  let loadError: unknown = null;
  let pending: Promise<void> | null = null;
  let version = 0;
  const listeners = new Set<() => void>();

  const notify = () => {
    version++;
    for (const fn of listeners) fn();
  };

  const subscribe = (onChange: () => void) => {
    listeners.add(onChange);
    return () => { listeners.delete(onChange); };
  };
  const getSnapshot = () => version;

  const preload = (): Promise<void> => {
    if (Loaded) return Promise.resolve();
    if (!pending) {
      loadError = null;
      pending = load().then(
        (Comp) => {
          Loaded = Comp;
          pending = null;
          notify();
        },
        (err: unknown) => {
          loadError = err;
          pending = null;
          notify();
        },
      );
    }
    return pending;
  };

  function BootRouteView({ fallback, ...rest }: P & { fallback: ReactNode }) {
    useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    useEffect(() => {
      if (!Loaded && loadError === null) void preload();
    }, []);
    if (loadError !== null) throw loadError;
    if (!Loaded) return <>{fallback}</>;
    const Comp = Loaded;
    return <Comp {...(rest as unknown as P)} />;
  }

  return { preload, View: BootRouteView };
}
