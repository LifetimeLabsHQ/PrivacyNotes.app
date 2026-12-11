import Foundation

/// File and Keychain store for `VaultFill/` and `VaultInbox/`.
public final class FillStore {
  public static let appGroupIdentifier = "group.app.privacynotes"
  public static let fillDirName = "VaultFill"
  public static let inboxDirName = "VaultInbox"

  public let fillDir: URL
  public let inboxDir: URL
  public let keychain: FillKeychainProtocol
  private let fm = FileManager.default

  public init(containerDir: URL, keychain: FillKeychainProtocol) {
    self.fillDir = containerDir.appendingPathComponent(Self.fillDirName, isDirectory: true)
    self.inboxDir = containerDir.appendingPathComponent(Self.inboxDirName, isDirectory: true)
    self.keychain = keychain
  }

  public var copyURL: URL { fillDir.appendingPathComponent("fill-copy.bin") }
  public var pendingURL: URL { fillDir.appendingPathComponent("pending.bin") }
  public var metaURL: URL { fillDir.appendingPathComponent("meta.json") }
  public var appWrapURL: URL { fillDir.appendingPathComponent("app.wrap") }
  public var secretWrapURL: URL { fillDir.appendingPathComponent("secret.wrap") }
  public var installMarkerURL: URL { fillDir.appendingPathComponent("install.marker") }

  public func ensureDirectories() throws {
    for dir in [fillDir, inboxDir] {
      if !fm.fileExists(atPath: dir.path) {
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
      }
      protect(dir)
    }
  }

  private func protect(_ url: URL) {
    var mutableURL = url
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? mutableURL.setResourceValues(values)
    #if os(iOS)
    try? fm.setAttributes(
      [.protectionKey: FileProtectionType.complete],
      ofItemAtPath: url.path
    )
    #endif
  }

  public func writeAtomic(_ data: Data, to destination: URL) throws {
    try ensureDirectories()
    let parent = destination.deletingLastPathComponent()
    let tmp = parent.appendingPathComponent(".tmp-\(UUID().uuidString.lowercased())")
    #if os(iOS)
    try data.write(to: tmp, options: [.atomic, .completeFileProtection])
    #else
    try data.write(to: tmp, options: [.atomic])
    #endif
    protect(tmp)
    _ = try fm.replaceItemAt(destination, withItemAt: tmp)
    protect(destination)
  }

  /// Detects a fresh reinstall where the app container was wiped but iOS
  /// Keychain items survived, and clears all orphaned fill Keychain items.
  public func ensureInstallMarkerOrCleanupOrphans() throws {
    try ensureDirectories()
    if !fm.fileExists(atPath: installMarkerURL.path) {
      keychain.deleteAllFillItems()
      let marker = try FillCrypto.randomBytes(16)
      try writeAtomic(marker, to: installMarkerURL)
    }
  }

  public func readMeta() -> FillMeta? {
    guard let data = try? Data(contentsOf: metaURL) else { return nil }
    return try? JSONDecoder().decode(FillMeta.self, from: data)
  }

  public func writeMeta(_ meta: FillMeta) throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    let data = try encoder.encode(meta)
    try writeAtomic(data, to: metaURL)
  }

  public func readAppWrap() -> AppWrapEnvelope? {
    guard let data = try? Data(contentsOf: appWrapURL) else { return nil }
    return try? JSONDecoder().decode(AppWrapEnvelope.self, from: data)
  }

  public func readSecretWrap() -> SecretWrapEnvelope? {
    guard let data = try? Data(contentsOf: secretWrapURL) else { return nil }
    return try? JSONDecoder().decode(SecretWrapEnvelope.self, from: data)
  }

  public func hasFillCopy() -> Bool {
    fm.fileExists(atPath: copyURL.path)
  }

  public func hasSecretWrap() -> Bool {
    fm.fileExists(atPath: secretWrapURL.path)
  }

  public func hasAppWrap() -> Bool {
    fm.fileExists(atPath: appWrapURL.path)
  }

  /// Unlocks the Fill Key `F` with the user's PIN/passcode under a strict wipe counter
  /// (incremented before decrypt; at `FillCrypto.maxLockoutFails` it wipes the fill copy
  /// and wraps while preserving VaultInbox/).
  public func unlockWithSecret(
    _ secret: String,
    account: String,
    onLockoutWipe: (() -> Void)? = nil
  ) throws -> Data {
    guard let wrap = readSecretWrap(), wrap.account == account else {
      throw FillCryptoError.secretWrapMissing
    }
    guard let peerPubB64 = wrap.peerPub, let peerPub = Data(base64Encoded: peerPubB64) else {
      throw FillCryptoError.invalidEnvelope
    }

    // A missing or corrupt counter counts as the limit.
    let current = keychain.readFailCount(account: account) ?? FillCrypto.maxLockoutFails
    if current >= FillCrypto.maxLockoutFails {
      wipeForLockout(account: account)
      onLockoutWipe?()
      throw FillCryptoError.lockedOut
    }

    let nextCount = current + 1
    try keychain.writeFailCount(nextCount, account: account)

    var deviceSecret: Data
    do {
      deviceSecret = try keychain.deriveDeviceSecret(
        account: account,
        peerPub: peerPub,
        context: FillCrypto.deviceSecretContext
      )
    } catch {
      if nextCount >= FillCrypto.maxLockoutFails {
        wipeForLockout(account: account)
        onLockoutWipe?()
        throw FillCryptoError.lockedOut
      }
      throw FillCryptoError.wrongSecret(remaining: FillCrypto.maxLockoutFails - nextCount)
    }
    defer { FillCrypto.zeroize(&deviceSecret) }

    do {
      let fillKey = try FillCrypto.openSecretWrap(wrap, secret: secret, deviceSecret: deviceSecret)
      try? keychain.writeFailCount(0, account: account)
      return fillKey
    } catch {
      if nextCount >= FillCrypto.maxLockoutFails {
        wipeForLockout(account: account)
        onLockoutWipe?()
        throw FillCryptoError.lockedOut
      }
      throw FillCryptoError.wrongSecret(remaining: FillCrypto.maxLockoutFails - nextCount)
    }
  }

  /// Lockout wipe. VaultInbox/ survives: it holds saves the main app has not adopted yet.
  public func wipeForLockout(account: String) {
    for url in [copyURL, pendingURL, secretWrapURL, appWrapURL, saveSessionsURL] {
      try? fm.removeItem(at: url)
    }
    keychain.deleteBioFillKey(account: account)
    keychain.deleteDeviceKey(account: account)
    keychain.deleteFailCount(account: account)
    try? writeMeta(FillMeta(v: 1, wipedByLockout: true))
  }

  /// Phrase rotation suspension: keeps app.wrap and VaultInbox/.
  public func suspendForPhraseChange(account: String) {
    for url in [copyURL, pendingURL, secretWrapURL, saveSessionsURL] {
      try? fm.removeItem(at: url)
    }
    keychain.deleteBioFillKey(account: account)
    keychain.deleteFailCount(account: account)
    // Nothing set up for this account (never turned on, or already cleared):
    // leave no meta.json, or Settings would show a pause that never ends.
    let prev = readMeta()
    guard hasAppWrap(), prev?.account.map({ $0 == account }) ?? true else { return }
    var meta = prev ?? FillMeta(v: 1, account: account)
    meta.suspendedByPhraseChange = true
    meta.biometricEnabled = false
    meta.itemCount = 0
    try? writeMeta(meta)
  }

  /// Full clear. `keepOutbox == true` preserves `VaultInbox/`.
  public func clear(keepOutbox: Bool) {
    for url in [copyURL, pendingURL, metaURL, appWrapURL, secretWrapURL, saveSessionsURL] {
      try? fm.removeItem(at: url)
    }
    keychain.deleteAllFillItems()
    if !keepOutbox {
      if let entries = try? fm.contentsOfDirectory(at: inboxDir, includingPropertiesForKeys: nil) {
        for entry in entries {
          try? fm.removeItem(at: entry)
        }
      }
    }
  }

  public func removePendingCopy() {
    try? fm.removeItem(at: pendingURL)
  }

  public func loadUnlockedLogins(fillKey: Data, account: String) throws -> [FillLoginEntry] {
    guard let copyData = try? Data(contentsOf: copyURL) else {
      return []
    }
    let main = try FillCrypto.openFillCopy(copyData, fillKey: fillKey, account: account, pending: false)
    let floor = keychain.readLastCopyAt(account: account) ?? 0
    if main.updatedAt < floor {
      throw FillCryptoError.decryptFailed
    }
    var merged = main.items
    let pendingFloor = max(main.updatedAt, floor)
    if let pendingData = try? Data(contentsOf: pendingURL),
       let pending = try? FillCrypto.openFillCopy(pendingData, fillKey: fillKey, account: account, pending: true),
       pending.updatedAt >= pendingFloor {
      let existingIds = Set(merged.map(\.item))
      for item in pending.items {
        if existingIds.contains(item.item) {
          merged = merged.map { $0.item == item.item ? item : $0 }
        } else {
          merged.append(item)
        }
      }
    }
    return merged
  }

  public func writeOutboxItem(id: String, kind: String, wirePayload: String) throws {
    let lowerId = id.lowercased()
    guard UUID(uuidString: lowerId) != nil else { throw FillCryptoError.invalidEnvelope }
    let file = OutboxFile(v: 1, id: lowerId, kind: kind, payload: wirePayload)
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    let data = try encoder.encode(file)
    let dest = inboxDir.appendingPathComponent("\(lowerId).json")
    try writeAtomic(data, to: dest)
  }

  public func removeOutboxItem(id: String) throws {
    let lowerId = id.lowercased()
    guard UUID(uuidString: lowerId) != nil else { throw FillCryptoError.invalidEnvelope }
    let dest = inboxDir.appendingPathComponent("\(lowerId).json")
    if fm.fileExists(atPath: dest.path) {
      try fm.removeItem(at: dest)
    }
  }

  public struct SaveSessionRecord: Codable, Equatable, Sendable {
    public let rowId: String
    public let ts: TimeInterval
    public var completedInteractively: Bool

    public init(rowId: String, ts: TimeInterval, completedInteractively: Bool) {
      self.rowId = rowId
      self.ts = ts
      self.completedInteractively = completedInteractively
    }
  }

  private static let saveSessionLock = NSLock()
  private static let saveSessionTtl: TimeInterval = 600

  public var saveSessionsURL: URL { fillDir.appendingPathComponent("save-sessions.json") }

  private func loadPrunedSessionsLocked(now: TimeInterval) -> [String: SaveSessionRecord] {
    guard let data = try? Data(contentsOf: saveSessionsURL),
          let decoded = try? JSONDecoder().decode([String: SaveSessionRecord].self, from: data)
    else {
      return [:]
    }
    var kept: [String: SaveSessionRecord] = [:]
    for (k, v) in decoded where now - v.ts < Self.saveSessionTtl && v.ts <= now + 60 {
      kept[k] = v
    }
    return kept
  }

  public func readSaveSession(
    sessionID: String,
    now: TimeInterval = Date().timeIntervalSince1970
  ) -> SaveSessionRecord? {
    Self.saveSessionLock.lock()
    defer { Self.saveSessionLock.unlock() }
    let pruned = loadPrunedSessionsLocked(now: now)
    if let data = try? JSONEncoder().encode(pruned) {
      try? writeAtomic(data, to: saveSessionsURL)
    }
    return pruned[sessionID]
  }

  public func recordSaveSession(
    sessionID: String,
    rowId: String,
    completedInteractively: Bool,
    now: TimeInterval = Date().timeIntervalSince1970
  ) throws {
    guard !sessionID.isEmpty, UUID(uuidString: rowId.lowercased()) != nil else {
      throw FillCryptoError.invalidEnvelope
    }
    Self.saveSessionLock.lock()
    defer { Self.saveSessionLock.unlock() }
    var pruned = loadPrunedSessionsLocked(now: now)
    pruned[sessionID] = SaveSessionRecord(
      rowId: rowId.lowercased(),
      ts: now,
      completedInteractively: completedInteractively
    )
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    let data = try encoder.encode(pruned)
    try writeAtomic(data, to: saveSessionsURL)
  }

  public func removeSaveSession(
    sessionID: String,
    now: TimeInterval = Date().timeIntervalSince1970
  ) throws {
    Self.saveSessionLock.lock()
    defer { Self.saveSessionLock.unlock() }
    var pruned = loadPrunedSessionsLocked(now: now)
    pruned.removeValue(forKey: sessionID)
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    let data = try encoder.encode(pruned)
    try writeAtomic(data, to: saveSessionsURL)
  }

  /// Appends or replaces an optimistic entry in `pending.bin` (sealed under `F`
  /// with pending AAD) so newly saved logins or passkeys work offline immediately
  /// before the main app adopts `VaultInbox/`.
  public func upsertPendingLogin(_ entry: FillLoginEntry, fillKey: Data, account: String) throws {
    let floor = keychain.readLastCopyAt(account: account) ?? 0
    var existing: [FillLoginEntry] = []
    // Keep only entries `loadUnlockedLogins` would still accept: re-sealing an
    // older pending.bin above the floor would bring back logins a newer copy
    // changed, removed or made PIN-protected.
    if let data = try? Data(contentsOf: pendingURL),
       let opened = try? FillCrypto.openFillCopy(data, fillKey: fillKey, account: account, pending: true),
       opened.updatedAt >= floor {
      existing = opened.items.filter { $0.item != entry.item }
    }
    existing.append(entry)
    let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
    let payload = FillCopyPayload(
      v: 1,
      account: account,
      updatedAt: max(nowMs, floor),
      items: existing
    )
    let sealed = try FillCrypto.sealFillCopy(payload, fillKey: fillKey, pending: true)
    try writeAtomic(sealed, to: pendingURL)
  }
}
