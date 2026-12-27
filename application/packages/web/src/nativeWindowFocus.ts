import { inNativeShell } from './appShell';

// A webview can skip DOM focus when its native window becomes active.
export function subscribeNativeWindowFocus(focus: () => void): (() => void) | undefined {
  if (!inNativeShell()) return undefined;
  let cancelled = false;
  const cleanups: Array<() => void> = [];
  const register = (promise: Promise<() => void>) => {
    void promise
      .then((unlisten) => {
        if (cancelled) unlisten();
        else cleanups.push(unlisten);
      })
      .catch(() => {});
  };
  register(
    import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
      getCurrentWindow().onFocusChanged(({ payload }) => {
        if (payload) focus();
      }),
    ),
  );
  register(
    import('@tauri-apps/api/event').then(({ listen }) =>
      listen<boolean>('pn-tray', (e) => {
        if (!e.payload) focus();
      }),
    ),
  );
  return () => {
    cancelled = true;
    for (const unlisten of cleanups.splice(0)) unlisten();
  };
}
