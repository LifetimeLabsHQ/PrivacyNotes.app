/**
 * Files the OS asked the desktop app to open, drained from inside the
 * authenticated shell: on a cold start the path arrives long before the auth
 * gate and app lock clear, so the native side queues it (also when running).
 */
import { useEffect, useRef } from 'react';
import { detectPlatform } from '../devices';
import { closeLocalFile, openMediaViewer } from '../mediaRefs';
import { FILE_SIZE_LIMIT_WHOLE } from '../attachmentLimits';
import type { ImporterId } from '../import/types';
import type { AssocKind } from './defaultApp';
import { desktopName, openPath, readDesktopBytes } from './fileAccess';
import { isSupportedFile, readOpenedFile } from './adapter';
import type { OpenedMarkdownFile } from './types';

type Transfer = ImporterId | 'backup';
type ViewerKind = Exclude<AssocKind, 'markdown' | 'text'>;

// Keep the native handoff bounded even for viewers that display only the head.
const VIEWERS: Record<ViewerKind, { mime: string; transfer?: Transfer }> = {
  pdf: { mime: 'application/pdf' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  odt: { mime: 'application/vnd.oasis.opendocument.text' },
  rtf: { mime: 'application/rtf' },
  eml: { mime: 'message/rfc822' },
  csv: { mime: 'text/csv' },
  tsv: { mime: 'text/tab-separated-values' },
  log: { mime: 'text/x-log' },
  json: { mime: 'application/json' },
  yaml: { mime: 'application/yaml' },
  xml: { mime: 'application/xml' },
  excalidraw: { mime: 'application/vnd.excalidraw+json', transfer: 'excalidraw' },
  canvas: { mime: 'application/x-json-canvas', transfer: 'obsidian-canvas' },
  ics: { mime: 'text/calendar', transfer: 'google-calendar' },
  vcf: { mime: 'text/vcard', transfer: 'vcard' },
  pnbackup: { mime: 'application/x-privacynotes-backup', transfer: 'backup' },
  pnbackupz: { mime: 'application/x-privacynotes-backupz', transfer: 'backup' },
};

async function readPreview(path: string) {
  const name = desktopName(path);
  const ext = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase();
  const kind = ext === 'yml' ? 'yaml' : ext;
  if (!kind || !Object.hasOwn(VIEWERS, kind)) throw new Error('Unsupported file type');
  const { mime, transfer } = VIEWERS[kind as ViewerKind];
  let max = 8 * 1024 * 1024;
  if (kind === 'pdf' || transfer === 'backup') max = FILE_SIZE_LIMIT_WHOLE;
  else if (kind === 'docx' || kind === 'odt' || kind === 'rtf') {
    const { RTF_READ_MAX_BYTES, DOC_VIEW_MAX_BYTES } = await import('../docExtract');
    max = kind === 'rtf' ? RTF_READ_MAX_BYTES : DOC_VIEW_MAX_BYTES;
  } else if (kind === 'canvas' || kind === 'excalidraw') max = 20 * 1024 * 1024;
  const bytes = await readDesktopBytes(path, max);
  return { localFile: new File([bytes], name, { type: mime }), transfer };
}

export function usePendingFileOpens(
  /** `launched` is true when the file is what started the app: the queue was
   *  already waiting the first time the shell drained it. */
  onOpen: (file: OpenedMarkdownFile, launched: boolean) => void,
  /** A queued file we could not open. The user double-clicked and the window
   *  came forward, so saying nothing looks like the app simply ignored them.
   *  `err` is what the read threw, for `openFailedText` to name the reason. */
  onError: (err: unknown) => void,
  onTransfer: (file: File, target: Transfer) => void,
) {
  // The listener lives for the shell's lifetime. Its callbacks change on render.
  const callbacks = useRef({ onOpen, onError, onTransfer });
  callbacks.current = { onOpen, onError, onTransfer };

  useEffect(() => {
    if (detectPlatform() !== 'desktop') return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    /** Serialises drains. The native side hands the queue over destructively,
     *  so two overlapping drains can never see the same path - but they can
     *  each open a different one, and the loser would replace the file the user
     *  is already looking at. */
    let queue: Promise<void> = Promise.resolve();

    async function openNext(launched: boolean) {
      const { invoke } = await import('@tauri-apps/api/core');
      const paths = await invoke<string[]>('take_pending_opens');
      // Only the last one: opening five editors at once from a multi-select is
      // not what anyone means by double-clicking a file, and the list pane can
      // only show one open file anyway.
      const path = paths[paths.length - 1];
      // A start with no file puts the workspace window back, in case the last
      // session quit inside a file window (fileWindow.ts).
      const editable = path && isSupportedFile(path);
      if (!editable && launched) void import('./fileWindow').then((m) => m.settleWindowAtStart());
      if (!path || cancelled) return;
      if (!editable) {
        const { localFile, transfer } = await readPreview(path);
        if (cancelled) return;
        if (transfer) {
          closeLocalFile();
          callbacks.current.onTransfer(localFile, transfer);
        } else {
          openMediaViewer({
            items: [{ src: '', name: localFile.name, mime: localFile.type, localFile }],
            index: 0,
          });
        }
        return;
      }
      const ref = await openPath(path);
      if (cancelled) return;
      // `openPath` only declines off desktop, which the guard above has already
      // ruled out, so a null here is a path that did not become a file.
      if (!ref) { callbacks.current.onError(undefined); return; }
      const opened = await readOpenedFile(ref);
      if (cancelled) return;
      closeLocalFile();
      callbacks.current.onOpen(opened, launched);
    }

    function drain(launched = false): Promise<void> {
      queue = queue.then(async () => {
        if (cancelled) return;
        try {
          await openNext(launched);
        } catch (err) {
          // An unreadable file, a path that moved between the double click and
          // this drain, a permission the OS withheld. All of them end with the
          // user staring at an app that came forward and did nothing, which is
          // the one outcome worth interrupting them about.
          if (!cancelled) callbacks.current.onError(err);
        }
      });
      return queue;
    }

    void (async () => {
      const { listen } = await import('@tauri-apps/api/event');
      const stop = await listen('markdown-open-pending', () => void drain());
      // Unmounting while `listen` was still resolving means the cleanup below
      // has already run and will never see this handle, so drop it here rather
      // than leave a listener behind for the rest of the session.
      if (cancelled) { stop(); return; }
      unlisten = stop;
      await drain(true);
    })();

    return () => { cancelled = true; unlisten?.(); };
    // Mount-only: the drain takes no inputs, and re-running would register a
    // second listener on every render. The callbacks stay current through the
    // refs above rather than through the dependency list.
  }, []);
}
