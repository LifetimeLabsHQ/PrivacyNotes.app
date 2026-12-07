/**
 * `privacynotes`: the process side. Reads stdin, files and the config file, draws each
 * result as a card (ui.ts), and exits with the codes of `core.ts`. The code
 * for `privacynotes login` is read from a prompt or a pipe, never from the arguments,
 * so it stays out of the shell history. The config file holds a token that
 * can only add notes; it is written with mode 0600.
 *
 * Local commands (`ls`, `search`, `cat`, `folders`, `tags`, `mv`, `tag`, `edit`,
 * `rm`, `restore`, `status`, `mcp`, and local-first `save`) talk to the running,
 * unlocked desktop app over the local bridge (`bridge.ts`) and work without `cli.json`.
 *
 * Spec: docs/internal/plans/agent-cli.md (section 3.5); docs/internal/specs/cli-local-access.md (section 3)
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, constants as fsConstants, existsSync, fchmodSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { INBOX_NOTE_LIMITS } from '@notes/shared/extension';
import { bridgeCall, readLocalImageFile, saveWithBridgeFallback } from './bridge';
import { buildNote, CliError, EXIT, forget, HELP, login, notConnected, parseArgs, parseConnection, save, splitFolderCreateTarget, type Connection, type Fetch, type PendingLogin, type PendingStore } from './core';
import { handleMcpLine } from './mcp';
import { ago, catBody, chips, formatBytes, formatNoteRows, kv, renderCard, sizeBar, wantsColor, type Card, type Row, type Style } from './ui';

declare const __PN_VERSION__: string;

const FUNCTIONS_URL = process.env.PN_FUNCTIONS_URL || 'https://sync.privacynotes.app/functions/v1';

function configPath(): string {
  if (process.platform === 'win32') {
    return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'PrivacyNotes', 'cli.json');
  }
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'privacynotes', 'cli.json');
}

function readConnection(): Connection | null {
  try {
    return parseConnection(JSON.parse(readFileSync(configPath(), 'utf8')));
  } catch {
    return null;
  }
}

function writeConnection(c: Connection): void {
  const path = configPath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(c, null, 2)}\n`, { mode: 0o600 });
  if (process.platform !== 'win32') chmodSync(path, 0o600);
}

function removeConnection(): void {
  rmSync(configPath(), { force: true });
}

/** The token of a login that got no answer, beside the config file with the
 *  same mode, so `privacynotes login` with the same code sends it again. */
const pendingLogin: PendingStore = {
  read: () => {
    try {
      const got = JSON.parse(readFileSync(join(dirname(configPath()), 'login-pending.json'), 'utf8')) as Partial<PendingLogin>;
      return typeof got.code === 'string' && typeof got.token === 'string' ? { code: got.code, token: got.token } : null;
    } catch {
      return null;
    }
  },
  write: (pending) => {
    const path = join(dirname(configPath()), 'login-pending.json');
    if (!pending) return rmSync(path, { force: true });
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, `${JSON.stringify(pending)}\n`, { mode: 0o600 });
    if (process.platform !== 'win32') chmodSync(path, 0o600);
  },
};

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function readBodyInput(file: string | undefined, example: string): Promise<string> {
  if (file && file !== '-') {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      throw new CliError(EXIT.input, 'cannot_read', 'CANNOT READ', `privacynotes cannot read ${file}.`, 'check the path');
    }
  }
  if (!process.stdin.isTTY) {
    return readStdin();
  }
  throw new CliError(EXIT.input, 'no_input', 'NOTHING TO READ', 'Name a file, or pipe Markdown in.', example);
}

const style = (stream: NodeJS.WriteStream, json: boolean): Style => ({
  color: !json && wantsColor(stream.isTTY, process.env),
  columns: stream.columns || 60,
});

async function readCode(): Promise<string> {
  if (!process.stdin.isTTY) return (await readStdin()).trim();
  const prompt: Card = {
    tone: 'brand',
    badge: '◆ PrivacyNotes',
    rows: [[['Connect this computer', 'bold']], [['Paste the code from Settings › CLI', 'dim']]],
  };
  process.stderr.write(`\n${renderCard(prompt, style(process.stderr, false))}\n`);
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(wantsColor(process.stderr.isTTY, process.env) ? '  \u001b[38;5;141m›\u001b[0m ' : '> ')).trim();
  } catch {
    // The input ended before a line came (Ctrl+D, or a closed pipe).
    throw new CliError(EXIT.input, 'no_code', 'NO CODE', 'No code was typed.', 'run privacynotes login again and paste the code');
  } finally {
    rl.close();
  }
}

const fetchFn: Fetch = (url, init) => fetch(url, init);

/** One result: a card for a person, JSON for a script. */
function show(json: boolean, value: Record<string, unknown>, card: Card): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(value)}\n`);
    return;
  }
  const s = style(process.stdout, false);
  process.stdout.write(s.color ? `\n${renderCard(card, s)}\n\n` : `${renderCard(card, s)}\n`);
}

interface WireNoteListItem {
  id: string;
  title: string;
  type: string;
  tags: string[];
  inlineTags: string[];
  folder: { id: string | null; path: string };
  createdAt: string;
  editedAt: string;
  rev: string;
  readOnly: boolean;
  pinned: boolean;
  archived: boolean;
  trashed: boolean;
  preview: string;
  bytes: number;
}

interface WireNoteFull extends Omit<WireNoteListItem, 'preview' | 'bytes'> {
  markdown: string;
  images?: { id: string; alt: string }[];
}

interface WireStatus {
  account: string;
  on: boolean;
  scope: { all: boolean; unfiled: boolean; folders: { id: string; path: string }[] };
  can: { read: boolean; add: boolean; organize: boolean; edit: boolean; trash: boolean; pictures?: boolean };
}

async function main(argv: string[], json: { on: boolean }): Promise<number> {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) {
    throw new CliError(EXIT.input, 'old_node', 'NODE TOO OLD', `privacynotes needs Node.js 20 or newer. This is ${process.versions.node}.`, 'update Node.js');
  }
  const args = parseArgs(argv);
  json.on = args.json;
  if (args.version) {
    process.stdout.write(`${__PN_VERSION__}\n`);
    return EXIT.ok;
  }
  if (args.help || args.command === null || args.command === 'help') {
    process.stdout.write(`${HELP}\n`);
    return EXIT.ok;
  }

  if (args.command === 'login') {
    const code = await readCode();
    const label = `Command line on ${hostname() || 'this computer'}`;
    const c = await login(fetchFn, FUNCTIONS_URL, code, label, __PN_VERSION__, (n) => new Uint8Array(randomBytes(n)), pendingLogin);
    writeConnection(c);
    show(args.json, { connected: true, label: c.label }, {
      tone: 'ok',
      badge: '✓ CONNECTED',
      rows: [kv('computer', [c.label]), kv('folder', ['Agent']), kv('account', [shortId(c.account), 'dim'])],
      footer: [['Try it: ', 'dim'], ['echo "# Hello" | privacynotes save', 'accent']],
    });
    return EXIT.ok;
  }

  if (args.command === 'status') {
    const c = readConnection();
    let local: WireStatus | null = null;
    try {
      local = await bridgeCall<WireStatus>('status', {}, 'cli');
    } catch {
      local = null;
    }
    const allowedActions = local
      ? [
        local.can.read ? 'read' : null,
        local.can.add ? 'add' : null,
        local.can.organize ? 'organize' : null,
        local.can.edit ? 'edit' : null,
        local.can.trash ? 'trash' : null,
        local.can.pictures ? 'pictures' : null,
      ].filter((x): x is string => x !== null)
      : [];
    const scopeLabel = local
      ? local.scope.all
        ? 'all notes'
        : [
          ...local.scope.folders.map((f) => f.path || f.id),
          ...(local.scope.unfiled ? ['outside folders'] : []),
        ].join(', ') || 'none'
      : 'none';
    const rows: Row[] = [
      c
        ? kv('cloud', ['connected', 'ok'], [` (${c.label})`, 'dim'])
        : kv('cloud', ['not connected', 'dim']),
      ...(c
        ? [
          c.lastSave
            ? kv('last save', [c.lastSave.title || 'Untitled'], [`, ${ago(c.lastSave.at, new Date())}`, 'dim'])
            : kv('last save', ['none yet', 'dim']),
        ]
        : []),
      local && local.on
        ? kv('local', ['reachable', 'ok'], [` (${local.account.slice(0, 8)})`, 'dim'])
        : kv('local', ['not reachable', 'dim']),
      ...(local && local.on
        ? [
          kv('scope', [scopeLabel]),
          kv('allowed', [allowedActions.join(', ') || 'none']),
        ]
        : []),
    ];
    show(
      args.json,
      {
        connected: Boolean(c),
        ...(c ? { label: c.label, account: c.account.slice(0, 8), lastSave: c.lastSave ?? null } : {}),
        local: local && local.on
          ? {
            reachable: true,
            account: local.account.slice(0, 8),
            scope: local.scope,
            can: local.can,
          }
          : { reachable: false },
      },
      {
        tone: 'brand',
        badge: '● STATUS',
        rows,
      },
    );
    return EXIT.ok;
  }

  if (args.command === 'logout') {
    const c = readConnection();
    if (!c) {
      show(args.json, { connected: false }, { tone: 'brand', badge: '● STATUS', rows: [kv('state', ['not connected', 'dim'])] });
      return EXIT.ok;
    }
    const forgotten = await forget(fetchFn, FUNCTIONS_URL, c);
    removeConnection();
    show(args.json, { connected: false, serverForgot: forgotten }, {
      tone: 'ok',
      badge: '✓ DISCONNECTED',
      rows: [kv('computer', [c.label])],
      footer: forgotten
        ? [['The token is gone from the server too.', 'dim']]
        : [['No answer from the server: ', 'dim'], ['remove it in Settings › CLI', 'warn']],
    });
    return EXIT.ok;
  }

  if (args.command === 'save') {
    if (args.attach.length > 30) {
      throw new CliError(EXIT.input, 'bad_option', 'TOO MANY PICTURES', 'At most 30 pictures can be attached in one save.');
    }
    if (args.attach.length > 1 && args.alt !== undefined) {
      throw new CliError(EXIT.input, 'bad_option', 'BAD INPUT', '--alt can only be used with a single --attach.', 'use privacynotes attach <note-id> <file> --alt "..." for extra pictures');
    }
    // Validate all local pictures first so bad paths or unsupported files fail before saving the note.
    const attachments = args.attach.map((filePath) => readLocalImageFile(filePath));
    const markdown = await readBodyInput(args.positional[0], 'privacynotes save note.md');
    // Validate limits locally before touching the bridge or server.
    const checked = buildNote(markdown, { title: args.title, tags: args.tags, id: randomUUID(), now: new Date() });
    const c = readConnection();
    if (attachments.length > 0) {
      // Pre-check local access, account match, and Pictures permission before
      // creating the note so a refused attach never leaves behind an orphan text-only note.
      const st = await bridgeCall<WireStatus>('status', c ? { account: c.account } : {}, 'cli');
      if (!st.on) {
        throw new CliError(
          EXIT.notConnected,
          'unreachable',
          'NOT RUNNING',
          'Local access is switched off in PrivacyNotes.',
          'Turn on local access in Settings > CLI on this computer',
        );
      }
      if (!st.can.pictures) {
        throw new CliError(
          EXIT.refused,
          'not_allowed',
          'NOT ALLOWED',
          'Pictures is switched off for local access on this computer.',
          'Turn on Pictures in Settings > CLI on this computer',
        );
      }
    }
    const res = await saveWithBridgeFallback({
      markdown: checked.markdown,
      ...(args.title !== undefined ? { title: args.title } : {}),
      tags: checked.tags,
      ...(args.folder !== undefined ? { folder: args.folder } : {}),
      hasAttachments: attachments.length > 0,
      client: 'cli',
      connection: c,
      callBridge: (m, p, cl) => bridgeCall(m, p, cl),
      saveCloud: async () => {
        if (!c) throw notConnected();
        const saved = await saveCloudNote(c, { markdown: checked.markdown, title: args.title, tags: checked.tags });
        return {
          id: saved.id,
          title: saved.title,
          tags: saved.tags,
          bytes: Buffer.byteLength(saved.markdown, 'utf8'),
        };
      },
    });
    const attached: { imageId: string; ref: string; rev: string; mimeType: string; bytes: number }[] = [];
    for (const img of attachments) {
      try {
        const a = await bridgeCall<{ noteId: string; imageId: string; ref: string; rev: string; mimeType: string; bytes: number }>(
          'notes.attachImage',
          {
            noteId: res.id,
            data: img.data,
            filename: img.filename,
            ...(attachments.length === 1 && args.alt !== undefined ? { alt: args.alt } : {}),
          },
          'cli',
        );
        attached.push({ imageId: a.imageId, ref: a.ref, rev: a.rev, mimeType: a.mimeType, bytes: a.bytes });
      } catch (err) {
        if (err instanceof CliError) {
          throw new CliError(
            err.code,
            err.id,
            err.title,
            `Note saved (${res.id}), but attaching ${img.filename} failed: ${err.detail}`,
            err.fix ?? `retry with: privacynotes attach ${res.id} ${img.filename}`,
            { ...(err.extra ?? {}), noteId: res.id, attached },
          );
        }
        throw err;
      }
    }
    const size = res.bytes > INBOX_NOTE_LIMITS.bodyBytes * 0.05
      ? kv('size', ...sizeBar(res.bytes, INBOX_NOTE_LIMITS.bodyBytes), [`  ${formatBytes(res.bytes)} of ${formatBytes(INBOX_NOTE_LIMITS.bodyBytes)}`, 'dim'])
      : kv('size', [formatBytes(res.bytes)]);
    const folderLabel = res.via === 'app' ? (res.folder?.path || 'Outside folders') : 'Agent';
    const pictureRows: Row[] = attached.map((a, idx) =>
      kv(idx === 0 ? (attached.length === 1 ? 'picture' : 'pictures') : '', [a.imageId], [` (${formatBytes(a.bytes)})`, 'dim']),
    );
    show(
      args.json,
      {
        ...(res.via === 'app' ? { noteId: res.id, id: res.id } : { id: res.id }),
        title: res.title,
        tags: res.tags,
        bytes: res.bytes,
        ...(res.folder ? { folder: res.folder } : {}),
        ...(attached.length > 0 ? { images: attached } : {}),
        via: res.via,
      },
      {
        tone: 'ok',
        badge: '✓ SAVED',
        rows: [
          [[res.title || 'Untitled', 'bold']],
          [['']],
          ...(res.via === 'app' ? [kv('id', [res.id, 'dim'])] : []),
          kv('folder', [folderLabel]),
          ...(res.tags.length ? [kv('tags', ...chips(res.tags))] : []),
          size,
          ...pictureRows,
        ],
        footer: res.via === 'app'
          ? [['Saved in PrivacyNotes', 'ok']]
          : [['Encrypted on this computer', 'dim'], [' · ', 'dim'], ['shows after the next sync', 'ok']],
      },
    );
    return EXIT.ok;
  }

  if (args.command === 'ls') {
    const params: Record<string, unknown> = {
      ...(args.folder !== undefined ? { folder: args.folder } : {}),
      ...(args.tags.length > 0 ? { tag: args.tags[0] } : {}),
      ...(args.type !== undefined ? { type: args.type } : {}),
      ...(args.archived ? { archived: true } : {}),
      ...(args.trashed ? { trashed: true } : {}),
      ...(args.limit !== undefined ? { limit: args.limit } : {}),
      ...(args.cursor !== undefined ? { cursor: args.cursor } : {}),
    };
    const res = await bridgeCall<{ notes: WireNoteListItem[]; nextCursor: string | null }>('notes.list', params, 'cli');
    show(args.json, res as unknown as Record<string, unknown>, {
      tone: 'brand',
      badge: `● NOTES (${res.notes.length})`,
      rows: formatNoteRows(res.notes),
      ...(res.nextCursor ? { footer: [['More available: ', 'dim'], [`--cursor ${res.nextCursor}`, 'accent']] } : {}),
    });
    return EXIT.ok;
  }

  if (args.command === 'search') {
    const query = args.positional.join(' ').trim();
    if (!query) {
      throw new CliError(EXIT.input, 'bad_request', 'MISSING QUERY', 'Provide text to search for.', 'privacynotes search "meeting notes"');
    }
    const params: Record<string, unknown> = {
      query,
      ...(args.limit !== undefined ? { limit: args.limit } : {}),
      ...(args.archived ? { archived: true } : {}),
    };
    const res = await bridgeCall<{ notes: WireNoteListItem[] }>('notes.search', params, 'cli');
    show(args.json, res as unknown as Record<string, unknown>, {
      tone: 'brand',
      badge: `● SEARCH (${res.notes.length})`,
      rows: formatNoteRows(res.notes),
    });
    return EXIT.ok;
  }

  if (args.command === 'cat') {
    const id = args.positional[0]?.trim();
    if (!id) {
      throw new CliError(EXIT.input, 'bad_request', 'MISSING ID', 'Name the note id to read.', 'privacynotes cat <id>');
    }
    const note = await bridgeCall<WireNoteFull>('notes.read', { id }, 'cli');
    if (args.json) {
      process.stdout.write(`${JSON.stringify(note)}\n`);
    } else {
      const out = note.markdown.endsWith('\n') || note.markdown.length === 0 ? note.markdown : `${note.markdown}\n`;
      process.stdout.write(catBody(out, process.stdout.isTTY));
    }
    return EXIT.ok;
  }

  if (args.command === 'folders') {
    const sub = args.positional[0];
    if (!sub) {
      const res = await bridgeCall<{ folders: { id: string; path: string }[]; unfiled: boolean }>('folders.list', {}, 'cli');
      const rows: Row[] = [];
      for (const f of res.folders) {
        rows.push([[f.path || f.id, 'bold']], [[f.id, 'dim']]);
      }
      if (res.unfiled) rows.push([['/ (outside folders)', 'dim']]);
      if (rows.length === 0) rows.push([['No folders in scope.', 'dim']]);
      show(args.json, res as unknown as Record<string, unknown>, {
        tone: 'brand',
        badge: `● FOLDERS (${res.folders.length})`,
        rows,
      });
      return EXIT.ok;
    }
    if (sub === 'create') {
      const target = args.positional[1];
      if (!target) {
        throw new CliError(EXIT.input, 'bad_request', 'MISSING NAME', 'Name the folder to create.', 'privacynotes folders create Work/Q4');
      }
      const params = splitFolderCreateTarget(target, args.parent);
      const res = await bridgeCall<{ id: string; name: string; parentId: string | null; path: string }>('folders.create', params, 'cli');
      show(args.json, res as unknown as Record<string, unknown>, {
        tone: 'ok',
        badge: '✓ FOLDER CREATED',
        rows: [
          kv('folder', [res.path || res.name, 'bold']),
          kv('id', [res.id, 'dim']),
        ],
      });
      return EXIT.ok;
    }
    if (sub === 'rename') {
      const folder = args.positional[1]?.trim();
      const name = args.positional[2]?.trim();
      if (!folder || !name) {
        throw new CliError(EXIT.input, 'bad_request', 'BAD INPUT', 'Name the folder and its new name.', 'privacynotes folders rename Work Projects');
      }
      const res = await bridgeCall<{ id: string; name: string; parentId: string | null; path: string }>('folders.rename', { folder, name }, 'cli');
      show(args.json, res as unknown as Record<string, unknown>, {
        tone: 'ok',
        badge: '✓ FOLDER RENAMED',
        rows: [
          kv('folder', [res.path || res.name, 'bold']),
          kv('id', [res.id, 'dim']),
        ],
      });
      return EXIT.ok;
    }
    if (sub === 'rm' || sub === 'delete') {
      const folder = args.positional[1]?.trim();
      if (!folder) {
        throw new CliError(EXIT.input, 'bad_request', 'MISSING FOLDER', 'Name the folder to delete.', 'privacynotes folders rm Work/Old');
      }
      const res = await bridgeCall<{ id: string; path: string }>('folders.delete', { folder }, 'cli');
      show(args.json, res as unknown as Record<string, unknown>, {
        tone: 'ok',
        badge: '✓ FOLDER DELETED',
        rows: [
          kv('folder', [res.path || folder, 'bold']),
          kv('id', [res.id, 'dim']),
        ],
      });
      return EXIT.ok;
    }
    throw new CliError(EXIT.input, 'unknown_command', 'UNKNOWN SUBCOMMAND', `privacynotes folders does not know "${sub}".`, 'privacynotes folders [create|rename|rm]');
  }

  if (args.command === 'tags') {
    const res = await bridgeCall<{ tags: { tag: string; count: number }[] }>('tags.list', {}, 'cli');
    const rows: Row[] = res.tags.length === 0
      ? [[['No tags on notes in scope.', 'dim']]]
      : res.tags.map((t) => [[`#${t.tag}`, 'accent'], [`  ${t.count}`, 'dim']]);
    show(args.json, res as unknown as Record<string, unknown>, {
      tone: 'brand',
      badge: `● TAGS (${res.tags.length})`,
      rows,
    });
    return EXIT.ok;
  }

  if (args.command === 'mv') {
    const ids = args.positional.filter(Boolean);
    if (ids.length === 0 || args.to === undefined) {
      throw new CliError(EXIT.input, 'bad_request', 'BAD INPUT', 'Name at least one note id and a destination with --to.', 'privacynotes mv <id> --to Work');
    }
    const res = await bridgeCall<{ ids: string[]; folder: { id: string | null; path: string } }>('notes.move', { ids, to: args.to }, 'cli');
    show(args.json, res as unknown as Record<string, unknown>, {
      tone: 'ok',
      badge: '✓ MOVED',
      rows: [
        kv('notes', [`${res.ids.length}`]),
        kv('folder', [res.folder.path || 'Outside folders']),
      ],
    });
    return EXIT.ok;
  }

  if (args.command === 'tag') {
    const ids = args.positional.filter(Boolean);
    if (ids.length === 0 || (args.add.length === 0 && args.remove.length === 0)) {
      throw new CliError(EXIT.input, 'bad_request', 'BAD INPUT', 'Name at least one note id and --add or --remove.', 'privacynotes tag <id> --add work');
    }
    const res = await bridgeCall<{ ids: string[]; inline?: string[] }>('notes.tag', {
      ids,
      ...(args.add.length > 0 ? { add: args.add } : {}),
      ...(args.remove.length > 0 ? { remove: args.remove } : {}),
    }, 'cli');
    const rows: Row[] = [kv('notes', [`${res.ids.length}`])];
    if (args.add.length > 0) rows.push(kv('added', ...chips(args.add)));
    if (args.remove.length > 0) rows.push(kv('removed', ...chips(args.remove)));
    if (res.inline && res.inline.length > 0) {
      rows.push(kv('inline', [`kept in body: ${res.inline.map((t) => `#${t}`).join(', ')}`, 'warn']));
    }
    show(args.json, res as unknown as Record<string, unknown>, {
      tone: 'ok',
      badge: '✓ TAGGED',
      rows,
    });
    return EXIT.ok;
  }

  if (args.command === 'edit') {
    const id = args.positional[0]?.trim();
    if (!id) {
      throw new CliError(EXIT.input, 'bad_request', 'MISSING ID', 'Name the note id to edit.', 'privacynotes edit <id> --base <rev> note.md');
    }
    if (args.append && args.base !== undefined) {
      throw new CliError(EXIT.input, 'bad_request', 'BAD INPUT', 'Use either --append or --base, not both.');
    }
    if (!args.append && !args.base) {
      throw new CliError(EXIT.input, 'bad_request', 'MISSING BASE', 'Replace needs --base REV from cat --json, or use --append.', 'privacynotes edit <id> --append note.md');
    }
    const markdown = await readBodyInput(args.positional[1], 'privacynotes edit <id> --base <rev> note.md');
    const res = await bridgeCall<{ id: string; rev: string; bytes: number }>('notes.edit', {
      id,
      markdown,
      mode: args.append ? 'append' : 'replace',
      ...(args.base ? { base: args.base } : {}),
    }, 'cli');
    show(args.json, res as unknown as Record<string, unknown>, {
      tone: 'ok',
      badge: args.append ? '✓ APPENDED' : '✓ EDITED',
      rows: [
        kv('note', [res.id]),
        kv('rev', [res.rev, 'dim']),
        kv('size', [formatBytes(res.bytes)]),
      ],
    });
    return EXIT.ok;
  }

  if (args.command === 'attach') {
    const noteId = args.positional[0]?.trim();
    const file = args.positional[1]?.trim();
    if (!noteId || !file) {
      throw new CliError(EXIT.input, 'bad_request', 'BAD INPUT', 'Name a note id and a picture file.', 'privacynotes attach <note-id> photo.png');
    }
    const img = readLocalImageFile(file);
    const res = await bridgeCall<{ noteId: string; imageId: string; ref: string; rev: string; mimeType: string; bytes: number }>(
      'notes.attachImage',
      {
        noteId,
        data: img.data,
        filename: img.filename,
        ...(args.alt !== undefined ? { alt: args.alt } : {}),
      },
      'cli',
    );
    show(args.json, res as unknown as Record<string, unknown>, {
      tone: 'ok',
      badge: '✓ ATTACHED',
      rows: [
        kv('note', [res.noteId]),
        kv('image', [res.imageId]),
        kv('ref', [res.ref, 'dim']),
        kv('size', [formatBytes(res.bytes)]),
      ],
    });
    return EXIT.ok;
  }

  if (args.command === 'image') {
    const noteId = args.positional[0]?.trim();
    const imageId = args.positional[1]?.trim();
    const outPath = args.out?.trim();
    if (!noteId || !imageId) {
      throw new CliError(EXIT.input, 'bad_request', 'BAD INPUT', 'Name a note id and an image id.', 'privacynotes image <note-id> <image-id> -o photo.png');
    }
    if (!outPath && !args.json) {
      throw new CliError(EXIT.input, 'bad_request', 'MISSING OUTPUT', 'Pass -o <file> to write the picture, or --json for base64 output.', 'privacynotes image <note-id> <image-id> -o photo.png');
    }
    if (outPath === '-' && process.stdout.isTTY) {
      throw new CliError(EXIT.input, 'bad_request', 'TERMINAL OUTPUT', 'Refusing to write binary picture data to a terminal. Pass -o <file>.');
    }
    const res = await bridgeCall<{ noteId: string; imageId: string; mimeType: string; bytes: number; data: string }>(
      'notes.readImage',
      { noteId, imageId },
      'cli',
    );
    if (typeof res.data !== 'string') {
      throw new CliError(EXIT.refused, 'internal', 'BAD ANSWER', 'PrivacyNotes returned an invalid picture response.');
    }
    if (args.json && !outPath) {
      process.stdout.write(`${JSON.stringify({ noteId: res.noteId, imageId: res.imageId, mimeType: res.mimeType, bytes: res.bytes, data: res.data })}\n`);
      return EXIT.ok;
    }
    const raw = Buffer.from(res.data, 'base64');
    if (outPath === '-') {
      process.stdout.write(raw);
      return EXIT.ok;
    }
    let created = false;
    let fd: number | null = null;
    try {
      try {
        fd = openSync(outPath!, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
        created = true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code !== 'EEXIST') throw e;
        fd = openSync(outPath!, fsConstants.O_WRONLY | fsConstants.O_TRUNC, 0o600);
      }
      if (process.platform !== 'win32') fchmodSync(fd, 0o600);
      writeFileSync(fd, raw);
      closeSync(fd);
      fd = null;
    } catch {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          /* ignore close failure */
        }
      }
      if (created) {
        try {
          rmSync(outPath!, { force: true });
        } catch {
          /* ignore cleanup failure */
        }
      }
      throw new CliError(EXIT.input, 'cannot_write', 'CANNOT WRITE', `privacynotes cannot write ${outPath}.`, 'check the path');
    }
    show(
      args.json,
      { noteId: res.noteId, imageId: res.imageId, mimeType: res.mimeType, bytes: res.bytes, path: outPath },
      {
        tone: 'ok',
        badge: '✓ SAVED PICTURE',
        rows: [
          kv('file', [outPath!]),
          kv('type', [res.mimeType, 'dim']),
          kv('size', [formatBytes(res.bytes)]),
        ],
      },
    );
    return EXIT.ok;
  }

  if (args.command === 'rm') {
    const ids = args.positional.filter(Boolean);
    if (ids.length === 0) {
      throw new CliError(EXIT.input, 'bad_request', 'MISSING ID', 'Name at least one note id to move to the trash.', 'privacynotes rm <id>');
    }
    const res = await bridgeCall<{ ids: string[] }>('notes.trash', { ids }, 'cli');
    show(args.json, res as unknown as Record<string, unknown>, {
      tone: 'ok',
      badge: '✓ TRASHED',
      rows: [
        kv('notes', [`${res.ids.length} moved to trash`]),
        ...(res.ids.length === 1 ? [kv('id', [res.ids[0]!, 'dim'])] : []),
      ],
      footer: [['Undo: ', 'dim'], [`privacynotes restore ${res.ids[0]}`, 'accent']],
    });
    return EXIT.ok;
  }

  if (args.command === 'restore') {
    const ids = args.positional.filter(Boolean);
    if (ids.length === 0) {
      throw new CliError(EXIT.input, 'bad_request', 'MISSING ID', 'Name at least one trashed note id to restore.', 'privacynotes restore <id>');
    }
    const res = await bridgeCall<{ ids: string[] }>('notes.restore', { ids }, 'cli');
    show(args.json, res as unknown as Record<string, unknown>, {
      tone: 'ok',
      badge: '✓ RESTORED',
      rows: [kv('notes', [`${res.ids.length} restored from trash`])],
    });
    return EXIT.ok;
  }

  if (args.command === 'mcp') {
    await serveMcp();
    return EXIT.ok;
  }

  throw new CliError(EXIT.input, 'unknown_command', 'UNKNOWN COMMAND', `privacynotes does not know "${args.command}".`, 'privacynotes --help');
}

/** Build, seal and send one note through the cloud inbox, then remember it for `privacynotes status`.
 *  Shared by `privacynotes save` (fallback) and the `save_note` tool of `privacynotes mcp`. */
async function saveCloudNote(c: Connection, input: { markdown: string; title?: string; tags: string[] }) {
  const note = buildNote(input.markdown, { title: input.title, tags: input.tags, id: randomUUID(), now: new Date() });
  await save(fetchFn, FUNCTIONS_URL, c, note, removeConnection);
  writeConnection({ ...c, lastSave: { title: note.title, at: note.savedAt } });
  return note;
}

/** `privacynotes mcp`: one JSON-RPC message a line, answered in order, until stdin
 *  closes. Only answers reach stdout.
 *  Spec: docs/internal/plans/agent-cli.md (section 3.9); docs/internal/specs/cli-local-access.md (section 3.4) */
async function serveMcp(): Promise<void> {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const deps = {
    version: __PN_VERSION__,
    connection: readConnection,
    save: async (c: Connection, input: { markdown: string; title?: string; tags: string[] }) => {
      const note = await saveCloudNote(c, input);
      return { id: note.id, title: note.title, tags: note.tags, bytes: Buffer.byteLength(note.markdown, 'utf8') };
    },
    bridge: <T = Record<string, unknown>>(method: string, params: Record<string, unknown>, client: 'cli' | 'mcp') =>
      bridgeCall<T>(method, params, client),
  };
  for await (const line of rl) {
    if (!line.trim()) continue;
    const answer = await handleMcpLine(line, deps);
    if (answer) process.stdout.write(`${JSON.stringify(answer)}\n`);
  }
}

const shortId = (account: string) => `${account.slice(0, 4)} ${account.slice(4, 8)}`;

const json = { on: process.argv.includes('--json') };
main(process.argv.slice(2), json).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    // PN_DEBUG=1 prints the cause of an error privacynotes did not expect, on stderr only.
    if (process.env.PN_DEBUG && !(err instanceof CliError)) process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
    const e = err instanceof CliError ? err : new CliError(EXIT.refused, 'internal', 'SOMETHING WENT WRONG', 'privacynotes stopped on an error it did not expect.');
    if (json.on) {
      process.stderr.write(`${JSON.stringify({ error: e.id, message: e.detail, ...(e.fix ? { fix: e.fix } : {}), ...(e.extra ?? {}) })}\n`);
    } else {
      const s = style(process.stderr, false);
      const card: Card = {
        tone: 'error',
        badge: `✗ ${e.title}`,
        rows: [[[e.detail]]],
        ...(e.fix ? { footer: [['Fix: ', 'dim'], [e.fix, 'warn']] as const } : {}),
      };
      process.stderr.write(s.color ? `\n${renderCard(card, s)}\n\n` : `${renderCard(card, s)}\n`);
    }
    process.exitCode = e.code;
  },
);
