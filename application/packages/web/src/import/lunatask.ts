/** Lunatask desktop Data Export ZIP. CSV rows own identity, Markdown filenames
 *  point back to them. See tests/fixtures/importers/lunatask/lab.zip (2.1.29). */
import type JSZip from 'jszip';
import { buildContactBody, emptyContact, newContactField } from '../contactBody';
import { activeCustomHabits, addCustomHabit, customHabitsNow, CUSTOM_HABIT_NAME_MAX } from '../habitList';
import i18n from '../i18n';
import { TITLE_MAX_LENGTH } from '../itemLimits';
import { escapeMarkdownText } from '../markdownEscape';
import { noteLinkKey } from '../noteLinks';
import { oneLineTitle } from '../oneLineTitle';
import { isValidIsoDay } from '../taskReminderSyntax';
import type { TaskBody, TaskStep } from '../tasks/standaloneFormat';
import { foldForMatch } from '../textMatch';
import { defaultTrackerSettings, EMOTION_TAGS } from '../trackerTypes';
import { isUuid } from '../uuid';
import { withBareLinks } from './bareLinks';
import { mapOutsideCode, mapOutsideFences } from './codeSegments';
import { buildFolderTreeFromSegments, IMPORT_FOLDER_LIMIT } from './folderImport';
import { cleanPath, escapeTypedTags, isJunkEntry, normalizeTagList, noteLink } from './importHelpers';
import { untitledEntryTitle } from './journalImport';
import { linkifyMarkdown } from './linkify';
import { isoFromStamp, parseCsvRows } from './passwordCsv';
import type { ImportedNote, ImporterEntry, ParsedImport } from './types';
import { zipEntryText } from './zipEntry';
import { openZip } from './zipOpen';

const msg = (key: string, options: Record<string, unknown> = {}): string =>
  i18n.t(`importLog:lunatask.${key}`, options);

const tables = new Map([
  ['notes', 'id name notebook date_on tags created_at'],
  ['tasks', 'id name area goal status motivation eisenhower priority scheduled_on progress created_at'],
  ['journal', 'id date_on name'],
  ['people', 'id full_name first_name last_name relationship_strength relationship_direction last_reconnect_on next_reconnect_on'],
  ['activities', 'performed_on habit count'],
  ['moods', 'date_on mood energy_level busy_level feelings'],
]);
const moods = new Map([['Bad', 1], ['Sad', 3], ['Meh', 5], ['Good', 6], ['Happy', 8], ['Awesome', 10]]);
const priorities = new Map<string, 1 | 2 | 3>([['Highest', 1], ['High', 2], ['Low', 3], ['Lowest', 3]]);
const split = (value: string) => value.split(',').map(s => s.trim()).filter(Boolean);
const fieldLabel = (key: string) => key.charAt(0).toUpperCase() + key.slice(1).replaceAll('_', ' ');
type Get = (key: string) => string;

function person(headers: string[], row: string[], get: Get): string {
  const c = emptyContact();
  c.uid = 'lunatask:' + get('id').toLowerCase();
  c.first = get('first_name');
  c.last = get('last_name');
  const fields = [];
  for (const [i, label] of headers.entries()) {
    const value = row[i]?.trim();
    if (!value || !label) continue;
    const key = label.toLowerCase();
    if (['id', 'first_name', 'last_name', 'full_name'].includes(key)) continue;
    const item = { label: '', value };
    if (key === 'email') c.emails.push(item);
    else if (key === 'phone number' || key === 'phone') c.phones.push(item);
    else if (key === 'link' || key === 'url') c.urls.push(item);
    else if (key === 'social profile url') c.profiles.push(item);
    else if (key === 'birthday' || key === 'anniversary') c.dates.push({ label: key, value });
    else fields.push({ ...newContactField('text'), label: fieldLabel(label), value });
  }
  if (fields.length) c.sections.push({ id: crypto.randomUUID(), title: 'Lunatask', fields });
  return buildContactBody(c);
}

function task(note: ImportedNote, get: Get, warnings: Set<string>) {
  const steps: TaskStep[] = [];
  const description = mapOutsideFences(note.body, prose =>
    prose.replace(/^- \[([ xX])\] ([^\n]+)$/gm, (line, box: string, text: string) => {
      if (!text.trim() || text.length > TITLE_MAX_LENGTH) return line;
      steps.push({ id: crypto.randomUUID(), title: text.trim(), checked: box !== ' ' });
      return '';
    }).replace(/\n(?:[ \t]*\n){2,}/g, '\n\n'),
  ).trim();
  const day = get('scheduled_on');
  const meta = ['area', 'goal', 'status', 'motivation', 'eisenhower', 'priority', 'progress', 'scheduled_on']
    .filter(k => get(k)).map(k => fieldLabel(k) + ': ' + get(k));
  const full = note.title;
  if (full.length > TITLE_MAX_LENGTH) warnings.add(msg('longTitle'));
  note.title = full.slice(0, TITLE_MAX_LENGTH).replace(/[\uD800-\uDBFF]$/, '') || msg('untitledTask');
  const data: TaskBody = {
    v: 1, spaceId: 'personal', groupId: null, occurrence: 0,
    checked: get('status') === 'Done',
    priority: priorities.get(get('priority')),
    reminder: isValidIsoDay(day) ? { day } : undefined,
    steps: steps.length ? steps : undefined,
    notes: [full !== note.title ? full : '', description, meta.join('\n')].filter(Boolean).join('\n\n'),
  };
  note.type = 'taskItem';
  note.body = JSON.stringify(data);
  note.tags = normalizeTagList([get('area'), get('goal')]);
}

function journal(day: string, title: string, sourceKey: string): ImportedNote {
  const date = new Date(day + 'T12:00:00');
  const at = date.toISOString();
  return { type: 'journal', title: title || untitledEntryTitle(date), sourceKey, body: '', tags: [],
    createdAt: at, updatedAt: at, trackers: { journalDate: day } };
}

export const parseLunatask = withBareLinks(async (file: File, onProgress?: (s: string) => void): Promise<ParsedImport> => {
  if (!/\.zip$/i.test(file.name)) throw new Error(msg('invalid'));
  onProgress?.(i18n.t('importLog:shared.readingZip'));
  const zip = await openZip(file);
  const files = new Map<string, JSZip.JSZipObject>();
  const roots = new Set<string>();
  for (const entry of Object.values(zip.files)) {
    const path = cleanPath(entry.unsafeOriginalName ?? entry.name);
    if (!path || entry.dir || isJunkEntry(path)) continue;
    const name = path.split('/').pop()!;
    if (name.endsWith('.csv') && tables.has(name.slice(0, -4))) roots.add(path.slice(0, -name.length));
    const key = name.endsWith('.md') ? path.slice(0, -name.length) + name.toLowerCase() : path;
    if (files.has(key)) throw new Error(msg('invalid'));
    files.set(key, entry);
  }
  if (roots.size !== 1) throw new Error(msg('invalid'));
  const root = [...roots][0]!;
  const notes: ImportedNote[] = [];
  const warnings = new Set<string>();
  const transforms: string[] = [];
  const days = new Map<string, ImportedNote>();
  const ids = new Set<string>();
  const titles = new Map<string, string>();
  const names = new Set<string>();
  const ambiguous = new Set<string>();
  const markdown = new Set<string>();
  const original = customHabitsNow();
  let habits = original;
  const fallback = new Date().toISOString();
  let skipped = 0, links = 0, unresolved = 0;

  function convertLinks(body: string) {
    if (!/lunatask:\/\//i.test(body)) return body;
    return mapOutsideCode(body, prose => prose.replace(/(?<!!)\[([^[\]\n]*)\]\(lunatask:\/\/notes\/([\da-f-]+)\)/gi,
      (all, label: string, id: string) => {
        const target = titles.get(id.toLowerCase());
        if (!target || ambiguous.has(noteLinkKey(target))) { unresolved++; return all; }
        links++;
        return noteLink(target, label);
      }), 'links');
  }

  // Read the journal before daily tables regardless of ZIP entry order. Only
  // the first entry on a day owns readings shared by all of that day's entries.
  for (const [kind, schema] of tables) {
    const csv = files.get(root + kind + '.csv');
    if (!csv) continue;
    const [headers, ...rows] = parseCsvRows(await zipEntryText(csv), ',');
    const columns = new Map<string, number>();
    headers?.forEach((h, i) => {
      if (!columns.has(h.trim())) columns.set(h.trim(), i);
    });
    if (!headers || !schema.split(' ').every(k => columns.has(k))) {
      warnings.add(msg('table', { file: kind + '.csv' }));
      continue;
    }
    for (const row of rows) {
      if (!row.some(Boolean)) continue;
      if (row.length !== headers.length) { skipped++; continue; }
      const get = (key: string) => row[columns.get(key) ?? -1]?.trim() ?? '';
      const day = get('date_on') || get('performed_on');
      if (['journal', 'activities', 'moods'].includes(kind) && !isValidIsoDay(day)) { skipped++; continue; }
      if (kind === 'activities' || kind === 'moods') {
        const habit = get('habit');
        const count = get('count');
        if (kind === 'activities' && (!habit || !/^\d+$/.test(count))) { skipped++; continue; }
        let entry = days.get(day);
        if (!entry) {
          entry = journal(day, '', kind + ':' + day);
          days.set(day, entry);
          notes.push(entry);
        }
        if (kind === 'moods' && entry.sourceKey === 'activities:' + day) entry.sourceKey = 'check-in:' + day;
        const t = entry.trackers!;
        const lines: string[] = [];
        if (kind === 'activities') {
          let id = activeCustomHabits(habits).find(h => foldForMatch(h.name) === foldForMatch(habit))?.id;
          if (!id && habit.length <= CUSTOM_HABIT_NAME_MAX) {
            const added = addCustomHabit(habits, habit, 'build');
            if (added) { habits = added.list; id = added.id; }
          }
          if (id) t.habits = { ...(t.habits as Record<string, boolean>), [id]: Number(count) > 0 };
          else warnings.add(msg('text'));
          lines.push(habit + ': ' + count);
        } else {
          const mood = moods.get(get('mood'));
          if (mood) t.mood = mood;
          else if (get('mood')) { lines.push(get('mood')); warnings.add(msg('text')); }
          const feelings = split(get('feelings'));
          const known = feelings.filter(f => EMOTION_TAGS.some(e => e.key === f));
          if (known.length) t.emotions = known;
          if (feelings.length > known.length) lines.push(get('feelings'));
          for (const k of ['energy_level', 'busy_level']) {
            const value = get(k);
            if (!value) continue;
            if (k === 'energy_level' && /^(?:100|\d{1,2})%$/.test(value)) t.energy = Math.round(parseInt(value, 10) / 10);
            lines.push(fieldLabel(k) + ': ' + value);
          }
        }
        if (lines.length) entry.body += (entry.body ? '\n\n' : '') + lines.map(s => escapeMarkdownText(oneLineTitle(s))).join('\n\n');
        continue;
      }
      const id = get('id').toLowerCase();
      const sourceKey = kind + ':' + id;
      if (!isUuid(id) || ids.has(sourceKey)) { skipped++; continue; }
      ids.add(sourceKey);
      const title = oneLineTitle(kind === 'people'
        ? get('full_name') || [get('first_name'), get('last_name')].filter(Boolean).join(' ')
        : get('name'));
      const stamp = get('created_at');
      const at = isValidIsoDay(stamp.slice(0, 10)) && isoFromStamp(stamp) || fallback;
      const n: ImportedNote = kind === 'journal' ? journal(day, title, sourceKey)
        : { title, body: '', tags: [], createdAt: at, updatedAt: at, sourceKey };
      if (kind === 'people') {
        n.type = 'contact';
        n.body = person(headers, row, get);
      } else {
        const path = root + (kind === 'tasks' ? 'task-notes' : kind) + '/' + id + '.md';
        const md = files.get(path);
        if (md) {
          markdown.add(kind);
          n.body = escapeTypedTags((await zipEntryText(md)).replace(/\r\n?/g, '\n'));
          files.delete(path);
        }
        if (kind === 'tasks') {
          // All note titles are indexed before the first task is read.
          n.body = linkifyMarkdown(convertLinks(n.body));
          task(n, get, warnings);
        }
        if (kind === 'journal' && !days.has(day)) days.set(day, n);
        if (kind === 'notes') {
          n.tags = normalizeTagList(split(get('tags')));
          if (get('notebook')) n.folderPath = [get('notebook')];
          if (day) n.body = [escapeMarkdownText(oneLineTitle(day)), n.body].filter(Boolean).join('\n\n');
          titles.set(id, title);
          const key = noteLinkKey(title);
          if (names.has(key)) ambiguous.add(key);
          names.add(key);
        }
      }
      notes.push(n);
    }
  }
  if (!notes.length) throw new Error(msg('invalid'));
  const { folders, keyToFolderId } = buildFolderTreeFromSegments([...new Set(notes.flatMap(n => n.folderPath ?? []))]
    .map(key => ({ key, segments: [key] })));
  for (const n of notes) {
    if (n.folderPath) n.folderId = keyToFolderId.get(n.folderPath[0]!) ?? null;
    if (n.type && n.type !== 'journal') continue;
    n.body = convertLinks(n.body);
  }
  if (links) transforms.push(i18n.t('importLog:shared.noteLinks', { count: links }));
  if (unresolved) warnings.add(msg('links', { count: unresolved }));
  if (skipped) warnings.add(msg('skipped', { count: skipped }));
  if (notes.some(n => n.type === 'contact')) warnings.add(msg('people'));
  if (titles.size) warnings.add(msg('omissions'));
  if ((titles.size && !markdown.has('notes')) || (!markdown.has('journal') && notes.some(n => n.sourceKey?.startsWith('journal:')))) {
    warnings.add(msg('bodies'));
  }
  const overflow = notes.filter(n => n.folderPath && !n.folderId).length;
  if (overflow) warnings.add(i18n.t('importLog:privacynotes.folderOverflow', { count: overflow, limit: IMPORT_FOLDER_LIMIT }));
  if ([...files.keys()].some(p => p.startsWith(root) && /^(notes|journal|task-notes)\/.*\.md$/i.test(p.slice(root.length)))) warnings.add(msg('orphan'));
  const customHabits = habits.slice(original.length);
  const result: ParsedImport = { source: 'lunatask', formatLabel: 'ZIP', notes, warnings: [...warnings], transforms, folders };
  if (customHabits.length) {
    // The settings merge only updates a checklist that still has its defaults.
    const fresh = defaultTrackerSettings();
    result.settings = { customHabits, trackerSetup: {
      activeBuiltins: [...fresh.activeBuiltins, 'habits'],
      habits: [...fresh.habits, ...customHabits.map(h => h.id)],
    } };
  }
  return result;
});

export const lunataskImporter: ImporterEntry = {
  id: 'lunatask',
  label: 'Lunatask',
  description:
    'In the Lunatask desktop app, open Settings, select Export and click Export data. Select the .zip to import notes, tasks, journal entries, habits, moods and people.',
  accept: '.zip',
  enabled: true,
  sourceTag: 'lunatask',
  parse: parseLunatask,
  group: 'notes',
  icon: { src: '/help/icons/lunatask.webp' },
  labelKey: null,
  descKey: 'sourceDesc.lunatask',
  fileTypes: '.zip',
  guide: 'lunatask',
  searchKeywords: 'luna task tasks journals mood habits people contacts',
};
