/**
 * Sites excluded from all extension autofill, save prompts, and passkeys.
 * Opened from Settings right below the autofill controls, matching ShortcutsView.
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Prohibit, Trash } from '@web/icons';
import { Button, IconButton } from '@web/ui/Button';
import { EmptyState } from '@web/ui/feedback';
import { FIELD_CLASS, NO_TEXT_ASSIST } from '@web/formFields';
import { ROW_TITLE, SETTINGS_GROUP, SETTINGS_HELP } from '@web/settingsUI';
import { NEVER_SAVE_DOMAINS_MAX, sanitizeNeverDomain } from '../../src/prefs';

const ROW = 'flex items-center gap-3 px-3.5 py-2.5';

function parseExcludedDomain(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.includes('@')) return null;
  let host: string;
  try {
    host = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`).hostname.toLowerCase();
  } catch {
    return null;
  }
  const bare = host.startsWith('www.') && host.indexOf('.', 4) !== -1 ? host.slice(4) : host;
  const clean = sanitizeNeverDomain(bare);
  if (!clean) return null;
  return clean.includes('.') || clean === 'localhost' ? clean : null;
}

export function ExcludedSitesView({
  domains,
  currentSite,
  onAdd,
  onRemove,
}: {
  domains: readonly string[];
  currentSite: string | null;
  onAdd: (domain: string) => void;
  onRemove: (domain: string) => void;
}) {
  const { t } = useTranslation('extension');
  const [draft, setDraft] = useState('');
  const parsed = parseExcludedDomain(draft);
  const atLimit = domains.length >= NEVER_SAVE_DOMAINS_MAX;
  const canAdd = Boolean(parsed) && !domains.includes(parsed!) && !atLimit;
  const showCurrent = Boolean(currentSite) && !domains.includes(currentSite!) && !atLimit;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!canAdd || !parsed) return;
    onAdd(parsed);
    setDraft('');
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <p className={SETTINGS_HELP}>{t('settings.excludedDomainsHelp')}</p>
      {showCurrent && (
        <div className={`${SETTINGS_GROUP} bg-surface-2 shadow-xs overflow-hidden`}>
          <button
            type="button"
            onClick={() => onAdd(currentSite!)}
            className={`${ROW} w-full text-start transition hover:bg-pn/5`}
          >
            <Prohibit className="shrink-0 text-accent" aria-hidden="true" />
            <span className={`flex-1 min-w-0 truncate ${ROW_TITLE}`}>
              {t('settings.excludeCurrentSite', { site: currentSite })}
            </span>
          </button>
        </div>
      )}
      <form onSubmit={submit} className="flex items-center gap-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="example.com"
          aria-label={t('settings.excludedDomainInput')}
          disabled={atLimit}
          className={`${FIELD_CLASS} flex-1 min-w-0`}
          dir="ltr"
          {...NO_TEXT_ASSIST}
        />
        <Button type="submit" variant="primary" icon={<Plus aria-hidden="true" />} disabled={!canAdd} className="shrink-0">
          {t('common:actions.add')}
        </Button>
      </form>
      {domains.length > 0 ? (
        <div className={`${SETTINGS_GROUP} bg-surface-2 shadow-xs overflow-hidden`}>
          {domains.map((domain) => (
            <div key={domain} className={ROW}>
              <span className={`flex-1 min-w-0 truncate ${ROW_TITLE}`} dir="ltr">{domain}</span>
              <IconButton
                label={t('common:actions.remove')}
                aria-description={domain}
                position="start"
                onClick={() => onRemove(domain)}
                className="shrink-0"
              >
                <Trash aria-hidden="true" />
              </IconButton>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState compact>{t('settings.excludedDomainsEmpty')}</EmptyState>
      )}
    </div>
  );
}
