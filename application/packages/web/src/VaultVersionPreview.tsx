import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NoteType } from '@notes/shared';
import { Eye, EyeSlash } from './icons';
import type { NoteVersion } from './noteVersions';
import { vaultVersionChanges, type VaultVersionRow } from './vaultVersionDiff';
import { DetailAction, DetailCopyAction, DetailRow } from './detailPane';
import { useCopyToClipboard } from './clipboard';
import { Badge } from './ui';

/** A vault version as rows, marked against the version before it (`before`,
 *  null for the oldest). Keyed by version, so a reveal never carries over to
 *  another version. A secret row that changed says so and stays masked; the
 *  value it had before never reaches the DOM. */
export function VaultVersionPreview({ version, type, before }: { version: NoteVersion; type: NoteType; before: NoteVersion | null }) {
  const { t } = useTranslation('billing');
  const changes = vaultVersionChanges(type, version, before);
  const count = changes.changed.length;
  return (
    <div>
      <div role="status" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-small text-pn-muted">
        <span>
          {!changes.compared
            ? t('history.oldestVersion')
            : count === 0
              ? t('history.noFieldChanges')
              : t('history.fieldChangeCount', { count })}
        </span>
        {changes.titleChanged && <Badge tone="info">{t('history.titleChanged')}</Badge>}
        {changes.tagsChanged && <Badge tone="info">{t('history.tagsChanged')}</Badge>}
      </div>
      {changes.rows.length === 0 ? (
        <div className="text-pn-muted italic">{t('history.emptyBody')}</div>
      ) : (
        changes.rows.map((row, i) => <VaultVersionRowView key={i} row={row} id={`row-${i}`} />)
      )}
      {changes.removed.length > 0 && (
        <p className="mt-3 text-small text-pn-muted" dir="auto">
          {t('history.fieldsRemoved', { labels: changes.removed.join(', ') })}
        </p>
      )}
      {type === 'login' && version.login === undefined && (
        <p className="mt-3 text-small text-pn-muted">{t('history.loginExtrasNotRecorded')}</p>
      )}
    </div>
  );
}

function VaultVersionRowView({ row, id }: { row: VaultVersionRow; id: string }) {
  const { t } = useTranslation('shell');
  const { copy, copied } = useCopyToClipboard();
  const [shown, setShown] = useState(false);
  const masked = row.secret && !shown;
  const marked = row.change !== 'same';
  const label = marked ? (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {row.label}
      {row.change === 'added'
        ? <Badge tone="success">{t('billing:history.fieldAdded')}</Badge>
        : <Badge tone="info">{t('billing:history.fieldChanged')}</Badge>}
    </span>
  ) : row.label;
  const value = (
    <span dir={row.mono ? 'ltr' : 'auto'} className={`whitespace-pre-wrap break-all ${row.mono ? 'font-mono text-small' : ''}`} /* rtl-ok: a key keeps its character order */>
      {row.value}
    </span>
  );
  return (
    <DetailRow
      label={label}
      multiline
      actions={
        <>
          {row.secret && (
            <DetailAction label={shown ? t('common:sshKeyForm.hide') : t('vaultItem.reveal')} onClick={() => setShown(!shown)}>
              {shown ? <EyeSlash /> : <Eye />}
            </DetailAction>
          )}
          <DetailCopyAction
            value={row.value}
            id={id}
            copied={copied}
            onCopy={copy}
            secret={row.secret}
            label={copied === id ? t('vaultItem.copied') : t('vaultItem.copyField', { label: row.label })}
          />
        </>
      }
    >
      {masked ? (
        <span dir="ltr" className="font-mono tracking-wider" /* rtl-ok: a mask, symbols only */>••••••••</span>
      ) : marked && !row.secret ? (
        <>
          <ins className="pn-diff-ins">{value}</ins>
          {row.before !== undefined && (
            <del className="pn-diff-del mt-1 block w-fit" dir={row.mono ? 'ltr' : 'auto'}>
              <span className={`whitespace-pre-wrap break-all ${row.mono ? 'font-mono text-small' : ''}`} /* rtl-ok: a key keeps its character order */>{row.before}</span>
            </del>
          )}
        </>
      ) : (
        value
      )}
    </DetailRow>
  );
}
