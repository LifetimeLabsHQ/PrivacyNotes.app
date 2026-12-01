import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useCopyToClipboard } from './clipboard';
import { TextAa } from './icons';
import { intlLocale } from './languages';
import { passwordCharClass, passwordCharColor } from './PasswordText';
import { Button, Modal } from './ui';

/**
 * Full-size character-by-character view of a secret (issue #1057): each code
 * point sits in its own tile with its 1-based position underneath and the same
 * class color PasswordText uses, grouped visually in fives so typing a long
 * secret onto another device never loses its place.
 */
export function LargeSecretModal({ title, value, onClose }: {
  title: string;
  value: string;
  onClose: () => void;
}) {
  const { t } = useTranslation('shell');
  const { copy, copied } = useCopyToClipboard();
  const chars = Array.from(value);

  return createPortal(
    <Modal
      onClose={onClose}
      icon={<TextAa />}
      title={title}
      header="bar"
      className="max-w-[36rem] max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden"
    >
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
        <div
          dir="ltr"
          className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1.5"
          /* rtl-ok: a secret is a code, never reordered */
          data-large-secret-grid=""
        >
          {chars.map((ch, i) => {
            const cls = passwordCharClass(ch);
            const alt = Math.floor(i / 5) % 2 === 1;
            const visibleChar = ch === ' ' ? '␣' : ch;
            return (
              <div
                key={i}
                className={`rounded-md border border-divider px-1 py-1.5 text-center select-all ${alt ? 'bg-surface-1' : 'bg-surface-0'}`}
              >
                <div className={`font-mono text-display-2 font-semibold leading-tight ${passwordCharColor(cls)}`}>
                  {visibleChar}
                </div>
                <div className="mt-0.5 font-mono text-meta text-pn-muted tabular-nums select-none">
                  {i + 1}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-meta text-pn-muted">
          <span className="tabular-nums">{t('editor:wordCount.characters', { count: chars.length, formatted: chars.length.toLocaleString(intlLocale()) })}</span>
          <div className="flex flex-wrap items-center gap-3">
            <span><span className="font-mono text-pn">a</span> {t('vaultItem.largeTypeLower')}</span>
            <span><span className={`font-mono ${passwordCharColor('upper')}`}>A</span> {t('vaultItem.largeTypeUpper')}</span>
            <span><span className={`font-mono ${passwordCharColor('digit')}`}>7</span> {t('vaultItem.largeTypeDigit')}</span>
            <span><span className={`font-mono ${passwordCharColor('symbol')}`}>#</span> {t('vaultItem.largeTypeSymbol')}</span>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-divider bg-surface-1">
        <Button
          action={copied === 'large' ? 'done' : 'copy'}
          variant="primary"
          onClick={() => copy(value, 'large', { secret: true })}
          className={copied === 'large' ? '[&_svg]:text-success' : undefined}
        >
          {copied === 'large' ? t('vaultItem.copied') : t('common:actions.copy')}
        </Button>
      </div>
    </Modal>,
    document.body,
  );
}
