import { useTranslation } from 'react-i18next';
import { Callout, Spinner } from '../../ui';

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
}: {
  importerLabel: string;
  message: string;
  detail?: string;
}) {
  const { t } = useTranslation('importExport');
  return (
    <div className="py-6">
      <Callout tone="danger" title={t('errorPhase.heading', { importer: importerLabel })}>
        <div className="whitespace-pre-wrap break-words">{message}</div>
        {detail && <div className="mt-2 text-meta text-pn-muted break-words select-text">{t('errorPhase.detail', { detail })}</div>}
      </Callout>
    </div>
  );
}
