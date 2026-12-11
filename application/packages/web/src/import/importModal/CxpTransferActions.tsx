import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowsLeftRight, FileArrowDown } from '../../icons';
import { Button, Callout } from '../../ui';
import { credentialExchangeStatus, cxpOnAndroid, importFromAnotherApp } from '../../credentialExchange';
import type { ImporterEntry } from '../types';

/**
 * Android Credential Transfer on the Credential Exchange card: whether this
 * phone can import straight from another app (Android 8+ with a Play services
 * build that carries it). False elsewhere, so the card keeps its file button.
 */
export function useAndroidCxpImport(): boolean {
  const [canImport, setCanImport] = useState(false);
  useEffect(() => {
    if (!cxpOnAndroid()) return;
    let live = true;
    void credentialExchangeStatus().then((s) => { if (live) setCanImport(s.canImport); });
    return () => { live = false; };
  }, []);
  return canImport;
}

/** The card's actions on such a phone: the transfer first, the file second.
 *  The document goes through the CXF importer to the preview, like a file. */
export function CxpTransferActions({ imp, onPick, onPickFile }: {
  imp: ImporterEntry;
  onPick: (imp: ImporterEntry) => void;
  onPickFile: (imp: ImporterEntry, file: File) => void;
}) {
  const { t } = useTranslation('importExport');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const transfer = async () => {
    setBusy(true);
    setError(null);
    try {
      const file = await importFromAnotherApp();
      if (file) onPickFile(imp, file);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('cxp.failed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="primary" icon={<ArrowsLeftRight aria-hidden="true" />} disabled={busy} onClick={() => void transfer()}>
        {t('importPick.transferFromApp')}
      </Button>
      <Button icon={<FileArrowDown aria-hidden="true" />} disabled={busy} onClick={() => onPick(imp)}>
        {t('importPick.importCxfFile')}
      </Button>
      {error && <Callout tone="danger" className="basis-full">{error}</Callout>}
    </>
  );
}
