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

  // Validate the opened descriptor and read only its measured length, even if a peer replaces the file.
  func readRegular(_ url: URL, maxBytes: Int) throws -> Data? {
    let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    guard fd >= 0 else {
      if errno == ENOENT { return nil }
      throw FillCryptoError.invalidEnvelope
    }
    let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    defer { try? handle.close() }
    var info = stat()
    guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
          info.st_size >= 0, info.st_size <= maxBytes else { throw FillCryptoError.invalidEnvelope }
    let size = Int(info.st_size)
    var data = Data()
    while data.count < size {
      guard let chunk = try handle.read(upToCount: min(size - data.count, 64 * 1024)), !chunk.isEmpty else {
        throw FillCryptoError.invalidEnvelope
      }
      data.append(chunk)
    }
    return data
  }

  private static let metadataLimit = 64 * 1024
  private static let copyLimit = FillCrypto.maxPlaintextBytes + 5 + 12 + 16

  private func loadMeta() throws -> FillMeta? {
    guard let data = try readRegular(metaURL, maxBytes: Self.metadataLimit) else { return nil }
    return try JSONDecoder().decode(FillMeta.self, from: data)
  }

  public func readMeta() -> FillMeta? {
    try? loadMeta()
  }

  // An absent meta file can be rebuilt from the wrap. An unreadable one cannot prove ownership.
  public func ownedAppWrap(for account: String?) -> (owner: String, json: String, meta: FillMeta)? {
    guard let data = try? readRegular(appWrapURL, maxBytes: Self.metadataLimit),
          let wrap = try? JSONDecoder().decode(AppWrapEnvelope.self, from: data),
          (try? FillCrypto.appWrapParts(wrap, expectedAccount: account ?? wrap.account)) != nil,
          let json = String(data: data, encoding: .utf8) else { return nil }
    do {
      if let meta = try loadMeta() {
        guard meta.account == wrap.account else { return nil }
        return (wrap.account, json, meta)
      }
    } catch {
      return nil
    }
    let secret = readSecretWrap()
    let recovered = FillMeta(
      account: wrap.account, updatedAt: try? keychain.readLastCopyAt(account: wrap.account),
      secretKind: secret?.account == wrap.account ? secret?.secretKind : nil,
      biometricEnabled: keychain.hasBioFillKey(account: wrap.account),
      quickTypeEnabled: false
    )
    return (wrap.account, json, recovered)
  }

  public func ownedMeta(account: String) -> FillMeta? {
    ownedAppWrap(for: account)?.meta
  }

  public func writeMeta(_ meta: FillMeta) throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    let data = try encoder.encode(meta)
    try writeAtomic(data, to: metaURL)
  }

  public func readAppWrap() -> AppWrapEnvelope? {
    guard let data = try? readRegular(appWrapURL, maxBytes: Self.metadataLimit) else { return nil }
    return try? JSONDecoder().decode(AppWrapEnvelope.self, from: data)
  }

  public func readSecretWrap() -> SecretWrapEnvelope? {
    guard let data = try? readRegular(secretWrapURL, maxBytes: Self.metadataLimit) else { return nil }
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
      let fillKey = try FillCrypto.openSecretWrap(wrap, expectedAccount: account, secret: secret, deviceSecret: deviceSecret)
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
  @discardableResult
  public func suspendForPhraseChange(account: String) -> Bool {
    guard var meta = ownedMeta(account: account) else { return false }
    for url in [copyURL, pendingURL, secretWrapURL, saveSessionsURL] {
      try? fm.removeItem(at: url)
    }
    keychain.deleteBioFillKey(account: account)
    keychain.deleteFailCount(account: account)
    meta.suspendedByPhraseChange = true
    meta.biometricEnabled = false
    meta.itemCount = 0
    try? writeMeta(meta)
    return true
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
    guard let copyData = try? readRegular(copyURL, maxBytes: Self.copyLimit) else {
      return []
    }
    let main = try FillCrypto.openFillCopy(copyData, fillKey: fillKey, account: account, pending: false)
    let floor = try keychain.readLastCopyAt(account: account) ?? 0
    if main.updatedAt < floor {
      throw FillCryptoError.decryptFailed
    }
    return mergingPending(into: main, fillKey: fillKey)
  }

  func mergingPending(into main: FillCopyPayload, fillKey: Data) -> [FillLoginEntry] {
    var merged = main.items
    if let pendingData = try? readRegular(pendingURL, maxBytes: Self.copyLimit),
       let pending = try? FillCrypto.openFillCopy(pendingData, fillKey: fillKey, account: main.account, pending: true),
       pending.updatedAt >= main.updatedAt {
      let existingIds = Set(merged.map(\.item))
      let spaces = Set((main.spaces ?? []).map(\.id))
      for item in pending.items {
        guard item.effectiveSpaceId == "personal" || spaces.contains(item.effectiveSpaceId) else { continue }
        if item.involvesSharedSpace && !existingIds.contains(item.item) && !item.item.hasPrefix("pending:") { continue }
        if existingIds.contains(item.item) {
          merged = merged.map { $0.item == item.item ? item : $0 }
        } else {
          merged.append(item)
        }
      }
    }
    return merged
  }

  // App and extension run in separate processes. The inbox directory survives
  // clear and its shared locks end even if the system terminates the extension.
  public func beginOutboxSession() throws -> FileHandle {
    try ensureDirectories()
    let fd = open(inboxDir.path, O_RDONLY | O_DIRECTORY)
    guard fd >= 0 else { throw FillCryptoError.invalidEnvelope }
    guard flock(fd, LOCK_SH) == 0 else {
      close(fd)
      throw FillCryptoError.invalidEnvelope
    }
    return FileHandle(fileDescriptor: fd, closeOnDealloc: true)
  }

  public func outboxWritersIdle() -> Bool {
    let fd = open(inboxDir.path, O_RDONLY | O_DIRECTORY)
    guard fd >= 0 else { return false }
    defer { close(fd) }
    return flock(fd, LOCK_EX | LOCK_NB) == 0
  }

  // The app and extension have independent executors. Hold this directory
  // lock through Apple's async write. The outbox and edit sequence use the
  // two child directories independently.
  public func beginIdentityUpdate() async throws -> FileHandle {
    let fd = open(fillDir.deletingLastPathComponent().path, O_RDONLY | O_DIRECTORY)
    guard fd >= 0 else { throw FillCryptoError.invalidEnvelope }
    let lease = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    for _ in 0..<250 {
      if flock(fd, LOCK_EX | LOCK_NB) == 0 { return lease }
      guard errno == EWOULDBLOCK else { break }
      try await Task.sleep(nanoseconds: 20_000_000)
    }
    throw FillCryptoError.ioError("identity store busy")
  }

  public func acceptsIdentityUpdate(_ expected: FillMeta) -> Bool {
    guard let live = readMeta(), let account = expected.account, live.account == account,
      let stamp = expected.updatedAt, live.updatedAt == stamp else { return false }
    return live.quickTypeEnabled == true && live.suspendedByPhraseChange != true &&
      live.wipedByLockout != true && hasAppWrap() && hasFillCopy()
  }

  /// Different provider instances can save edits within the same millisecond.
  public func nextEditSequence(now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) throws -> Int64 {
    try ensureDirectories()
    let fd = open(fillDir.path, O_RDONLY | O_DIRECTORY)
    guard fd >= 0 else { throw FillCryptoError.invalidEnvelope }
    defer { close(fd) }
    guard flock(fd, LOCK_EX) == 0 else { throw FillCryptoError.invalidEnvelope }
    let url = fillDir.appendingPathComponent("edit-sequence")
    var last: Int64 = 0
    if fm.fileExists(atPath: url.path) {
      guard let data = try readRegular(url, maxBytes: Self.metadataLimit), let value = Int64(String(decoding: data, as: UTF8.self)),
            value >= 0, value < 9_007_199_254_740_991 else { throw FillCryptoError.invalidEnvelope }
      last = value
    }
    let next = max(now, last + 1)
    try writeAtomic(Data(String(next).utf8), to: url)
    return next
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
    guard let data = try? readRegular(saveSessionsURL, maxBytes: Self.copyLimit),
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
    let copyTime = try keychain.readLastCopyAt(account: account)
    let floor = copyTime ?? 0
    var existing: [FillLoginEntry] = []
    // Keep only entries `loadUnlockedLogins` would still accept: re-sealing an
    // older pending.bin above the floor would bring back logins a newer copy
    // changed, removed or made PIN-protected.
    if let data = try? readRegular(pendingURL, maxBytes: Self.copyLimit),
       let opened = try? FillCrypto.openFillCopy(data, fillKey: fillKey, account: account, pending: true),
       opened.updatedAt >= floor {
      existing = opened.items.filter { $0.item != entry.item }
    }
    existing.append(entry)
    // Bind pending edits to this copy. A fast clock could otherwise carry
    // them past the next refresh (PhoneAutofillCoreTests).
    let payload = FillCopyPayload(
      v: 1,
      account: account,
      updatedAt: copyTime ?? Int64(Date().timeIntervalSince1970 * 1000),
      items: existing
    )
    let sealed = try FillCrypto.sealFillCopy(payload, fillKey: fillKey, pending: true)
    try writeAtomic(sealed, to: pendingURL)
  }
}
