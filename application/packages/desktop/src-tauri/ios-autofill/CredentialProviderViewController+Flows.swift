import AuthenticationServices
import SwiftUI

@Observable final class FillVaultSession {
  var spaces: [FillSpace] = []
  var cards: [FillCardEntry] = []
  var identities: [FillIdentityEntry] = []
  var aliasConfig: FillAliasConfig?
  var isPro = false
  var edits: [String: FillLoginEntry] = [:]
  var suggested: (value: String, mode: GeneratorMode, bits: Double?)?
  var saveEdit: ((FillLoginDraft, FillLoginEntry) throws -> FillLoginEntry)?

  func load(store: FillStore, key: Data, account: String, includeExtras: Bool) throws -> [FillLoginEntry] {
    guard let bytes = try store.readRegular(store.copyURL, maxBytes: FillCrypto.maxPlaintextBytes + 5 + 12 + 16)
    else { throw FillCryptoError.invalidEnvelope }
    let copy = try FillCrypto.openFillCopy(bytes, fillKey: key, account: account)
    guard copy.updatedAt >= (try store.keychain.readLastCopyAt(account: account) ?? 0),
          copy.items.count + (copy.cards?.count ?? 0) + (copy.identities?.count ?? 0) <= FillCrypto.maxItems
    else { throw FillCryptoError.invalidEnvelope }
    spaces = copy.spaces ?? []
    if !spaces.isEmpty && !spaces.contains(where: { $0.id == "personal" }) {
      let personal = AutofillStrings.text("personalSpace", fallback: "Personal")
      spaces.insert(FillSpace(id: "personal", name: personal, shared: false), at: 0)
    }
    if includeExtras {
      cards = (copy.cards ?? []).filter { $0.v == VaultGeneratorContract.copyVersion && $0.kind == "card" }
      identities = (copy.identities ?? []).filter { $0.v == VaultGeneratorContract.copyVersion && $0.kind == "identity" }
      aliasConfig = copy.aliasConfig
    }
    return store.mergingPending(into: copy, fillKey: key)
  }
}

extension CredentialProviderViewController {
  @available(iOS 18.0, *)
  override func prepareInterfaceForUserChoosingTextToInsert() {
    beginTextInsertion()
  }

  func insertFields(logins: [FillLoginEntry]) -> InsertFieldView {
    InsertFieldView(logins: logins, onInsert: { [weak self] value in
      guard #available(iOS 18.0, *), !value.isEmpty, let self, self.endSession() else { return }
      self.extensionContext.completeRequest(withTextToInsert: value, completionHandler: nil)
    }, onCancel: { [weak self] in self?.cancelUserRequest() })
  }

  func attachVault(_ vault: FillVaultSession, account: String, isPro: Bool) {
    vault.isPro = isPro
    if activeFillKey != nil {
      vault.saveEdit = { [weak self] draft, target in
        guard let self else { throw FillCryptoError.invalidEnvelope }
        return try self.saveDraft(draft, account: account, target: target)
      }
    }
    unlockedRoot = { AnyView($0.environment(vault)) }
  }

  func saveDraft(_ input: FillLoginDraft, account: String, target: FillLoginEntry? = nil) throws -> FillLoginEntry {
    guard !hasEnded, let store, let key = activeFillKey, let meta, meta.account == account,
          let live = store.readMeta(), live.account == account, live.updatedAt == meta.updatedAt,
          live.wipedByLockout != true, live.suspendedByPhraseChange != true, store.hasFillCopy(),
          let inboxPublic = store.keychain.loadInboxPublic(account: account)
    else { throw FillCryptoError.inboxKeyMissing }
    var draft = input
    let url = input.url.trimmingCharacters(in: .whitespacesAndNewlines)
    if url.contains("://") && !url.lowercased().hasPrefix("http://") && !url.lowercased().hasPrefix("https://") {
      throw FillCryptoError.invalidEnvelope
    }
    draft.url = validatedWebUrl(url)
    guard draft.valid, url.isEmpty || !draft.url.isEmpty
    else { throw FillCryptoError.invalidEnvelope }
    let rowId = UUID().uuidString.lowercased()
    let kind: String
    let entry: FillLoginEntry
    var payload: [String: Any]
    if let target {
      guard target.canEditLogin,
            draft.url == target.website || !SiteMatcher.isAppBoundLogin(urls: target.urls)
      else { throw FillCryptoError.invalidEnvelope }
      kind = "loginedit"
      (payload, entry) = try draft.edit(target, rowId: rowId, sequence: store.nextEditSequence())
      payload["phoneProof"] = try FillCrypto.phoneLoginEditProof(
        fillKey: key.bytes, account: account, rowId: rowId, itemId: target.item, editObject: payload
      )
    } else {
      kind = "login"
      let name = draft.name.isEmpty ? (SiteMatcher.matchableHost(draft.url) ?? draft.username) : draft.name
      payload = [
        "v": 1, "id": rowId, "name": name, "url": draft.url, "username": draft.username,
        "password": draft.password, "notes": draft.notes, "fields": draft.fieldObjects,
      ]
      try FillCrypto.routeNewLogin(&payload, to: draft.destination, fillKey: key.bytes, account: account, rowId: rowId)
      entry = FillLoginEntry(item: "pending:\(rowId)", name: name, pinned: false, username: draft.username,
                             password: draft.password, totp: "", urls: draft.url.isEmpty ? [] : [draft.url],
                             extrasV: 1, notes: draft.notes, fields: draft.fields, spaceId: draft.destination?.id)
    }
    try sealOutboxItem(
      store: store, inboxPublic: inboxPublic, account: account, rowId: rowId, kind: kind, payload: payload
    )
    // The sealed outbox is authoritative. A failed cache write must not cause duplicate saves.
    try? store.upsertPendingLogin(entry, fillKey: key.bytes, account: account)
    return entry
  }
}
