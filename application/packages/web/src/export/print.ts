import { detectPlatform } from '../devices';
import type { LocalNote } from '../db';
import type { FolderDef } from '../folders';
import { readPageNumbers } from '../pageNumbers';
import { paginateDocumentForPrint, supportsPageMarginBoxes } from '../printPaginate';
import type { ImageStore, AttachmentStore } from './blobs';
import { type NoteExportColorSettings, prepareSingleNoteHtml } from './noteHtmlExport';

/**
 * Printing one note: the native bridges, else a hidden frame.
 */

declare global {
  interface Window {
    /** Installed by MainActivity.kt in the Android app; absent everywhere else. */
    __pnPrint?: { print: (html: string, jobName: string) => void };
  }
}

/**
 * Hand the document to the OS print UI in the native apps.
 *
 * Three of the four native webviews ignore JavaScript's `window.print()`: the
 * call returns without opening anything and without an error, so the iframe
 * path below printed nothing at all in the macOS, iOS and Android apps. Each
 * needs its own native route, and they are not reachable the same way:
 * macOS and iOS go through Rust (packages/desktop/src-tauri/src/print.rs),
 * while Android has no Rust route to take - wry's Android `print()` is an
 * empty stub - so it goes through the `__pnPrint` bridge in MainActivity.kt.
 * Either way the document handed over is the one built above, so a printout
 * looks the same everywhere.
 *
 * False means "print it yourself": the web build, and the Windows and Linux
 * apps, whose webviews do implement `window.print()` and are left on that path.
 */
type NativePrintPageNumbers = {
  placement: 'left' | 'center' | 'right';
  format: 'of' | 'number';
};

async function printViaOs(
  html: string,
  jobName: string,
  pageNumbers: NativePrintPageNumbers | null,
  pageBg: string | null,
): Promise<boolean> {
  if (detectPlatform() === 'web') return false;
  const android = window.__pnPrint;
  if (android) {
    android.print(html, jobName);
    return true;
  }
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('print_html', { html, jobName, pageNumbers, pageBg });
    return true;
  } catch {
    return false;
  }
}

/**
 * Print a single note (opens the print dialog → "Save as PDF").
 *
 * Renders the same standalone HTML document used by exportSingleHtml, then
 * either hands it to the OS (native Apple apps) or opens it in a hidden iframe
 * and triggers window.print(). The @media print CSS in buildNoteHtmlDocument
 * produces A4-friendly output either way.
 */
export async function printNote(
  note: LocalNote,
  imageStore?: ImageStore | null,
  folders: FolderDef[] = [],
  attachmentStore?: AttachmentStore | null,
  titleOnly = false,
  colorSettings?: NoteExportColorSettings,
): Promise<void> {
  const { html, pageBg: resolvedBg, localSettings } = await prepareSingleNoteHtml(
    note, imageStore, folders, attachmentStore, titleOnly, colorSettings,
  );

  const jobName = note.title.trim() || 'Untitled';
  const pnSetting = readPageNumbers(localSettings.pageNumbers);
  const nativePageNumbers: NativePrintPageNumbers | null =
    pnSetting.print && pnSetting.placement !== 'off'
      ? { placement: pnSetting.placement, format: pnSetting.format }
      : null;
  const pageBg = resolvedBg !== '#ffffff' ? resolvedBg : null;
  if (await printViaOs(html, jobName, nativePageNumbers, pageBg)) return;

  // Use a hidden iframe so the print dialog targets only the note,
  // not the app itself.
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.left = '-9999px';
  iframe.style.top = '-9999px';
  // Give the hidden print frame an A4 layout box rather than 0x0 so browsers
  // compute table, callout and copy-box widths cleanly before pagination.
  iframe.style.width = '794px';
  iframe.style.height = '1123px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentDocument ?? iframe.contentWindow?.document;
  if (!iframeDoc) {
    document.body.removeChild(iframe);
    return;
  }

  iframeDoc.open();
  iframeDoc.write(html);
  iframeDoc.close();

  // Wait for every <img> in the iframe to finish decoding (data-URI
  // favicons and inlined images need a decode pass before the print
  // dialog captures the page), then print.
  //
  // Run-once guard: print() fires either when images finish loading OR
  // from the safety timeout. Without the guard both paths fire, so the
  // print dialog reopens on its own right after the user dismisses the
  // first one. printed=true + clearing the timer makes print() happen
  // exactly once.
  let printed = false;
  let safetyTimer: ReturnType<typeof setTimeout> | undefined;
  const doPrint = () => {
    if (printed) return;
    printed = true;
    if (safetyTimer) clearTimeout(safetyTimer);
    // Firefox, Safari, WebKitGTK and Chromium < 131 strip CSS @page margin
    // boxes, so paginate the hidden print frame into A4 sheets with real
    // footer counters before printing. Chrome 131+ / Edge / Brave / WebView2
    // render @page { @bottom-* } natively and skip this path completely.
    if (nativePageNumbers && !supportsPageMarginBoxes()) {
      paginateDocumentForPrint(iframeDoc, pnSetting);
    }
    const triggerPrint = () => {
      // Chromium (Chrome, Edge, the Windows app's WebView2) names the "Save as
      // PDF" file after the TOP document's title, not the printed iframe's, so
      // every PDF came out as "PrivacyNotes.pdf" (#720). Lend the note title to
      // the app for the length of the print.
      const appTitle = document.title;
      document.title = jobName;
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        document.title = appTitle;
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      };
      iframe.contentWindow?.addEventListener('afterprint', cleanup, { once: true });
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        // Fallback cleanup when `afterprint` does not fire on an iframe; keep
        // the iframe alive long enough for non-blocking print dialogs to capture.
        setTimeout(cleanup, 60_000);
      }
    };
    // Let one frame settle so injected `@page` / sheet rules paint before
    // Chromium, Safari, or Firefox captures the iframe for Print Preview.
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => triggerPrint());
    } else {
      triggerPrint();
    }
  };

  const waitForImages = () => {
    const images = Array.from(iframeDoc!.querySelectorAll('img'));
    if (images.length === 0) { doPrint(); return; }
    // Wait for both load AND decode so Safari/WebKit has exact natural image
    // heights before fallback pagination measures sheet heights.
    const ready = images.map((img) => {
      const loaded = img.complete
        ? Promise.resolve()
        : new Promise<void>((res) => {
            img.addEventListener('load', () => res(), { once: true });
            img.addEventListener('error', () => res(), { once: true });
          });
      return loaded.then(() => (typeof img.decode === 'function' ? img.decode().catch(() => {}) : undefined));
    });
    // Safety timeout - don't block indefinitely on broken images.
    safetyTimer = setTimeout(doPrint, 3000);
    void Promise.all(ready).then(doPrint);
  };

  if (iframeDoc.readyState === 'complete') {
    waitForImages();
  } else {
    iframe.onload = () => waitForImages();
  }
}
