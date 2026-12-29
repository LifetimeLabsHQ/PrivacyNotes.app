import { IDENTITY_BODY_FIELDS, inboxRowVersion, inboxTabItemId, parseInboxCard, parseInboxCardEdit, parseInboxClip, parseInboxCustom, parseInboxCustomEdit, parseInboxIdentity, parseInboxIdentityEdit, parseInboxKeyHalf, parseInboxLoginEdit, parseInboxNote, parseInboxSshKey, parseInboxSshKeyEdit, parseInboxTabs, SIGNED_INBOX_VERSION, type InboxTabs } from '@notes/shared/extension';
import { db } from '../db';
import { findNamedFolder } from '../folders';
import { createNote, normalizeTag } from '../notesRepo';
import { buildLinkBody, linkDomain } from '../linkBody';
import { serializeLoginBody } from '../loginBody';
import { withCardExtras, withCustomExtras, withIdentityExtras, withSshExtras } from '../loginExtras';
import { withVaultExpiry } from '../vaultExpiry';
import { serializeCardBody } from '../cardBody';
import { emptyCustomData, serializeCustomBody } from '../customBody';
import { deriveIdentityTitle, emptyIdentityData, serializeIdentityBody } from '../identityBody';
import { serializeSshKeyBody } from '../sshKeyBody';
import { hasPin } from '../pin';
import { unsyncedDeletes } from '../unsyncedDeletes';
import { IMPORT_FOLDER_LIMIT } from '../import/folderImport';
import { adoptClip, createInboxNote, parsePicture, resolveInboxFolderTarget } from './clipAndPictures';
import { openRow, pageReader, type OpenedRow } from './inboxOpen';
import { decodeJson, EDIT_KINDS, INBOX_PAGE, INBOX_PAGES, TABS_GROUP_FOLDER_LIMIT, type AdoptDeps, type FreshHalf, type InboxRow } from './store';
import { buildInboxLoginTrackers, derivedCardTitle, onServer, parseLogin, planEdit, runEdit, toCustomVaultFields, toVaultFields, vaultEditTrust, type EditPlan, type EditTrust, type ParsedVaultEdit } from './vaultEdits';

// ── Adoption ───────────────────────────────────────────────────────

/** A clip whose pictures have not all arrived waits this long, then saves
 *  without the missing ones. */
const PICTURE_WAIT_MS = 10 * 60 * 1000;
/** A `loginedit` row waits at most this long for its login to arrive, or for
 *  the logins key its proof names; then it is treated as one whose login is
 *  gone, and makes a new login. A row that waited for ever would count against
 *  the inbox cap for good. Counted on the server's clock
 *  (`ExtensionStore.serverNow`). */
const EDIT_WAIT_MS = 14 * 24 * 60 * 60 * 1000;
/** A `loginedit` row whose sealed `queuedAt` is more than this before its
 *  server `created_at` is refused: the server remembers a settled id for 90
 *  days (0132), so an older row is one posted again from a copy of the
 *  extension's queue. A row with no `queuedAt` (from an older extension) is
 *  taken as before, so a row already waiting still
 *  lands. */
const EDIT_REPLAY_MS = 90 * 24 * 60 * 60 * 1000;
/**
 * The end of that exception: a `loginedit` row stamped at or after this time
 * with no sealed `queuedAt` is refused, so an old copy cannot be posted again.
 * Null while extensions older than 0.786.0 (the first to seal it) may post.
 */
const LOGINEDIT_QUEUED_AT_REQUIRED_FROM: string | null = null;

/** The inbox rows whose item is not on this device yet. */
export async function rowsNotTakenIn(deps: AdoptDeps): Promise<number> {
  let waiting = 0;
  let after: InboxRow | undefined;
  for (let page = 0; page < INBOX_PAGES; page++) {
    const rows = await deps.store.listInbox(after);
    const pass = pageReader(deps);
    for (const row of rows) {
      if (row.kind === 'picture' || row.kind === 'keyhalf') continue;
      const got = await openRow(deps, row, pass);
      if (got === 'skip' || got === 'wait') {
        waiting += 1;
        continue;
      }
      if (got === 'refuse') continue;
      if (row.kind === 'tabs') {
        const tabs = parseInboxTabs(decodeJson(got.plain), row.id);
        if (!tabs) continue;
        let allPresent = true;
        for (let i = 0; i < tabs.tabs.length; i++) {
          if (!(await db.notes.get(inboxTabItemId(deps.inboxSecret, row.id, i)))) {
            allPresent = false;
            break;
          }
        }
        if (allPresent) continue;
        waiting += 1;
        continue;
      }
      if (row.kind === 'spacefill' || EDIT_KINDS.has(row.kind) ? await db.appliedInbox.get(row.id) : await db.notes.get(got.itemId)) continue;
      waiting += 1;
    }
    pass.done();
    if (rows.length < INBOX_PAGE) break;
    after = rows[rows.length - 1];
  }
  return waiting;
}

/** Every page of the inbox, not only the first: a row that waits (a newer
 *  app's version, another app's claim, a clip's missing picture) must never
 *  hide the rows behind it. The pictures of a clip may sit on the page before. */
export async function adoptInbox(deps: AdoptDeps): Promise<{ adopted: number; settled: number; halves: FreshHalf[]; unsigned: number; complete: boolean }> {
  const out = { adopted: 0, settled: 0, halves: [] as FreshHalf[], unsigned: 0, complete: false };
  const pictures = new Map<string, { clip: string; type: string; bytes: Uint8Array }>();
  // The logins an edit of this pass left unsettled, across the pages, and
  // those an edit of this pass left waiting, unapplied.
  const unsettled = new Set<string>();
  const waitingEdits = new Set<string>();
  let after: InboxRow | undefined;
  for (let page = 0; page < INBOX_PAGES; page++) {
    const rows = await deps.store.listInbox(after);
    if (!rows.length) {
      out.complete = true;
      break;
    }
    const got = await adoptPage(deps, rows, pictures, unsettled, waitingEdits);
    out.adopted += got.adopted;
    out.settled += got.settled;
    out.unsigned += got.unsigned;
    out.halves.push(...got.halves);
    if (got.stopped || !deps.isCurrent()) break;
    if (rows.length < INBOX_PAGE) {
      out.complete = true;
      break;
    }
    after = rows[rows.length - 1];
  }
  return out;
}

async function adoptPage(
  deps: AdoptDeps,
  rows: InboxRow[],
  pictures: Map<string, { clip: string; type: string; bytes: Uint8Array }>,
  unsettled: Set<string>,
  waitingEdits: Set<string>,
): Promise<{ adopted: number; settled: number; stopped: boolean; halves: FreshHalf[]; unsigned: number }> {
  const now = deps.now?.() ?? Date.now();
  const halves: FreshHalf[] = [];
  const opened = new Map<string, OpenedRow>();
  const refuse: string[] = [];
  let stopped = false;
  const pass = pageReader(deps);
  let unsigned = 0;
  try {
    for (const row of rows) {
      const got = await openRow(deps, row, pass);
      if (got !== 'skip' && inboxRowVersion(row.payload) !== SIGNED_INBOX_VERSION) unsigned += 1;
      // A newer app's row waits for that app; a row whose key or sender this
      // device lacks waits for it.
      if (got === 'skip' || got === 'wait') continue;
      if (got === 'refuse') refuse.push(row.id);
      else opened.set(row.id, got);
    }
  } finally {
    pass.done();
  }

  let adopted = 0;
  const settled: string[] = [];
  for (const [id, entry] of opened) {
    if (entry.row.kind !== 'spacefill') continue;
    opened.delete(id);
    const serverTime = await pass.clock();
    if (serverTime !== null && serverTime - Date.parse(entry.row.created_at) > EDIT_WAIT_MS) {
      refuse.push(id);
      continue;
    }
    const { adoptSpaceRequest } = await import('../collab/browserAutofill');
    const outcome = await adoptSpaceRequest(deps, entry, serverTime).catch(() => 'wait');
    if (outcome !== 'wait') settled.push(id);
    if (outcome === 'applied') adopted += 1;
  }
  for (const [id, { row, plain }] of opened) {
    if (row.kind !== 'picture') continue;
    const p = parsePicture(plain, id);
    if (p) pictures.set(id, p);
    else refuse.push(id);
  }
  // A fresh browser half makes no item: the pass writes its server half
  // after adoption (takeFreshHalves), with the extensions' state at hand.
  for (const [id, { row, plain }] of opened) {
    if (row.kind !== 'keyhalf') continue;
    const kext = parseInboxKeyHalf(decodeJson(plain), id);
    if (kext) halves.push({ row: id, tokenId: row.token_id ?? null, kext });
    else refuse.push(id);
  }

  // Vault edits (`loginedit`, `cardedit`, `sshedit`): what each does to this
  // device's Vault, decided before the claims, since only an edit that writes needs one.
  const parsedEdits = new Map<string, { edit: ParsedVaultEdit; itemId: string; trust: EditTrust; createdAt: string }>();
  // The wait is counted on the server's clock, the one that stamped
  // `created_at`: an app whose clock runs fast would make a second item at
  // once. Asked only for a page with a vault edit; no answer, no aging.
  const serverNow = [...opened.values()].some((o) => EDIT_KINDS.has(o.row.kind)) ? await pass.clock() : null;
  const aged = (row: InboxRow) => serverNow !== null && serverNow - Date.parse(row.created_at) > EDIT_WAIT_MS;
  const requiredFrom = Date.parse((deps.queuedAtRequiredFrom !== undefined ? deps.queuedAtRequiredFrom : LOGINEDIT_QUEUED_AT_REQUIRED_FROM) ?? '');
  const canPinProtect = () => (deps.hasPin ? deps.hasPin() : hasPin());
  // With no PIN in the cache and no server settings read in this pass, "no
  // PIN" cannot be told from "the PIN has not arrived here yet" (a fresh
  // device whose settings pull failed). A new item or an edit that asks for
  // Require PIN then waits for a pass that read them, instead of landing open.
  const pinUnknown = () => !canPinProtect() && !pass.settingsPulled;
  for (const [id, { row, plain, itemId }] of opened) {
    if (!EDIT_KINDS.has(row.kind)) continue;
    const raw = decodeJson(plain);
    const parsed: ParsedVaultEdit | null =
      row.kind === 'loginedit'
        ? (() => { const e = parseInboxLoginEdit(raw, id); return e ? { kind: 'loginedit', edit: e } : null; })()
        : row.kind === 'logineditplus'
          ? (() => { const e = parseInboxLoginEdit(raw, id); return e ? { kind: 'logineditplus', edit: e } : null; })()
          : row.kind === 'cardedit'
            ? (() => { const e = parseInboxCardEdit(raw, id); return e ? { kind: 'cardedit', edit: e } : null; })()
            : row.kind === 'identityedit'
              ? (() => { const e = parseInboxIdentityEdit(raw, id); return e ? { kind: 'identityedit', edit: e } : null; })()
              : row.kind === 'customedit'
                ? (() => { const e = parseInboxCustomEdit(raw, id); return e ? { kind: 'customedit', edit: e } : null; })()
                : (() => { const e = parseInboxSshKeyEdit(raw, id); return e ? { kind: 'sshedit', edit: e } : null; })();
    const replayed = parsed?.edit.queuedAt !== undefined
      ? Date.parse(row.created_at) - parsed.edit.queuedAt > EDIT_REPLAY_MS
      : Number.isFinite(requiredFrom) && !(Date.parse(row.created_at) < requiredFrom);
    if (!parsed || replayed) {
      refuse.push(id);
      continue;
    }
    const trust = vaultEditTrust(parsed, deps);
    parsedEdits.set(id, { edit: parsed, itemId, trust: aged(row) && trust === 'wait' ? 'unproven' : trust, createdAt: row.created_at });
  }
  const unseen: string[] = [];
  for (const { edit, trust } of parsedEdits.values()) {
    if (edit.edit.item && trust === 'proven' && !(await db.notes.get(edit.edit.item))) unseen.push(edit.edit.item);
  }
  const editGone = await deps.store.tombstonedItems(unseen);
  if (unseen.length) for (const id of await unsyncedDeletes(now)) editGone.add(id);
  // A target that has not arrived in EDIT_WAIT_MS is taken as gone.
  for (const [id, { edit }] of parsedEdits) {
    const row = opened.get(id)?.row;
    if (edit.edit.item && row && aged(row)) editGone.add(edit.edit.item);
  }
  const edits = new Map<string, EditPlan>();
  for (const [id, { edit, itemId, trust, createdAt }] of parsedEdits) {
    edits.set(id, await planEdit(edit, itemId, deps.pubkey, editGone, trust, createdAt, canPinProtect(), pinUnknown()));
  }

  // Pre-parse batch `tabs` rows so every tab's deterministic item id joins the
  // tombstone and claim pass before any write happens.
  const parsedTabs = new Map<string, { tabs: InboxTabs; itemIds: string[] }>();
  const missingTabItemIds: string[] = [];
  for (const [id, { row, plain }] of opened) {
    if (row.kind !== 'tabs') continue;
    const tabs = parseInboxTabs(decodeJson(plain), id);
    if (!tabs) {
      refuse.push(id);
      continue;
    }
    const itemIds = tabs.tabs.map((_, i) => inboxTabItemId(deps.inboxSecret, id, i));
    parsedTabs.set(id, { tabs, itemIds });
    for (const tid of itemIds) {
      if (!(await db.notes.get(tid))) missingTabItemIds.push(tid);
    }
  }

  // The rows whose item does not exist here yet. An item the server holds as
  // a tombstone, or one this device deleted before it reached the server,
  // was deleted: its row settles and is never built again. The others are
  // claimed, so one app builds each; another app's claim lasts 10 minutes.
  // An edit that changes an item here is claimed the same way.
  const missing = new Map<string, string>();
  for (const [id, { row, itemId }] of opened) {
    if (row.kind === 'picture' || row.kind === 'keyhalf' || row.kind === 'tabs') continue;
    if (EDIT_KINDS.has(row.kind) && edits.get(id)?.step !== 'create') continue;
    if (!(await db.notes.get(itemId))) missing.set(id, itemId);
  }
  const gone = await deps.store.tombstonedItems([...missing.values(), ...missingTabItemIds]);
  if (missing.size || missingTabItemIds.length) for (const id of await unsyncedDeletes(now)) gone.add(id);
  const unbuilt = [...missing].filter(([, itemId]) => !gone.has(itemId)).map(([id]) => id);
  for (const [id, { itemIds }] of parsedTabs) {
    let needsBuild = false;
    for (const tid of itemIds) {
      if (!gone.has(tid) && !(await db.notes.get(tid))) {
        needsBuild = true;
        break;
      }
    }
    if (needsBuild) unbuilt.push(id);
  }
  const applying = [...edits].filter(([, plan]) => plan.step === 'apply').map(([id]) => id);
  const mine = new Set(await deps.store.claimInbox([...unbuilt, ...applying], deps.deviceId));

  const decode = decodeJson;
  for (const [id, { row, plain, itemId }] of opened) {
    if (row.kind === 'picture' || row.kind === 'keyhalf') continue;
    if (EDIT_KINDS.has(row.kind)) {
      const parsed = parsedEdits.get(id);
      if (!parsed) continue;
      // Planned again just before it runs, in the inbox's order (oldest
      // first): an earlier edit of this pass may have changed the item
      // since the plans above, which only decided the claims. A plan that
      // now writes without a claim waits for the next pass (finding 5).
      let plan = await planEdit(parsed.edit, itemId, deps.pubkey, editGone, parsed.trust, parsed.createdAt, canPinProtect(), pinUnknown());
      const targetKey = parsed.edit.edit.item ?? itemId;
      // "The item already carries these values" proves nothing while an
      // older edit of the same item is still to come: the newer row would
      // settle first, and the older one would then stand.
      if (plan.step === 'settle' && plan.record && unsettled.has(targetKey)) plan = { step: 'wait' };
      // Nor does a newer edit run past an older one that waits (unclaimed,
      // or held by another app): the older one would run later and write
      // over it.
      if (plan.step === 'apply' && waitingEdits.has(targetKey)) plan = { step: 'wait' };
      if (plan.step === 'create' && gone.has(itemId)) {
        settled.push(id);
        continue;
      }
      const outcome = await runEdit(plan, id, itemId, mine.has(id), deps, parsed.createdAt);
      if (outcome === 'settle') settled.push(id);
      else {
        unsettled.add(targetKey);
        if (outcome === 'wait' && plan.step !== 'settle' && parsed.trust !== 'wait') waitingEdits.add(targetKey);
        if (outcome === 'created' || outcome === 'applied') adopted += 1;
      }
      continue;
    }
    if (row.kind === 'tabs') {
      const batch = parsedTabs.get(id);
      if (!batch) continue;
      const { tabs, itemIds } = batch;
      const tags = [...new Set((tabs.tags ?? []).map(normalizeTag).filter(Boolean))];
      let missingAny = false;
      for (const tid of itemIds) {
        if (!gone.has(tid) && !(await db.notes.get(tid))) {
          missingAny = true;
          break;
        }
      }
      if (missingAny) {
        if (!mine.has(id) || !deps.isCurrent()) continue;
        const baseFolderId = resolveInboxFolderTarget(tabs.folder, tabs.newFolder, deps);
        const groupFolders = new Map<string, string>();
        let madeGroups = 0;
        for (let i = 0; i < tabs.tabs.length; i++) {
          if (!deps.isCurrent()) {
            stopped = true;
            break;
          }
          const tid = itemIds[i]!;
          if (gone.has(tid) || (await db.notes.get(tid))) continue;
          const tab = tabs.tabs[i]!;
          let tabFolderId = baseFolderId;
          if (tabs.groupFolders && tab.group && (deps.foldersUnlocked?.() ?? false) && deps.ensureFolder) {
            const known = groupFolders.get(tab.group);
            if (known) tabFolderId = known;
            else {
              // Without the tree the ceiling cannot be checked: make no new folder.
              const tree = deps.folders?.() ?? null;
              const existing = findNamedFolder(tree ?? [], tab.group, baseFolderId);
              const made = existing
                ? { id: existing.id, created: false }
                : tree && madeGroups < TABS_GROUP_FOLDER_LIMIT && tree.length < IMPORT_FOLDER_LIMIT
                  ? deps.ensureFolder(tab.group, baseFolderId)
                  : null;
              if (made) {
                if (made.created) madeGroups += 1;
                groupFolders.set(tab.group, made.id);
                tabFolderId = made.id;
              }
            }
          }
          await createNote(
            tab.title.trim() || linkDomain(tab.url),
            buildLinkBody(tab.url),
            tags,
            false,
            'link',
            tabFolderId,
            { id: tid, counted: false },
          );
          adopted += 1;
        }
        if (stopped) break;
      }
      let allSettled = true;
      for (const tid of itemIds) {
        if (gone.has(tid)) continue;
        const local = await db.notes.get(tid);
        if (!local || !onServer(local)) {
          allSettled = false;
          break;
        }
      }
      if (allSettled) settled.push(id);
      continue;
    }
    if (gone.has(itemId)) {
      settled.push(id, ...[...pictures].filter(([, p]) => p.clip === id).map(([pid]) => pid));
      continue;
    }
    const existing = await db.notes.get(itemId);
    if (row.kind === 'note') {
      const note = parseInboxNote(decode(plain), id);
      if (!note) {
        refuse.push(id);
        continue;
      }
      if (existing) {
        if (onServer(existing)) settled.push(id);
        continue;
      }
      if (!mine.has(id) || !deps.isCurrent()) continue;
      const made = await createInboxNote(note, itemId, deps, row.client);
      if (made === 'refused') refuse.push(id);
      else if (made === 'created') adopted += 1;
      continue;
    }
    if (row.kind === 'login' || row.kind === 'loginplus') {
      const login = parseLogin(decode(plain), id);
      if (!login) {
        refuse.push(id);
        continue;
      }
      if (existing) {
        if (onServer(existing)) settled.push(id);
        continue;
      }
      if (!mine.has(id) || !deps.isCurrent()) continue;
      if (login.pinProtected && pinUnknown()) continue;
      const body = serializeLoginBody({ url: login.url, username: login.username, password: login.password, totp: login.totp, notes: login.notes });
      const tags = [...new Set(login.tags.map(normalizeTag).filter(Boolean))];
      const trackers = buildInboxLoginTrackers(login);
      const folder = resolveInboxFolderTarget(login.folder, login.newFolder, deps);
      const spaces = login.spaceId ? await import('../security/autofillSpaces') : undefined;
      if (!deps.isCurrent()) break;
      const destination = spaces && login.spaceId ? spaces.loginDestination(login.spaceId, !!deps.foldersUnlocked?.(), folder) : folder;
      if (destination === false || !deps.isCurrent()) continue;
      await createNote(login.name || login.url || login.username, body, tags, login.pinned, 'login', destination, {
        id: itemId,
        counted: false,
        pinProtected: login.pinProtected && canPinProtect(),
        trackers,
      });
      adopted += 1;
      continue;
    }
    if (row.kind === 'card') {
      const card = parseInboxCard(decode(plain), id);
      if (!card) {
        refuse.push(id);
        continue;
      }
      if (existing) {
        if (onServer(existing)) settled.push(id);
        continue;
      }
      if (!mine.has(id) || !deps.isCurrent()) continue;
      if (card.pinProtected === true && pinUnknown()) continue;
      const body = serializeCardBody({
        cardholderName: card.cardholderName,
        cardNumber: card.cardNumber,
        expMonth: card.expMonth,
        expYear: card.expYear,
        cvv: card.cvv,
        billingZip: card.billingZip ?? '',
        notes: card.notes ?? '',
      });
      const tags = [...new Set((card.tags ?? []).map(normalizeTag).filter(Boolean))];
      const title = derivedCardTitle(card.name, card.cardNumber, card.cardholderName);
      const trackers = card.fields?.length ? withCardExtras(undefined, { fields: toVaultFields(card.fields) }) : undefined;
      await createNote(title, body, tags, card.pinned === true, 'card', resolveInboxFolderTarget(card.folder, card.newFolder, deps), {
        id: itemId,
        counted: false,
        pinProtected: card.pinProtected === true && canPinProtect(),
        trackers,
      });
      adopted += 1;
      continue;
    }
    if (row.kind === 'ssh') {
      const ssh = parseInboxSshKey(decode(plain), id);
      if (!ssh) {
        refuse.push(id);
        continue;
      }
      if (existing) {
        if (onServer(existing)) settled.push(id);
        continue;
      }
      if (!mine.has(id) || !deps.isCurrent()) continue;
      if (ssh.pinProtected === true && pinUnknown()) continue;
      const body = serializeSshKeyBody({
        label: ssh.label,
        host: ssh.host ?? '',
        publicKey: ssh.publicKey,
        privateKey: ssh.privateKey,
        passphrase: ssh.passphrase,
        notes: ssh.notes ?? '',
      });
      const tags = [...new Set((ssh.tags ?? []).map(normalizeTag).filter(Boolean))];
      const baseTrackers = ssh.fields?.length ? withSshExtras(undefined, { fields: toVaultFields(ssh.fields) }) : undefined;
      const trackers = ssh.expires ? withVaultExpiry(baseTrackers, { day: ssh.expires }) : baseTrackers;
      await createNote(ssh.name || ssh.label || ssh.host || '', body, tags, ssh.pinned === true, 'ssh-key', resolveInboxFolderTarget(ssh.folder, ssh.newFolder, deps), {
        id: itemId,
        counted: false,
        pinProtected: ssh.pinProtected === true && canPinProtect(),
        trackers,
      });
      adopted += 1;
      continue;
    }
    if (row.kind === 'identity') {
      const ident = parseInboxIdentity(decode(plain), id);
      if (!ident) {
        refuse.push(id);
        continue;
      }
      if (existing) {
        if (onServer(existing)) settled.push(id);
        continue;
      }
      if (!mine.has(id) || !deps.isCurrent()) continue;
      if (ident.pinProtected === true && pinUnknown()) continue;
      const data = emptyIdentityData();
      for (const key of IDENTITY_BODY_FIELDS) {
        if (ident[key]) data[key] = ident[key];
      }
      if (ident.notes) data.notes = ident.notes;
      const body = serializeIdentityBody(data);
      const tags = [...new Set((ident.tags ?? []).map(normalizeTag).filter(Boolean))];
      const baseTrackers = ident.fields?.length ? withIdentityExtras(undefined, { fields: toVaultFields(ident.fields) }) : undefined;
      const trackers = ident.expires ? withVaultExpiry(baseTrackers, { day: ident.expires }) : baseTrackers;
      await createNote(ident.name || deriveIdentityTitle(data), body, tags, ident.pinned === true, 'identity', resolveInboxFolderTarget(ident.folder, ident.newFolder, deps), {
        id: itemId,
        counted: false,
        pinProtected: ident.pinProtected === true && canPinProtect(),
        trackers,
      });
      adopted += 1;
      continue;
    }
    if (row.kind === 'custom') {
      const custom = parseInboxCustom(decode(plain), id);
      if (!custom) {
        refuse.push(id);
        continue;
      }
      if (existing) {
        if (onServer(existing)) settled.push(id);
        continue;
      }
      if (!mine.has(id) || !deps.isCurrent()) continue;
      if (custom.pinProtected === true && pinUnknown()) continue;
      const body = serializeCustomBody({
        ...emptyCustomData(),
        ...(custom.preset ? { preset: custom.preset } : {}),
        ...(custom.website ? { website: custom.website } : {}),
        ...(custom.notes ? { notes: custom.notes } : {}),
      });
      const tags = [...new Set((custom.tags ?? []).map(normalizeTag).filter(Boolean))];
      const baseTrackers = custom.fields?.length
        ? withCustomExtras(undefined, { fields: toCustomVaultFields(custom.fields) })
        : undefined;
      const trackers = custom.expires ? withVaultExpiry(baseTrackers, { day: custom.expires }) : baseTrackers;
      await createNote(custom.name, body, tags, custom.pinned === true, 'custom', resolveInboxFolderTarget(custom.folder, custom.newFolder, deps), {
        id: itemId,
        counted: false,
        pinProtected: custom.pinProtected === true && canPinProtect(),
        trackers,
      });
      adopted += 1;
      continue;
    }
    // A picture row names its clip; one that names another clip is not this
    // one's. The rows that name this clip go with it, used or not.
    const rowsOf = [...pictures].filter(([, p]) => p.clip === id).map(([pid]) => pid);
    const clip = parseInboxClip(decode(plain), id);
    if (!clip) {
      refuse.push(id, ...rowsOf);
      continue;
    }
    const own = clip.pictures.filter((p): p is string => p !== null);
    const held = own.map((p) => (pictures.get(p)?.clip === id ? pictures.get(p) : undefined));
    if (existing) {
      if (onServer(existing)) settled.push(id, ...rowsOf);
      continue;
    }
    const waiting = held.some((p) => !p) && now - Date.parse(row.created_at) < PICTURE_WAIT_MS;
    if (waiting || !mine.has(id) || !deps.isCurrent()) continue;
    const outcome = await adoptClip(deps, clip, itemId, held);
    if (outcome === 'stopped') {
      stopped = true;
      break;
    }
    if (outcome === 'created') adopted += 1;
    // Nothing to create: the address is bookmarked already.
    else settled.push(id, ...rowsOf);
  }

  const done = [...new Set([...settled, ...refuse])];
  if (done.length && deps.isCurrent()) {
    await deps.store.deleteInbox(done);
    // The row is gone from the server, so its record has nothing left to guard.
    await db.appliedInbox.bulkDelete(done);
  }
  for (const id of done) pictures.delete(id);
  return { adopted, settled: done.length, stopped, halves, unsigned };
}
