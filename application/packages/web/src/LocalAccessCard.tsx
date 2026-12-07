/**
 * Settings > CLI local desktop access card (GitHub #1035).
 *
 * Manages per-computer sealed settings (`bridgeStore.ts`), scope (Agent folder
 * locked in, notes outside folders, extra folders, or all notes), per-action
 * switches (Read, Add notes, Organize, Pictures, Edit notes, Move to trash),
 * the three plain safety lines, the tray hint, and the newest 50 activity rows.
 *
 * Shown only when `localAccessShown()` and never in demo mode (L12, L16).
 * Works on local-only vaults without needing a server connection.
 *
 * Spec: docs/internal/specs/cli-local-access.md (sections 5.1, 5.7, 6)
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import { folderNamePath, type FolderDef } from './folders';
import {
  BookOpen,
  Download,
  Folder,
  Image as ImageIcon,
  Laptop,
  PencilSimple,
  Plus,
  Robot,
  Tag,
  Trash,
} from './icons';
import { formatRelative } from './intlFormat';
import { folderLookKey, setItemLook } from './itemStyles';
import { useTrayMode } from './trayMode';
import {
  Badge,
  Button,
  Callout,
  CloseButton,
  FeedbackButton,
  IconTile,
  ProMark,
  ROW_TITLE,
  SectionEyebrow,
  Select,
  SETTINGS_GROUP,
  SETTINGS_HELP,
  Spinner,
  Switch,
  TerminalBlock,
} from './ui';
import { useProGate } from './ui/proGate';
import { proUnlocked } from './demo';
import type { UserSettings } from './userSettingsShape';
import { BRIDGE_UI_LOG_LIMIT, BRIDGE_UI_LOG_WRITE_SHARE } from './bridge/bridgeLimits';
import { defaultBridgeSettings, effectiveBridgeSettings, type BridgeSettings } from './bridge/bridgePolicy';
import {
  capBridgeLog,
  clearBridgeLog,
  readBridgeLog,
  readBridgeSettings,
  writeBridgeSettings,
  type BridgeLogEntry,
} from './bridge/bridgeStore';
import { stopBridge } from './bridge/bridgeNative';
import type { BridgeRuntimeStatus } from './bridge/bridgeHost';
import type { useCliInstall } from './cliInstall';

export interface LocalAccessCardProps {
  account: string;
  settings: Pick<UserSettings, 'agentFolder' | 'folders'>;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  createFolder: (name: string) => { id: string; created: boolean } | null;
  isPro: boolean | null | undefined;
  onUpgrade: () => void;
  notes: readonly LocalNote[];
  bridgeState?: {
    status: BridgeRuntimeStatus;
    error: string | null;
    activityTick: number;
    syncListener: (opts?: { manual?: boolean }) => Promise<void>;
  };
  cli?: ReturnType<typeof useCliInstall>;
  onOpenSystem?: () => void;
}

const METHOD_LABEL: Record<string, string> = {
  status: 'status',
  'notes.list': 'ls',
  'notes.search': 'search',
  'notes.read': 'cat',
  'folders.list': 'folders',
  'folders.create': 'folders create',
  'folders.rename': 'folders rename',
  'folders.delete': 'folders rm',
  'tags.list': 'tags',
  'notes.create': 'save',
  'notes.move': 'mv',
  'notes.tag': 'tag',
  'notes.edit': 'edit',
  'notes.trash': 'rm',
  'notes.restore': 'restore',
  'notes.readImage': 'image',
  'notes.attachImage': 'attach',
};

export function LocalAccessCard({
  account,
  settings,
  mutateSettings,
  createFolder,
  isPro,
  onUpgrade,
  notes,
  bridgeState,
  cli,
  onOpenSystem,
}: LocalAccessCardProps) {
  const { t } = useTranslation('shell');
  const unlocked = proUnlocked(isPro);
  const gate = useProGate(unlocked, onUpgrade);
  const trayMode = useTrayMode();

  const [stored, setStored] = useState<BridgeSettings>(() => defaultBridgeSettings());
  const [log, setLog] = useState<BridgeLogEntry[]>([]);
  const [busy, setBusy] = useState(false);

  // Each write from this card bumps it. A reload that read before a write
  // (an answered agent call ticks one) keeps the newer card state: its late
  // `on: true` would show local access on again after a switch-off, and the
  // next switch would store it (S6-12).
  const writes = useRef(0);
  const loadState = useCallback(async () => {
    const at = writes.current;
    const [s, l] = await Promise.all([readBridgeSettings(account), readBridgeLog(account)]);
    if (writes.current === at) setStored(s);
    setLog(l);
  }, [account]);

  useEffect(() => {
    void loadState();
  }, [loadState, bridgeState?.activityTick]);

  const effective = useMemo(
    () => effectiveBridgeSettings(stored, settings.folders),
    [stored, settings.folders],
  );

  const noteTitles = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of notes) map.set(n.id, n.title || t('common:untitled'));
    return map;
  }, [notes, t]);

  const folderPaths = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of settings.folders) {
      map.set(f.id, folderNamePath(settings.folders, f.id).join(' / ') || f.name);
    }
    return map;
  }, [settings.folders]);

  const saveAndSync = useCallback(async (next: BridgeSettings, sync = false) => {
    writes.current += 1;
    setStored(next);
    await writeBridgeSettings(account, next);
    if (sync) await bridgeState?.syncListener({ manual: true });
  }, [account, bridgeState]);

  const toggleMain = async (nextOn: boolean) => {
    setBusy(true);
    try {
      if (!nextOn) {
        await stopBridge();
        await saveAndSync({ ...stored, on: false }, true);
        return;
      }
      // Reuse cloud `agentFolder` when it names a folder, else existing `home`,
      // else create the Agent folder without setting `agentFolder` (5.1).
      let homeId: string | null = null;
      if (settings.agentFolder && settings.folders.some((f) => f.id === settings.agentFolder)) {
        homeId = settings.agentFolder;
      } else if (stored.home && settings.folders.some((f) => f.id === stored.home)) {
        homeId = stored.home;
      } else {
        const made = createFolder(t('cli.folderName'));
        if (!made) return;
        homeId = made.id;
        mutateSettings((prev) => ({
          ...prev,
          itemStyles: setItemLook(prev.itemStyles, folderLookKey(made.id), { icon: 'robot' }),
        }));
      }
      const nextFolders = [homeId, ...stored.scope.folders.filter((id) => id !== homeId && settings.folders.some((f) => f.id === id))];
      await saveAndSync(
        {
          ...stored,
          v: 1,
          on: true,
          home: homeId,
          scope: { ...stored.scope, folders: nextFolders },
        },
        true,
      );
    } finally {
      setBusy(false);
    }
  };

  const addFolder = (folderId: string) => {
    if (!folderId || effective.scope.folders.includes(folderId)) return;
    void saveAndSync({
      ...effective,
      scope: { ...effective.scope, folders: [...effective.scope.folders, folderId] },
    });
  };

  const removeFolder = (folderId: string) => {
    // Agent folder (`home`) cannot be removed in the pane (5.1).
    if (folderId === effective.home) return;
    void saveAndSync({
      ...effective,
      scope: { ...effective.scope, folders: effective.scope.folders.filter((id) => id !== folderId) },
    });
  };

  const handleClearLog = async () => {
    await clearBridgeLog(account);
    setLog([]);
  };

  const availableFolders: FolderDef[] = settings.folders.filter(
    (f) => f.id !== effective.home && !effective.scope.folders.includes(f.id),
  );
  const extraFolders = effective.scope.folders
    .filter((id) => id !== effective.home)
    .map((id) => ({ id, path: folderPaths.get(id) }))
    .filter((f): f is { id: string; path: string } => Boolean(f.path));

  const runtimeStatus: BridgeRuntimeStatus = effective.on ? (bridgeState?.status ?? 'off') : 'off';
  const statusBadge = runtimeStatus === 'on'
    ? <Badge tone="success">{t('settings:appearance.spellCheckOn')}</Badge>
    : runtimeStatus === 'stopped'
      ? <Badge tone="warning">{t('stats:wellness.trackers.stopped')}</Badge>
      : runtimeStatus === 'error'
        ? <Badge tone="danger">{t('cli.localStatusError')}</Badge>
        : null;

  // `appendBridgeLog` stores newest entries first (index 0). Part of the rows
  // is held for the newest changes, so read calls cannot hide them (5.7).
  const recentLog = capBridgeLog(log, BRIDGE_UI_LOG_LIMIT, BRIDGE_UI_LOG_WRITE_SHARE);

  return (
    <section className="mx-auto max-w-3xl space-y-4 rounded-xl border border-divider bg-surface-2 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <IconTile><Laptop /></IconTile>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-title font-semibold leading-snug text-pn">{t('cli.localTitle')}</p>
            {!unlocked && <ProMark />}
            {statusBadge}
          </div>
          <p className={SETTINGS_HELP}>{t('cli.localSub')}</p>
        </div>
        <Switch
          label={t('cli.localTitle')}
          labelClassName="sr-only"
          checked={effective.on}
          disabled={busy}
          onChange={gate((next) => void toggleMain(next))}
        />
      </div>

      {runtimeStatus === 'error' && (
        <Callout tone="danger" title={t('cli.localErrorTitle')}>
          {bridgeState?.error ?? t('cli.localStatusError')}
        </Callout>
      )}

      {runtimeStatus === 'stopped' && (
        <Callout tone="warning">{t('cli.localStoppedHint')}</Callout>
      )}

      {effective.on && cli?.available && !cli.status?.installed && (
        <div className="space-y-2 rounded-lg border border-divider p-3">
          <p className="text-body font-medium text-pn">{t('cli.stepInstall')}</p>
          <Button
            variant="primary"
            icon={cli.busy ? <Spinner size={15} /> : <Download aria-hidden="true" />}
            onClick={cli.install}
            disabled={cli.busy}
          >
            {t('cli.install')}
          </Button>
          {cli.error && (
            <Callout tone="danger">
              {cli.error === 'not_ours' ? t('cli.installNotOurs', { path: cli.status?.command ?? '~/.local/bin/pn' }) : t('cli.installFailed')}
            </Callout>
          )}
        </div>
      )}

      {effective.on && cli?.status?.installed && !cli.status.onPath && cli.status.pathLine && (
        <div className="space-y-1.5">
          <p className={SETTINGS_HELP}>{t('cli.pathHint')}</p>
          <TerminalBlock value={cli.status.pathLine} prompt copyLabel={t('common:actions.copy')} />
        </div>
      )}

      {effective.on && (
        <>
          <div className="space-y-2">
            <SectionEyebrow icon={Folder}>{t('cli.localSeeHeading')}</SectionEyebrow>
            <div className={SETTINGS_GROUP}>
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Robot aria-hidden="true" className="shrink-0 text-accent" />
                  <span className="truncate text-body font-medium text-pn">
                    {(effective.home && folderPaths.get(effective.home)) || t('cli.folderName')}
                  </span>
                </div>
                <Badge tone="neutral">{t('cli.localAgentLocked')}</Badge>
              </div>

              <div className="px-3.5 py-2.5">
                <Switch
                  label={t('cli.localUnfiled')}
                  checked={effective.scope.all || effective.scope.unfiled}
                  disabled={effective.scope.all}
                  onChange={(unfiled) => void saveAndSync({ ...effective, scope: { ...effective.scope, unfiled } })}
                />
              </div>

              {!effective.scope.all && extraFolders.map((f) => (
                <div key={f.id} className="flex items-center justify-between gap-3 px-3.5 py-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Folder aria-hidden="true" className="shrink-0 text-pn-muted" />
                    <span className="truncate text-body text-pn">{f.path}</span>
                  </div>
                  <CloseButton label={t('cli.localRemoveFolder', { name: f.path })} onClick={() => removeFolder(f.id)} />
                </div>
              ))}

              {!effective.scope.all && availableFolders.length > 0 && (
                <div className="px-3.5 py-2.5">
                  <Select
                    size="sm"
                    aria-label={t('cli.localAddFolder')}
                    value=""
                    onChange={(e) => addFolder(e.target.value)}
                  >
                    <option value="">{t('cli.localAddFolder')}</option>
                    {availableFolders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {folderPaths.get(f.id) ?? f.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              <div className="px-3.5 py-2.5">
                <Switch
                  label={t('tagsRail.notesTooltip')}
                  checked={effective.scope.all}
                  onChange={(all) => void saveAndSync({ ...effective, scope: { ...effective.scope, all } })}
                />
              </div>
            </div>
            <p className={SETTINGS_HELP}>{t('cli.localSeeHelp')}</p>
          </div>

          <div className="space-y-2">
            <SectionEyebrow icon={PencilSimple}>{t('cli.localDoHeading')}</SectionEyebrow>
            <div className={SETTINGS_GROUP}>
              <div className="px-3.5 py-2.5">
                <Switch
                  icon={<BookOpen />}
                  label={t('cli.localActRead')}
                  labelClassName={ROW_TITLE}
                  description={t('cli.localActReadHelp')}
                  checked
                  disabled
                  onChange={() => {}}
                />
              </div>
              <div className="px-3.5 py-2.5">
                <Switch
                  icon={<Plus />}
                  label={t('cli.localActAdd')}
                  labelClassName={ROW_TITLE}
                  checked={effective.can.add}
                  onChange={(add) => void saveAndSync({ ...effective, can: { ...effective.can, add } })}
                />
              </div>
              <div className="px-3.5 py-2.5">
                <Switch
                  icon={<Tag />}
                  label={t('cli.localActOrganize')}
                  labelClassName={ROW_TITLE}
                  description={t('cli.localActOrganizeHelp')}
                  checked={effective.can.organize}
                  onChange={(organize) => void saveAndSync({ ...effective, can: { ...effective.can, organize } })}
                />
              </div>
              <div className="px-3.5 py-2.5">
                <Switch
                  icon={<ImageIcon />}
                  label={t('cli.localActPictures')}
                  labelClassName={ROW_TITLE}
                  description={t('cli.localActPicturesHelp')}
                  checked={effective.can.pictures}
                  onChange={(pictures) => void saveAndSync({ ...effective, can: { ...effective.can, pictures } })}
                />
              </div>
              <div className="px-3.5 py-2.5">
                <Switch
                  icon={<PencilSimple />}
                  label={t('cli.localActEdit')}
                  labelClassName={ROW_TITLE}
                  description={t('cli.localActEditHelp')}
                  checked={effective.can.edit}
                  onChange={(edit) => void saveAndSync({ ...effective, can: { ...effective.can, edit } })}
                />
              </div>
              <div className="px-3.5 py-2.5">
                <Switch
                  icon={<Trash />}
                  label={t('cli.localActTrash')}
                  labelClassName={ROW_TITLE}
                  description={t('cli.localActTrashHelp')}
                  checked={effective.can.trash}
                  onChange={(trash) => void saveAndSync({ ...effective, can: { ...effective.can, trash } })}
                />
              </div>
            </div>
          </div>

          {!trayMode && (
            <Callout
              tone="info"
              action={onOpenSystem ? (
                <FeedbackButton action="open" onClick={onOpenSystem}>{t('cli.localOpenSystem')}</FeedbackButton>
              ) : undefined}
            >
              {t('cli.localTrayHint')}
            </Callout>
          )}
        </>
      )}

      {/* Three plain safety lines directly in the card (spec section 6). */}
      <ul className="space-y-1.5 rounded-lg bg-track px-3.5 py-2.5 text-help text-pn-muted">
        <li>{t('cli.localNoticeAi')}</li>
        <li>{t('cli.localNoticeUser')}</li>
        <li>{t('cli.localNoticeTray')}</li>
      </ul>

      {effective.on && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <SectionEyebrow>{t('settings:syncPanel.activity')}</SectionEyebrow>
            {recentLog.length > 0 && (
              <Button action="delete" onClick={() => void handleClearLog()}>
                {t('editor:doodle.clear')}
              </Button>
            )}
          </div>
          {recentLog.length === 0 ? (
            <p className={SETTINGS_HELP}>{t('cli.localActivityEmpty')}</p>
          ) : (
            <div className={`${SETTINGS_GROUP} max-h-60 overflow-y-auto`}>
              {recentLog.map((entry, idx) => {
                const label = METHOD_LABEL[entry.method] ?? entry.method;
                const target = entry.ids.length === 1
                  ? noteTitles.get(entry.ids[0]!) ?? folderPaths.get(entry.ids[0]!) ?? entry.ids[0]!.slice(0, 8)
                  : entry.ids.length > 1
                    ? t('settings:danger.unsyncedNotes', { count: entry.ids.length })
                    : entry.count !== undefined
                      ? t('settings:danger.unsyncedNotes', { count: entry.count })
                      : null;
                return (
                  <div key={`${entry.at}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-small">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-mono font-medium text-pn">{label}</span>
                      {entry.client && <Badge tone="neutral">{entry.client}</Badge>}
                      {target && <span className="truncate text-pn-muted">{target}</span>}
                    </div>
                    <span className="shrink-0 text-meta text-pn-muted">{formatRelative(entry.at)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
