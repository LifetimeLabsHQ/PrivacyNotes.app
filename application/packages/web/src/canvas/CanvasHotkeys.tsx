/**
 * Lazy-loaded keyboard shortcut reference modal for Canvas items.
 */
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Kbd, Modal } from '../ui';
import { KEY_OS } from '../shortcutMatch';

export default function CanvasHotkeys({
  onClose,
  layer = 'z-[60]',
}: {
  onClose: () => void;
  layer?: ComponentProps<typeof Modal>['layer'];
}) {
  const { t } = useTranslation('notes');
  const mod = KEY_OS === 'mac' ? '⌘' : 'Ctrl';

  const mindRows: [string, string][] = [
    ['Tab', t('canvas.tools.addChild')],
    ['Enter', t('canvas.tools.addSibling')],
    ['F2 / Dbl-Click', t('canvas.hotkeys.edit')],
    ['Space', t('canvas.tools.collapse')],
    ['↑ ↓ ← →', t('canvas.hotkeys.arrows')],
    ['Del / Backspace', t('canvas.hotkeys.delete')],
  ];

  const spatialRows: [string, string][] = [
    [`${mod}+Z`, t('canvas.hotkeys.undo')],
    [KEY_OS === 'mac' ? `${mod}+Shift+Z` : 'Ctrl+Y', t('canvas.hotkeys.redo')],
    [`${mod}+C / ${mod}+V`, t('canvas.hotkeys.copyPaste')],
    [`${mod}+D`, t('canvas.hotkeys.duplicate')],
    ['Shift+Drag', t('canvas.hotkeys.lasso')],
    [`${mod}+K`, t('canvas.hotkeys.quickSwitcher')],
    ['?', t('canvas.hotkeys.help')],
    ['Esc', t('canvas.hotkeys.escape')],
  ];

  return (
    <Modal title={t('canvas.hotkeysTitle')} onClose={onClose} layer={layer} className="max-w-lg">
      <div className="space-y-4">
        <section>
          <h3 className="mb-1.5 text-small font-semibold text-accent">{t('newMenu.mindmap')}</h3>
          <div className="divide-y divide-divider rounded-lg border border-divider bg-track/50 px-3">
            {mindRows.map(([keys, desc]) => (
              <div key={keys} className="flex items-center justify-between gap-4 py-2 text-body">
                <span className="text-pn-soft">{desc}</span>
                <Kbd>{keys}</Kbd>
              </div>
            ))}
          </div>
        </section>

        <section>
          <h3 className="mb-1.5 text-small font-semibold text-accent">{t('canvas.hotkeys.spatialSection')}</h3>
          <div className="divide-y divide-divider rounded-lg border border-divider bg-track/50 px-3">
            {spatialRows.map(([keys, desc]) => (
              <div key={keys} className="flex items-center justify-between gap-4 py-2 text-body">
                <span className="text-pn-soft">{desc}</span>
                <Kbd>{keys}</Kbd>
              </div>
            ))}
          </div>
        </section>
      </div>
    </Modal>
  );
}
