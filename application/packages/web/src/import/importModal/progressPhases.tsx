import { useTranslation } from 'react-i18next';
import { ArrowRight } from '../../icons';
import { Button, Callout, Spinner } from '../../ui';
import { formatTypeCountsShort } from './typeCounts';
import type { ImportResultTarget, Phase } from './types';

export function ParsingPhase({
  importerLabel,
  status,
}: {
  importerLabel: string;
  status: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-10 text-center">
      <div className="mb-4">
        <Spinner size={32} />
      </div>
      <div className="text-body font-medium">{importerLabel}</div>
      <div className="text-small text-pn-muted mt-1">
        {status}
      </div>
    </div>
  );
}

export function ErrorPhase({
  importerLabel,
  message,
  detail,
  warning,
}: {
  importerLabel: string;
  message: string;
  detail?: string;
  warning?: boolean;
}) {
  const { t } = useTranslation('importExport');
  return (
    <div className="py-6">
      <Callout tone={warning ? 'warning' : 'danger'} title={warning ? undefined : t('errorPhase.heading', { importer: importerLabel })}>
        <div className="whitespace-pre-wrap break-words">{message}</div>
        {detail && <div className="mt-2 text-meta text-pn-muted break-words select-text">{t('errorPhase.detail', { detail })}</div>}
      </Callout>
    </div>
  );
}

export function DonePhase({ phase }: { phase: Extract<Phase, { kind: 'done' }> }) {
  const { t } = useTranslation('importExport');
  return (
    <div className="py-6 space-y-4">
      <Callout tone="success" title={t('donePhase.heading')}>
        <div className="space-y-1">
          <div>{t('donePhase.imported', { count: phase.imported })}</div>
          {phase.skippedDuplicates > 0 && (
            <div className="text-small text-pn-muted">{t('donePhase.skipped', { count: phase.skippedDuplicates })}</div>
          )}
        </div>
      </Callout>
      {phase.notice && (
        <Callout tone={phase.warningOnly ? 'warning' : 'danger'}>
          <div className="whitespace-pre-wrap break-words">{phase.notice}</div>
        </Callout>
      )}
    </div>
  );
}

export function DonePhaseFooter({
  phase,
  currentPubkey,
  onClose,
  onOpenImportResult,
}: {
  phase: Extract<Phase, { kind: 'done' }>;
  currentPubkey: string | null;
  onClose: () => void;
  onOpenImportResult?: (target: ImportResultTarget) => void;
}) {
  const { t } = useTranslation('importExport');
  const sameAccount = currentPubkey === phase.pubkey;
  const target: ImportResultTarget | null = phase.customIds.length === 1
    ? { kind: 'item', id: phase.customIds[0]! }
    : phase.customIds.length > 1
      ? { kind: 'custom-category' }
      : null;
  return (
    <>
      <Button action="done" onClick={onClose} />
      {sameAccount && target && onOpenImportResult && (
        <Button icon={<ArrowRight aria-hidden="true" />} variant="primary" onClick={() => onOpenImportResult(target)}>
          {target.kind === 'item' ? t('donePhase.viewResult') : t('donePhase.viewCustomItems')}
        </Button>
      )}
    </>
  );
}

export function PreviewPhaseFooter({
  phase,
  quotaExceeds,
  bookmarkArchiveBlocked,
  onBack,
  onClose,
  onConfirm,
}: {
  phase: Extract<Phase, { kind: 'preview' }>;
  quotaExceeds: boolean;
  bookmarkArchiveBlocked: boolean;
  onBack: () => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('importExport');
  const nothingNew = (phase.alreadyImported ?? 0) > 0 && phase.newNotes !== undefined && phase.newNotes.length === 0;
  const buttonNotes = phase.newNotes ?? phase.parsed.notes;
  return (
    <>
      <Button action="back" onClick={onBack} />
      {nothingNew ? (
        <Button action="done" variant="primary" onClick={onClose} />
      ) : (
        <Button action="import" variant="primary" onClick={onConfirm} disabled={quotaExceeds || bookmarkArchiveBlocked || (!!phase.parsed.recovery && !phase.parsed.notes.length)}>
          {t('counts.importButton', { counts: formatTypeCountsShort(buttonNotes) })}
        </Button>
      )}
    </>
  );
}
