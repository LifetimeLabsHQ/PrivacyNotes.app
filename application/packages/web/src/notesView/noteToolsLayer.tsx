import { Suspense, type Dispatch, type SetStateAction } from 'react';
import { Trans } from 'react-i18next';
import type { TFunction } from 'i18next';
import { AmbiguousLinkModal } from '../AmbiguousLinkModal';
import { lazyModal } from '../chunkLoad';
import { ConfirmModal } from '../ConfirmModal';
import type { LocalNote } from '../db';
import { setPairHidden } from '../dismissedSuggestions';
import { resolveNoteLinkMatches } from '../noteLinks';
import { deriveDisplayTitle, noteLinkName } from '../notesViewUtils';
import { pluginsShown } from '../onDeviceAi';
import { PluginSheetHost } from '../plugins/PluginSheetHost';
import { suggestionPairKey } from '../relatedLoader';
import type { useTemplates } from '../templates/useTemplates';
import type { useSyncOrchestrator } from '../useSyncOrchestrator';
import type { Authed } from './shellTypes';
import type { useDisplayNotes } from './useDisplayNotes';
import type { useEditorJumps } from './useEditorJumps';
import type { useNoteIndexes } from './useNoteIndexes';
import type { useNoteLinks } from './useNoteLinks';
import type { useNoteLists } from './useNoteLists';
import type { useNoteReveal } from './useNoteNavigation';
import type { useSettingsDoors, useSettingsWrites } from './useSettingsDoors';
import type { useShellState, useSettingsState } from './useShellState';
import type { useTabActions } from './useTabActions';

const NoteIconPicker = lazyModal(() => import('../looks/NoteIconPicker').then((m) => m.NoteIconPicker));
const TemplateFillModalLazy = lazyModal(() => import('../templates/TemplateFillModal').then((m) => m.TemplateFillModal));

type AmbiguousLink = { title: string; heading: string | null } | null;

export function renderPluginSheet(args: Pick<ReturnType<typeof useNoteIndexes>, 'pluginRequest' | 'canStartCleanup'> & {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  auth: Authed;
  mutateSettings: ReturnType<typeof useSettingsWrites>['mutateSettings'];
  openInTab: ReturnType<typeof useTabActions>['openInTab'];
}) {
  const { shell, settingsBag, pluginRequest, canStartCleanup, auth, mutateSettings, openInTab } = args;
  const { selectedId, setShowUpgrade, setSettingsCategory, setSettingsRow, setShowSettings } = shell;
  const { notes, userSettings } = settingsBag;
  return pluginsShown() && (
    <PluginSheetHost
      noteId={pluginRequest?.noteId || selectedId}
      canStartCleanup={canStartCleanup}
      isPro={auth.isPro}
      onUpgrade={(trigger) => setShowUpgrade({ trigger })}
      onOpenCard={(setting) => {
        setSettingsCategory('downloads');
        setSettingsRow({ id: setting, tab: 'plugins' });
        setShowSettings(true);
      }}
      duplicates={{
        notes,
        folders: userSettings.folders,
        dismissed: userSettings.dismissedSuggestions,
        onNotDuplicates: (a, b) => mutateSettings((prev) => ({
          ...prev,
          dismissedSuggestions: setPairHidden(prev.dismissedSuggestions, suggestionPairKey(a, b), true),
        })),
        onOpenBoth: (a, b) => {
          setShowSettings(false);
          openInTab([a, b]);
        },
      }}
    />
  );
}

export function renderTemplateFill(args: { templates: ReturnType<typeof useTemplates>; t: TFunction<'notes'> }) {
  const { templates, t } = args;
  return templates.templateFill && (
    <Suspense fallback={null}>
      <TemplateFillModalLazy
        templateName={templates.templateFill.template.title.trim() || t('templates.untitled')}
        mode={templates.templateFill.mode}
        prompts={templates.templateFill.prompts}
        onSubmit={templates.handleFillSubmit}
        onCancel={templates.handleFillCancel}
      />
    </Suspense>
  );
}

export function renderAmbiguousLink(args: {
  wikiLinkAmbiguous: AmbiguousLink;
  liveNotes: ReturnType<typeof useNoteLists>['liveNotes'];
  isNoteLocked: (note: LocalNote) => boolean;
  folderNames: ReturnType<typeof useDisplayNotes>['folderNames'];
  setWikiLinkAmbiguous: Dispatch<SetStateAction<AmbiguousLink>>;
  selectedId: string | null;
  revealNote: ReturnType<typeof useNoteReveal>['revealNote'];
  setPendingHeading: ReturnType<typeof useEditorJumps>['setPendingHeading'];
}) {
  const {
    wikiLinkAmbiguous, liveNotes, isNoteLocked, folderNames, setWikiLinkAmbiguous, selectedId,
    revealNote, setPendingHeading,
  } = args;
  return wikiLinkAmbiguous !== null && (() => {
    const matches = resolveNoteLinkMatches(liveNotes, wikiLinkAmbiguous.title, (n) => noteLinkName(n, isNoteLocked(n)));
    if (matches.length === 0) return null;
    return (
      <AmbiguousLinkModal
        title={wikiLinkAmbiguous.title}
        matches={matches}
        isNoteLocked={isNoteLocked}
        folderNames={folderNames}
        onSelect={(match) => {
          const heading = wikiLinkAmbiguous.heading;
          setWikiLinkAmbiguous(null);
          if (match.id !== selectedId) revealNote(match);
          if (heading !== null) setPendingHeading({ noteId: match.id, heading });
        }}
        onClose={() => setWikiLinkAmbiguous(null)}
      />
    );
  })();
}

export function renderCreateLinkedNote(args: {
  wikiLinkCreatePending: string | null;
  t: TFunction<'notes'>;
  createNoteFromWikiLink: ReturnType<typeof useNoteLinks>['createNoteFromWikiLink'];
  setWikiLinkCreatePending: Dispatch<SetStateAction<string | null>>;
}) {
  const { wikiLinkCreatePending, t, createNoteFromWikiLink, setWikiLinkCreatePending } = args;
  return wikiLinkCreatePending !== null && (
    <ConfirmModal
      title={t('createNote.title')}
      confirmLabel={t('createNote.confirm')}
      variant="info"
      closeOnConfirm={false}
      onConfirm={() => void createNoteFromWikiLink(wikiLinkCreatePending, () => setWikiLinkCreatePending(null))}
      onClose={() => setWikiLinkCreatePending(null)}
    >
      <Trans
        i18nKey="notes:createNote.body"
        values={{ title: wikiLinkCreatePending }}
        components={{ highlight: <span className="font-medium text-pn" /> }}
      />
    </ConfirmModal>
  );
}

export function renderNoteIconPicker(args: {
  settingsDoors: ReturnType<typeof useSettingsDoors>;
  settingsBag: ReturnType<typeof useSettingsState>;
  isNoteLocked: (note: LocalNote) => boolean;
  mutateSettings: ReturnType<typeof useSettingsWrites>['mutateSettings'];
  runSync: ReturnType<typeof useSyncOrchestrator>['runSync'];
}) {
  const { settingsDoors, settingsBag, isNoteLocked, mutateSettings, runSync } = args;
  const { noteIconId, setNoteIconId, onNoteIconLocked } = settingsDoors;
  const { notes, userSettings } = settingsBag;
  return noteIconId && (() => {
    const note = notes.find(n => n.id === noteIconId);
    return note && (
      <Suspense fallback={null}>
        <NoteIconPicker
          key={note.id}
          note={note}
          name={deriveDisplayTitle(note, isNoteLocked(note))}
          onIconLocked={onNoteIconLocked}
          settings={userSettings}
          mutateSettings={mutateSettings}
          onSaved={() => void runSync()}
          onClose={() => setNoteIconId(null)}
        />
      </Suspense>
    );
  })();
}
