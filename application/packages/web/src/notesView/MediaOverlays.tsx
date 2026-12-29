import { useEffect, useRef, useState } from 'react';
import {
  isSharedMediaRef,
  listenForMediaViewer,
  listenForPicturePicker,
  type MediaRef,
  type PickerRequest,
  type ViewerRequest,
} from '../mediaRefs';
import {
  listenForPdfEditor,
  type PdfEditorRequest,
  type PdfSaveOutcome,
} from '../pdf/pdfEditorBridge';
import { proUnlocked } from '../demo';
import { listenForMediaWipe } from '../mediaWipe';
import { getActiveSharedMedia, onSharedMediaReset } from '../image/sharedMediaBridge';
import { CoverMenuHost } from '../image/coverMenu';
import { setPlanPro } from '../plugins/pluginState';
import type { UpgradeTrigger } from '../UpgradeModal';
import { MediaViewer, PdfEditorModal, PicturePicker } from './settingsCategories';

/**
 * The one place the picture viewer, the Files picture picker, and the lazy
 * Edit PDF modal render.
 *
 * Whoever opens them - a chip, a picture in a note, a Files tile, a contact -
 * only sends a request (`mediaRefs.ts`, `pdf/pdfEditorBridge.ts`). A node view
 * can be torn down while its overlay is still open, and a modal owned by it
 * would vanish mid-edit.
 *
 * `getPickerItems` is read when the picker opens rather than passed as a
 * list, so the Files pictures are gathered only when somebody asks for them.
 */
export function MediaOverlays({
  getPickerItems,
  isPro,
  onOpenUpgrade,
  onSaveNewFile,
  onNotify,
}: {
  getPickerItems: () => MediaRef[];
  isPro: boolean;
  onOpenUpgrade: (trigger: UpgradeTrigger) => void;
  onSaveNewFile: (file: File, signal?: AbortSignal) => Promise<PdfSaveOutcome>;
  onNotify: (message: string) => void;
}) {
  const [viewer, setViewer] = useState<{ req: ViewerRequest; id: number } | null>(null);
  const [picker, setPicker] = useState<{ req: PickerRequest; items: MediaRef[] } | null>(null);
  const [pdfEdit, setPdfEdit] = useState<{ req: PdfEditorRequest; id: number } | null>(null);
  const getItemsRef = useRef(getPickerItems);
  getItemsRef.current = getPickerItems;
  const proRef = useRef(isPro);
  proRef.current = isPro;
  const upgradeRef = useRef(onOpenUpgrade);
  upgradeRef.current = onOpenUpgrade;

  // Keep planIsPro() accurate even when Settings > Plugins is hidden, so PDF
  // chips show the Pro mark honestly on Free and Demo and hide it on Pro.
  useEffect(() => {
    setPlanPro(isPro);
  }, [isPro]);

  // A normal close may reopen the originating viewer. A relock must drop its request too.
  useEffect(() => {
    const close = () => {
      setViewer(prev => prev?.req.items[prev.req.index]?.localFile ? prev : null);
      setPicker(null);
      setPdfEdit(null);
    };
    const offWipe = listenForMediaWipe(close);
    const offSpace = onSharedMediaReset(close);
    return () => { offWipe(); offSpace(); };
  }, []);

  // Each request gets its own viewer/editor instance, so a second request starts
  // clean instead of inheriting the previous session's state.
  useEffect(() => listenForMediaViewer((req) => setViewer((prev) => {
    if (req === 'closeLocalFile') return prev?.req.items[prev.req.index]?.localFile ? null : prev;
    return { req, id: (prev?.id ?? 0) + 1 };
  })), []);
  useEffect(() => listenForPicturePicker((req) => setPicker({ req, items: getActiveSharedMedia()?.listPictureFiles() ?? getItemsRef.current() })), []);
  useEffect(() => listenForPdfEditor((req) => {
    if (!proUnlocked(proRef.current)) {
      upgradeRef.current('pdfEdit');
      return;
    }
    setPdfEdit((prev) => ({ req, id: (prev?.id ?? 0) + 1 }));
  }), []);

  return (
    <>
      <CoverMenuHost />
      {picker && (
        <PicturePicker
          items={picker.items}
          onPick={(ref) => {
            setPicker(null);
            picker.req.onPick(ref);
          }}
          onClose={() => setPicker(null)}
        />
      )}
      {viewer && (
        <MediaViewer
          key={viewer.id}
          items={viewer.req.items}
          index={viewer.req.index}
          onSaveNewFile={viewer.req.items.some(item => isSharedMediaRef(item.src)) ? undefined : onSaveNewFile}
          onClose={(index) => {
            setViewer(null);
            viewer.req.onClose?.(index);
          }}
        />
      )}
      {pdfEdit && (
        <PdfEditorModal
          key={pdfEdit.id}
          request={pdfEdit.req}
          onSaveNewFile={onSaveNewFile}
          onNotify={onNotify}
          onClose={() => setPdfEdit(null)}
        />
      )}
    </>
  );
}
