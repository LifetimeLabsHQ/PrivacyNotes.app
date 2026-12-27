import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth';
import type { CopyFn } from '../clipboard';
import { RevealAction } from '../CustomFields';
import type { LocalNote } from '../db';
import { DetailCopyAction, DetailGroup, DetailRow } from '../detailPane';
import { formatInstant, useDateFormatKey } from '../intlFormat';
import { isRecord } from '../isRecord';
import { listNoteVersions, watchNoteHistory } from '../noteVersions';
import { MASKED_SECRET, PasswordText } from '../PasswordText';
import { storedVaultKeys } from '../vaultBody';

type CopyProps = { copy: CopyFn; copied: string | null };
type Previous = { id: string; at: string; password: string };

function PasswordHistory({ id, copy, copied }: CopyProps & { id: string }) {
  const { t } = useTranslation('shell');
  useDateFormatKey();
  const { auth, supabase } = useAuth();
  const key = auth.status === 'authenticated' ? auth.encryptionKey : null;
  const [entries, setEntries] = useState<Previous[]>([]);
  const [open, setOpen] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);

  useEffect(() => {
    if (!key) return;
    let revision = 0;
    const read = async () => {
      const current = ++revision;
      setRevealed(null);
      setEntries([]);
      const versions = await listNoteVersions(supabase, key, id).catch(() => []);
      if (revision !== current) return;
      // Ordinary snapshots can repeat an old password or miss an intervening
      // one. Only a replacement version knows when that password stopped being used.
      const rows: Previous[] = [];
      for (const v of versions) {
        if (v.type !== 'login' || !isRecord(v.login)) continue;
        const at = v.login.passwordReplacedAt;
        if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) continue;
        const password = storedVaultKeys(v.body).password;
        if (typeof password === 'string' && password) rows.push({ id: v.id, at, password });
      }
      setEntries(rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)));
    };
    const unsubscribe = watchNoteHistory(id, read);
    return () => { revision++; unsubscribe(); };
  }, [id, key, supabase]);

  if (!key || !entries.length) return null;
  return (
    <DetailGroup heading={t('vaultItem.passwordHistory')}
      fold={{ open, onOpenChange: next => { setOpen(next); setRevealed(null); } }}>
      {entries.map(entry => {
        const shown = entry.id === revealed;
        const copyId = 'previous-' + entry.id;
        const label = t('vaultItem.replacedAt', { date: formatInstant(entry.at, 'dateTimeSeconds') });
        return (
          <DetailRow key={entry.id} label={label} wideLabel actions={<>
            <RevealAction shown={shown} onToggle={() => setRevealed(shown ? null : entry.id)} />
            <DetailCopyAction value={entry.password} id={copyId} copied={copied} onCopy={copy} secret
              label={copied === copyId ? t('vaultItem.copied') : t('auth:loginForm.copyPassword')} />
          </>}>
            <span dir="ltr" className="font-mono tracking-wider break-all" /* rtl-ok: passwords keep their character order */>
              {shown ? <PasswordText value={entry.password} /> : MASKED_SECRET}
            </span>
          </DetailRow>
        );
      })}
    </DetailGroup>
  );
}

export function LoginHistory({ note, enabled, copy, copied }: CopyProps & { note: LocalNote; enabled?: boolean }) {
  const { passwordChangedAt } = storedVaultKeys(note.body);
  const changed = typeof passwordChangedAt === 'string' && Number.isFinite(Date.parse(passwordChangedAt));
  if (!enabled || !changed) return null;
  return <PasswordHistory key={note.id + ':' + passwordChangedAt} id={note.id} copy={copy} copied={copied} />;
}
