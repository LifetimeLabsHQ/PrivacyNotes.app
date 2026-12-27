import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmModal } from './ConfirmModal';
import { setVaultLeaveGuard } from './editorMergeGuard';

export function DraftLeaveGuard({ id, dirty, onDiscard }: { id: string; dirty: boolean; onDiscard?: () => void }) {
  const { t } = useTranslation('shell');
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const discard = useRef(onDiscard);
  discard.current = onDiscard;
  useLayoutEffect(() => {
    if (!dirty) {
      setPendingLeave(null);
      return;
    }
    const guard = (proceed: () => void) => {
      setPendingLeave(() => proceed);
      return true;
    };
    setVaultLeaveGuard(guard, undefined, id, () => discard.current?.());
    return () => setVaultLeaveGuard(null, guard, id);
  }, [dirty, id]);

  if (!pendingLeave) return null;
  return (
    <ConfirmModal
      title={t('markdown.unsaved')}
      confirmLabel={t('editor:formatBar.discard')}
      variant="danger"
      onClose={() => setPendingLeave(null)}
      onConfirm={() => {
        setPendingLeave(null);
        pendingLeave();
      }}
    >
      <p>{t('vaultItem.unsavedBody')}</p>
    </ConfirmModal>
  );
}
