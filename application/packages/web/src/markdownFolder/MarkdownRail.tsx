/**
 * The Markdown pillar's own rail, not the encrypted side's `FolderTree` and `TagsRail`,
 * which read synced `userSettings.folders` and gate edits behind the Pro upsell. This rail
 * derives everything from the scan and reaches nothing else. No CRUD: a rename moves files.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Folder, Hash } from '../icons';
import { OverflowTip } from '../OverflowTip';
import { SIDEBAR_ACTIVE, SIDEBAR_ICON_PX } from '../sidebarUI';
import { compareTagNames } from '../tagOrder';
import { SETTINGS_EYEBROW } from '../ui';
import type { DirectoryEntry } from './fileAccess';

/**
 * Indentation stops here, the tree does not. At the 240px default sidebar a sixth level
 * leaves no room for a name, so deeper folders keep this indent and a squeezed name shows
 * its full path on hover. Truncating the tree instead would hide files.
 */
const MAX_INDENT_LEVEL = 5;

interface FolderNode {
  /** Path with a trailing slash, matching `DirectoryEntry.dir`. `''` is root. */
  path: string;
  name: string;
  depth: number;
  /** Files at this exact path, not counting descendants - the number that
   *  answers "what will I see if I click this". */
  count: number;
}

/** Every directory that actually contains a file, flattened in display order.
 *
 *  Built from the entry paths rather than from a directory listing: a folder
 *  holding only images or only other folders is not something to offer, since
 *  clicking it would show an empty list. */
function buildTree(entries: DirectoryEntry[]): FolderNode[] {
  const counts = new Map<string, number>();
  for (const e of entries) {
    counts.set(e.dir, (counts.get(e.dir) ?? 0) + 1);
    // Register every ancestor so an intermediate folder that holds no files of
    // its own still appears and keeps the tree connected.
    const parts = e.dir.split('/').filter(Boolean);
    for (let i = 1; i < parts.length; i++) {
      const ancestor = `${parts.slice(0, i).join('/')}/`;
      if (!counts.has(ancestor)) counts.set(ancestor, 0);
    }
  }

  return [...counts.keys()]
    .sort((a, b) => a.localeCompare(b))
    .map((path) => {
      const parts = path.split('/').filter(Boolean);
      return {
        path,
        name: parts[parts.length - 1] ?? '',
        depth: parts.length,
        count: counts.get(path) ?? 0,
      };
    })
    .filter((n) => n.depth > 0);
}

export function MarkdownRail({
  entries,
  tags,
  selectedDir,
  onSelectDir,
  selectedTag,
  onSelectTag,
  section,
}: {
  entries: DirectoryEntry[];
  /** Tag to file-count, accumulated by the background index. Empty until it
   *  has read something, which is why the section hides rather than showing a
   *  misleading "no tags". */
  tags: Map<string, number>;
  selectedDir: string | null;
  onSelectDir: (dir: string | null) => void;
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
  /** Render only one half (for the collapsed rail flyout, which puts the
   *  section title in its own header). Omit for the full expanded rail. */
  section?: 'folders' | 'tags';
}) {
  const { t } = useTranslation('shell');
  const nodes = useMemo(() => buildTree(entries), [entries]);
  const sortedTags = useMemo(
    () => [...tags.entries()].sort((a, b) => b[1] - a[1] || compareTagNames(a[0], b[0])),
    [tags],
  );

  // The encrypted side has two row treatments: folder rows are `FolderTree`'s (glyph, count
  // and row height compact at `lg`), tag rows are `TagsRail`'s (nothing compacts). Only the
  // data is separate; the selected state is the shared `SIDEBAR_ACTIVE`, not a copy.
  // No caret column (the tree is flattened; indent is inline padding), no `...` button, and
  // a folder with no files of its own shows no count, not a "0" that reads as a failed scan.
  const selectedClass = (active: boolean) =>
    active
      ? SIDEBAR_ACTIVE
      : 'text-pn hover:bg-pn/5';
  const folderRowClass = (active: boolean) =>
    `w-full rounded text-row lg:text-compact font-medium transition flex items-center group ${selectedClass(active)}`;
  const tagRowClass = (active: boolean) =>
    `w-full rounded text-row font-medium transition flex items-center group ${selectedClass(active)}`;
  const folderInnerClass = 'flex-1 min-w-0 flex items-center gap-2 lg:gap-1.5 px-2 py-2 lg:py-1 text-start';
  const tagInnerClass = 'flex-1 min-w-0 flex items-center gap-2 px-2 py-2 text-start';
  const folderCountClass =
    'shrink-0 text-small lg:text-meta text-pn-muted tabular-nums ms-1 me-2 lg:me-1.5';
  const tagCountClass = 'shrink-0 text-small text-pn-muted tabular-nums ms-2 me-2';

  const showFolders = section !== 'tags';
  const showTags = section === 'tags' || (section === undefined && sortedTags.length > 0);

  return (
    <div className={`flex-1 min-h-0 overflow-y-auto ${section ? 'px-2 py-1.5' : 'px-3 pb-3'}`}>
      {showFolders && (
        <>
          {!section && (
            <p className={`${SETTINGS_EYEBROW} !font-normal !text-pn-muted px-2 pt-3 pb-1`}>
              {t('markdown.railFolders')}
            </p>
          )}
          <button type="button" onClick={() => onSelectDir(null)} className={folderRowClass(selectedDir === null)}>
            <span className={folderInnerClass}>
              <span className={`inline-flex shrink-0 ${selectedDir === null ? 'text-accent' : 'text-label'}`}>
                <Folder size={SIDEBAR_ICON_PX} />
              </span>
              <span className="truncate">{t('shell:filesList.menuAllFiles')}</span>
            </span>
            <span className={folderCountClass}>{entries.length}</span>
          </button>
          {/* `OverflowTip` rather than a native `title`, the same wrapper
              `FolderTree` puts on its row names (ui-patterns section 41). The tip
              carries the full PATH, not the name the row already shows, so it is
              never a repeat of visible text - but it is still gated on the name
              actually truncating, because that is the component's contract and a
              tip on every row of a fully-legible tree is noise. A deep folder whose
              name fits gets its location from the path chip on the list rows. */}
          {nodes.map((node) => (
            <OverflowTip key={node.path} text={node.path} className="block">
              <button
                type="button"
                onClick={() => onSelectDir(node.path)}
                className={folderRowClass(selectedDir === node.path)}
              >
                <span
                  className={folderInnerClass}
                  style={{ paddingInlineStart: `${8 + Math.min(node.depth - 1, MAX_INDENT_LEVEL) * 14}px` }}
                >
                  <span className={`inline-flex shrink-0 ${selectedDir === node.path ? 'text-accent' : 'text-label'}`}>
                    <Folder size={SIDEBAR_ICON_PX} />
                  </span>
                  <span className="truncate">{node.name}</span>
                </span>
                {node.count > 0 && <span className={folderCountClass}>{node.count}</span>}
              </button>
            </OverflowTip>
          ))}
        </>
      )}

      {showTags && (
        <>
          {!section && (
            <p className={`${SETTINGS_EYEBROW} !font-normal !text-pn-muted px-2 pt-4 pb-1`}>
              {t('markdown.railTags')}
            </p>
          )}
          {sortedTags.length === 0 && (
            <div className="text-compact text-pn-muted px-2 py-1">
              {t('tagsRail.noTagsYet')}
            </div>
          )}
          {/* Filter only. A rename here would rewrite front matter across every
              file carrying the tag - a bulk write, each subject to the
              never-clobber rule, any of which may have changed since the scan.
              Tag editing belongs per-note, on a file the user is looking at. */}
          {sortedTags.map(([tag, count]) => (
            <button
              key={tag}
              type="button"
              onClick={() => onSelectTag(selectedTag === tag ? null : tag)}
              className={tagRowClass(selectedTag === tag)}
            >
              <span className={tagInnerClass}>
                <span className="inline-flex shrink-0 text-accent">
                  <Hash size={SIDEBAR_ICON_PX} />
                </span>
                <span className="truncate">{tag}</span>
              </span>
              <span className={tagCountClass}>{count}</span>
            </button>
          ))}
        </>
      )}
    </div>
  );
}
