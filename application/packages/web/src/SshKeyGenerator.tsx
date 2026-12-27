import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/Button';
import { Select } from './ui/fields';
import type { SshKeyType } from './sshKeyGen';

export function SshKeyGenerator({ label, disabled, generating, setGenerating, onGenerated }: {
  label: string;
  disabled?: boolean;
  generating: boolean;
  setGenerating: (busy: boolean) => void;
  onGenerated: (pair: { publicKey: string; privateKey: string }) => void;
}) {
  const { t } = useTranslation('common');
  const [type, setType] = useState<SshKeyType>('Ed25519');
  const [failed, setFailed] = useState(false);
  // RSA can take seconds. Merge into the latest draft and drop the result if the form closed or locked.
  const apply = useRef(onGenerated);
  useLayoutEffect(() => { apply.current = onGenerated; });
  const active = useRef(false);
  useLayoutEffect(() => () => {
    if (active.current) setGenerating(false);
    active.current = false;
  }, [setGenerating]);

  async function generate() {
    if (active.current) return;
    active.current = true;
    setGenerating(true);
    setFailed(false);
    try {
      const { generateSshPair } = await import('./sshKeyGen');
      const pair = await generateSshPair(type, label);
      if (!active.current) return;
      if (pair) apply.current(pair);
      else setFailed(true);
    } catch {
      if (active.current) setFailed(true);
    } finally {
      if (active.current) setGenerating(false);
      active.current = false;
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Select size="sm" className="self-stretch !py-1" aria-label={t('sshKeyForm.keyType')} value={type} disabled={disabled || generating}
          onChange={e => { setType(e.target.value as SshKeyType); setFailed(false); }}>
          <option>Ed25519</option>
          <option>RSA-2048</option>
          <option>RSA-4096</option>
        </Select>
        <Button action="generate" onClick={() => void generate()} disabled={disabled || generating}>
          {generating ? t('sshKeyForm.generating') : t('sshKeyForm.generate')}
        </Button>
      </div>
      {failed && <p role="alert" className="mt-1 text-small text-warning">{t('sshKeyForm.generateFailed')}</p>}
    </div>
  );
}
