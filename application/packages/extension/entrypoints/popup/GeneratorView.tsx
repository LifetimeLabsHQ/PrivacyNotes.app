/**
 * The generator: the app's own generator (password and passphrase, length,
 * letters, exact digits and symbols, strength in bits), with this browser's
 * remembered options. It needs no unlock: nothing it makes is stored. Copy
 * says Copied and the footer counts down to the clipboard clear after 30
 * seconds (pattern 177); inside Add login it fills the field.
 * Spec: docs/internal/plans/browser-extension-build.md (section 3.4, generator)
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { PasswordGenerator } from '@web/PasswordGeneratorPanel';
import type { GeneratorTab, PwGen } from '@web/passwordGen';
import { APP_URL } from '../../src/config';
import { copyAndClear, copyPlain } from '../../src/copy';
import { PRO_HINT_KEY, proHint, SESSION_KEY } from '../../src/logins';
import { readPrefs, writePrefs } from '../../src/prefs';
import { useNotify } from './Footer';
import { useViewPrefs } from './SettingsView';

export function GeneratorView({ onGenerate, initialMode, siteHint, syncedAlias, pro: proProp, onTabChange }: {
  onGenerate?: (value: string, kind: 'password' | 'username') => void;
  initialMode?: GeneratorTab;
  siteHint?: string;
  syncedAlias?: { email?: string; domain?: string };
  /** Known Pro state from the parent popup; falls back to live session / stored proHint. */
  pro?: boolean;
  onTabChange?: (tab: GeneratorTab) => void;
}) {
  const { t } = useTranslation('extension');
  const notify = useNotify();
  const { clearClipboard } = useViewPrefs();
  const [ready, setReady] = useState<{ pwGen: PwGen; pro: boolean } | null>(null);

  useEffect(() => {
    void Promise.all([readPrefs(), proHint()]).then(([prefs, hint]) => {
      const merged: PwGen = {
        ...prefs.pwGen,
        aliasEmail: prefs.pwGen.aliasEmail || syncedAlias?.email || '',
        aliasDomain: prefs.pwGen.aliasDomain || syncedAlias?.domain || '',
      };
      setReady({ pwGen: merged, pro: hint });
    });
  }, [syncedAlias?.email, syncedAlias?.domain]);

  useEffect(() => {
    const onChange = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if ((area === 'local' && PRO_HINT_KEY in changes) || (area === 'session' && SESSION_KEY in changes)) {
        void proHint().then((hint) => setReady((prev) => (prev ? { ...prev, pro: hint } : prev)));
      }
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);

  if (!ready) return null;
  const isPro = proProp === true || ready.pro;
  return (
    <div className="p-2">
      <div className="rounded-lg border border-divider bg-surface-2 shadow-xs">
        <PasswordGenerator
          isPro={isPro}
          onOpenUpgrade={() => void browser.tabs.create({ url: APP_URL })}
          onGenerate={onGenerate}
          initial={ready.pwGen}
          initialMode={initialMode}
          siteHint={siteHint}
          locale={browser.i18n?.getUILanguage?.()}
          onTabChange={onTabChange}
          onSave={(pwGen) => void writePrefs({ pwGen })}
          onCopy={async (value, { secret }) => {
            if (!secret) {
              const ok = await copyPlain(value);
              notify(ok
                ? { title: t('logins.usernameCopied') }
                : { tone: 'danger', title: t('notice.copyFailed'), detail: t('auth:signIn.tryAgain') });
              return ok;
            }
            const ok = await copyAndClear(value);
            notify(ok
              ? { title: t('logins.passwordCopied'), clearsAt: clearClipboard > 0 ? Date.now() + clearClipboard * 1000 : undefined }
              : { tone: 'danger', title: t('notice.copyFailed'), detail: t('auth:signIn.tryAgain') });
            return ok;
          }}
        />
      </div>
    </div>
  );
}
