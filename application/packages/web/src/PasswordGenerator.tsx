import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { proUnlocked } from './demo';
import { activeLocale } from './i18n';
import { loadLocalSettings, saveLocalSettings } from './userSettings';
import { HelpChip, Modal } from './ui';
import { GENERATOR_TAB_ICONS, GENERATOR_TAB_TITLES, PasswordGenerator, initialGeneratorTab, type GeneratorTabs } from './PasswordGeneratorPanel';
import { mergeSharedPwGenPrefs, neutralSharedPwGen, type GeneratorTab } from './passwordGen';
import { useSharedSpacesContext } from './collab/SharedSpacesContext';

/** The generator in a centred dialog with a backdrop; Escape and the backdrop close it. */
export function PasswordGeneratorModal({ isPro, onOpenUpgrade, onGenerate, onClose, initialMode, tabs, siteHint, shared = false }: {
  isPro: boolean | null;
  onOpenUpgrade: () => void;
  onGenerate?: (value: string, kind: 'password' | 'username') => void;
  onClose: () => void;
  initialMode?: GeneratorTab;
  tabs?: GeneratorTabs;
  siteHint?: string;
  /** True inside a Shared Space: strips personal email/domain aliases while preserving harmless prefs. */
  shared?: boolean;
}) {
  const { t } = useTranslation('auth');
  const { activeSpace } = useSharedSpacesContext();
  const isShared = Boolean(shared || activeSpace !== null);
  const rawInitial = loadLocalSettings().pwGen;
  const initial = isShared ? neutralSharedPwGen(rawInitial) : rawInitial;
  const effectiveInitialMode = isShared && initialMode === 'alias' ? 'username' : initialMode;
  const [tab, setTab] = useState<GeneratorTab>(() => initialGeneratorTab(effectiveInitialMode, initial, proUnlocked(isPro), tabs));
  const TabIcon = GENERATOR_TAB_ICONS[tab];
  return createPortal(
    <Modal
      onClose={onClose}
      icon={<TabIcon />}
      title={t(GENERATOR_TAB_TITLES[tab])}
      header="bar"
      className="max-w-[26rem] max-h-full flex flex-col overflow-hidden"
    >
      <div className="flex-1 min-h-0 overflow-y-auto p-1">
        <PasswordGenerator
          isPro={isPro}
          onOpenUpgrade={onOpenUpgrade}
          onGenerate={onGenerate}
          initial={initial}
          initialMode={effectiveInitialMode}
          tabs={tabs}
          siteHint={siteHint}
          locale={activeLocale()}
          onTabChange={setTab}
          aliasHelp={<HelpChip surface="alias" className="px-1" />}
          onSave={(pwGen) => {
            const current = loadLocalSettings();
            const nextPwGen = isShared ? mergeSharedPwGenPrefs(current.pwGen, pwGen) : pwGen;
            saveLocalSettings({ ...current, pwGen: nextPwGen });
          }}
        />
      </div>
    </Modal>,
    document.body,
  );
}
