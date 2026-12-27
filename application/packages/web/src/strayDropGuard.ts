/**
 * Cancels a file drop no target claimed: the webview would navigate to the
 * file and replace the app. The editor and Markdown file pane claim theirs
 * with `preventDefault()`. The desktop app needs this: `dragDropEnabled` is off.
 */
function cancelUnclaimedFileDrop(e: DragEvent): void {
  if (e.defaultPrevented) return;
  if (!e.dataTransfer?.types.includes('Files')) return;
  if (e.type === 'dragover') e.dataTransfer.dropEffect = 'none';
  e.preventDefault();
}

/**
 * WebKitGTK hands a file-manager drop to the page with no file, only a link
 * whose text is the file's `file://` address. Left alone, the editor pastes
 * that local path into the note. Capture phase, so it wins wherever it lands.
 */
function cancelFileLinkDrop(e: DragEvent): void {
  const dt = e.dataTransfer;
  if (!dt || dt.types.includes('Files') || !dt.types.includes('text/uri-list')) return;
  const html = dt.getData('text/html');
  const text = html
    ? new DOMParser().parseFromString(html, 'text/html').body.textContent ?? ''
    : dt.getData('text/uri-list') || dt.getData('text/plain');
  if (/^\s*file:/i.test(text)) e.preventDefault();
}

const NOTE_BODY = '[data-content-col] .ProseMirror[contenteditable="true"]';
const DRAG_REST_MS = 100;

function installWindowsFileDrop(target: Window): void {
  let lastMove: { x: number; y: number; at: number } | undefined;

  // WebView2 can cancel a quick release based on the previous drag position.
  // It can repeat a position mid-drag, so wait for a pause before refusing it.
  function inTransit(e: DragEvent): void {
    if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return;
    if (!(e.target instanceof Element) || !e.target.closest('.pn-shell-panes')?.querySelector(NOTE_BODY)) return;
    if (e.type === 'dragenter' || lastMove?.x !== e.clientX || lastMove.y !== e.clientY) {
      lastMove = { x: e.clientX, y: e.clientY, at: e.timeStamp };
    } else if (e.timeStamp - lastMove.at >= DRAG_REST_MS) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }

  target.addEventListener('dragenter', inTransit);
  target.addEventListener('dragover', inTransit);
  target.addEventListener('drop', (e) => {
    if (e.defaultPrevented || !e.dataTransfer?.files?.length || !(e.target instanceof Element)) return;
    const panes = e.target.closest('.pn-shell-panes');
    if (!panes) return;
    // The target can still be the margin when the coordinates are inside
    // the note, or vice versa. Only the editor under the release may insert.
    const hit = target.document.elementFromPoint(e.clientX, e.clientY);
    const editor = hit?.closest(NOTE_BODY) ?? null;
    if (editor === e.target.closest(NOTE_BODY)) return;
    e.preventDefault();
    e.stopPropagation();
    if (editor && panes.contains(editor)) hit?.dispatchEvent(new DragEvent('drop', e));
  }, true);
}

/** Called once from main.tsx, before React mounts. */
export function installStrayDropGuard(target: Window = window): void {
  target.addEventListener('drop', cancelFileLinkDrop, true);
  if (__PN_BUILD_PLATFORM__ === 'windows') installWindowsFileDrop(target);
  target.addEventListener('dragover', cancelUnclaimedFileDrop);
  target.addEventListener('drop', cancelUnclaimedFileDrop);
}
