import Foundation
import XCTest
@testable import PhoneAutofillCore

final class FillStoreReadTests: XCTestCase {
  func testRejectsMismatchedLoginSpaces() throws {
    let account = String(repeating: "ab", count: 32)
    let key = try FillCrypto.randomBytes(32)
    let shared = "shared:\(UUID().uuidString)"
    let id = UUID().uuidString
    let personal = #"{"id":"personal","name":"Home","shared":false}"#
    let team = #"{"id":"\#(shared)","name":"Team","shared":true}"#
    func open(_ spaces: String, _ item: String, _ space: String?) throws -> FillCopyPayload {
      let json = """
      {"v":1,"account":"\(account)","updatedAt":1,"spaces":[\(spaces)],
      "items":[{"v":2,"kind":"login","item":"\(item)","name":"Demo","pinned":false,
      "username":"u","password":"pw","totp":"","urls":[]\(space.map { ",\"spaceId\":\"\($0)\"" } ?? "")}]}
      """
      let bytes = try FillCrypto.sealFillCopyRaw(paddedPlaintext: FillCrypto.padJsonBytes(Data(json.utf8)),
                                                 account: account, fillKey: key)
      return try FillCrypto.openFillCopy(bytes, fillKey: key, account: account)
    }
    let both = "\(personal),\(team)"
    XCTAssertThrowsError(try open(both, "\(shared):\(id)", nil))
    XCTAssertThrowsError(try open(both, id, shared))
    XCTAssertThrowsError(try open(both, "\(shared):bad", shared))
    XCTAssertThrowsError(try open(personal, "\(shared):\(id)", shared))
    XCTAssertThrowsError(try open(both, id, "unknown"))
    XCTAssertThrowsError(try open("\(both),\(team)", id, nil))
    XCTAssertThrowsError(try open(both.replacingOccurrences(of: "true", with: "false"), id, nil))
    let copy = try open(both, "\(shared):\(id)", shared)
    XCTAssertEqual(copy.spaces?.last?.name, "Team")
    XCTAssertEqual(copy.items.first?.spaceId, shared)
    XCTAssertEqual(try open(team, id, nil).items.first?.effectiveSpaceId, "personal")
  }

  func testLoginDestinationsAndSharedProof() throws {
    let key = Data(repeating: 7, count: 32)
    let account = String(repeating: "ab", count: 32)
    let row = "11111111-1111-4111-8111-111111111111"
    let team = FillSpace(id: "shared:22222222-2222-4222-8222-222222222222", name: "Team", shared: true)
    let work = FillSpace(id: "work", name: "Work", shared: false)
    let login: [String: Any] = ["v": 1, "id": row, "name": "Demo", "password": "test"]
    func routed(_ destination: FillSpace?, _ fillKey: Data?) throws -> [String: Any] {
      var payload = login
      try FillCrypto.routeNewLogin(&payload, to: destination, fillKey: fillKey, account: account, rowId: row)
      return payload
    }
    XCTAssertNil(try routed(FillLoginDraft().destination, nil)["spaceId"])
    XCTAssertEqual(try routed(work, key)["spaceId"] as? String, "work")
    XCTAssertNil(try routed(work, key)["phoneProof"])
    XCTAssertThrowsError(try routed(team, nil))
    XCTAssertThrowsError(try routed(FillSpace(id: team.id, name: team.name, shared: false), key))
    let shared = try routed(team, key)
    XCTAssertEqual(shared["spaceId"] as? String, team.id)
    // The web verifier uses the row ID for both IDs until the new item exists.
    XCTAssertEqual(shared["phoneProof"] as? String, "2ET3jvPskSq3nyrSLUj3PDMNB4YvCvyVq9c0GS_rNPY")
  }

  func testPickerAndEditsKeepSameLoginInDifferentSpacesSeparate() throws {
    let team = FillSpace(id: "shared:\(UUID().uuidString)", name: "Team", shared: true)
    let personal = FillSpace(id: "personal", name: "Home", shared: false)
    let id = UUID().uuidString
    func login(_ item: String, _ space: String?) -> FillLoginEntry {
      FillLoginEntry(item: item, name: "Site", pinned: false, username: "user", password: "pw",
                     totp: "", urls: ["https://example.com"], spaceId: space)
    }
    let mine = login(id, nil)
    let shared = login("\(team.id):\(id)", team.id)
    let entries = [mine, shared]
    XCTAssertEqual(SiteMatcher.pickerPartition(entries, matching: "example.com").matches, entries)
    let filtered = SiteMatcher.pickerPartition(entries, matching: "example.com", spaceId: team.id)
    XCTAssertEqual(filtered.matches, [shared])
    XCTAssertTrue(filtered.other.isEmpty)
    XCTAssertNil(FillLoginEntry.defaultUpdateTarget(entries, username: "user"))
    XCTAssertNil(FillLoginEntry.defaultUpdateTarget([shared], username: "user"))
    XCTAssertEqual(FillLoginEntry.defaultUpdateTarget([mine], username: "user"), id)

    let passkey = FillSitePasskey(credentialId: "id", rpId: "example.com", userHandle: "a", userName: "user",
                                  displayName: "user", key: "", prfSecret: "", created: "")
    XCTAssertFalse(mine.replacing(passkeys: [passkey]).allowsDestination(team))
    var edit = FillLoginDraft(shared)
    edit.password = "changed"
    let update = try edit.edit(shared, rowId: id, sequence: 1)
    XCTAssertEqual(update.payload["sourceSpaceId"] as? String, team.id)
    XCTAssertNil(update.payload["spaceId"])
    XCTAssertEqual(update.entry.spaceId, team.id)
    edit = FillLoginDraft(shared)
    edit.destination = FillSpace(id: "shared:\(UUID().uuidString)", name: "Other", shared: true)
    XCTAssertThrowsError(try edit.edit(shared, rowId: id, sequence: 2))
    edit.destination = personal
    let moved = try edit.edit(shared, rowId: id, sequence: 2)
    XCTAssertEqual(moved.payload["item"] as? String, shared.item)
    XCTAssertEqual(moved.payload["sourceSpaceId"] as? String, team.id)
    XCTAssertEqual(moved.payload["spaceId"] as? String, "personal")
    XCTAssertFalse(moved.entry.canEditLogin)
    XCTAssertTrue(moved.entry.involvesSharedSpace)
    edit = FillLoginDraft(mine)
    edit.destination = team
    let sent = try edit.edit(mine, rowId: id, sequence: 3)
    XCTAssertNil(sent.payload["sourceSpaceId"])
    XCTAssertEqual(sent.payload["spaceId"] as? String, team.id)
    XCTAssertFalse(sent.entry.canEditLogin)

    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = FillStore(containerDir: dir, keychain: InMemoryFillKeychain())
    let key = try FillCrypto.randomBytes(32)
    let account = String(repeating: "ab", count: 32)
    let copy = FillCopyPayload(account: account, updatedAt: 1, items: entries, spaces: [personal, team])
    let duplicate = FillCopyPayload(account: account, updatedAt: 1, items: [mine, mine])
    XCTAssertThrowsError(try FillCrypto.openFillCopy(FillCrypto.sealFillCopy(duplicate, fillKey: key),
                                                     fillKey: key, account: account))
    try store.writeAtomic(FillCrypto.sealFillCopy(copy, fillKey: key), to: store.copyURL)
    try store.upsertPendingLogin(moved.entry, fillKey: key, account: account)
    try store.upsertPendingLogin(sent.entry, fillKey: key, account: account)
    let merged = try store.loadUnlockedLogins(fillKey: key, account: account)
    XCTAssertEqual(merged, [sent.entry, moved.entry])
    XCTAssertTrue(merged.allSatisfy(\.involvesSharedSpace))
  }

  func testPickerAppliesEligibilityBeforePreferringExactHosts() {
    let host = "billing.company.example"
    func login(_ id: String, _ site: String, eligible: Bool = true) -> FillLoginEntry {
      FillLoginEntry(item: id, name: "", pinned: false, username: "", password: eligible ? "pw" : "",
                     totp: eligible ? "JBSWY3DPEHPK3PXP" : "!", urls: ["https://" + site])
    }
    let unusable = login("unusable", host, eligible: false)
    let sibling = login("sibling", "auth.company.example")
    let exact = login("exact", host)
    let other = login("other", "unrelated.example")
    let checks: [(FillLoginEntry) -> Bool] = [{ !$0.password.isEmpty }, { TotpGenerator.parse($0.totp) != nil }]
    for eligible in checks {
      let entries = [unusable, sibling, other]
      let fallback = SiteMatcher.pickerPartition(entries, matching: host, eligible: eligible)
      XCTAssertEqual(fallback.matches, [sibling])
      XCTAssertEqual(fallback.other, [other])
      let preferred = SiteMatcher.pickerPartition(entries + [exact], matching: host, eligible: eligible)
      XCTAssertEqual(preferred.matches, [exact])
      XCTAssertEqual(preferred.other, [sibling, other])
      let manual = SiteMatcher.pickerPartition(entries, matching: nil, eligible: eligible)
      XCTAssertTrue(manual.matches.isEmpty)
      XCTAssertEqual(manual.other, [sibling, other])
    }
  }

  func testUnicodeAndPunycodeHostsMatchExactly() {
    let unicode = "https://MÜNCHEN.de:443/login"
    let ascii = "xn--mnchen-3ya.de"
    func login(_ url: String) -> FillLoginEntry {
      FillLoginEntry(item: url, name: "", pinned: false, username: "", password: "pw", totp: "", urls: [url])
    }
    let sibling = login("auth.münchen.de")
    for (saved, target) in [(unicode, ascii), (ascii, unicode)] {
      XCTAssertEqual(SiteMatcher.matchLogins([sibling, login(saved)], for: target), [login(saved)])
    }
    XCTAssertEqual(SiteMatcher.matchLogins([sibling], for: "billing." + ascii), [sibling])
    XCTAssertTrue(SiteMatcher.matchLogins([login("münchen.github.io")], for: "other.github.io").isEmpty)
    XCTAssertTrue(SiteMatcher.matchLogins([login("straße.de")], for: "strasse.de").isEmpty)
  }

  func testMobileSuffixRules() {
    for suffix in ["storage.googleapis.com", "ondigitalocean.app", "s3.us-east-1.amazonaws.com", "co.at", "gov.it", "gc.ca"] {
      func login(_ tenant: String) -> FillLoginEntry {
        FillLoginEntry(item: tenant, name: tenant, pinned: false, username: "", password: "", totp: "",
                       urls: ["https://mail.\(tenant).\(suffix)"])
      }
      let matches = SiteMatcher.matchLogins([login("bob"), login("alice")], for: "auth.alice.\(suffix)")
      XCTAssertEqual(matches.map(\.item), ["alice"])
    }
    XCTAssertEqual(SiteMatcher.registrableDomain("a.sample.k12.ak.us"), "sample.k12.ak.us")
    XCTAssertEqual(SiteMatcher.registrableDomain("a.sample.readthedocs.io"), "sample.readthedocs.io")
    XCTAssertEqual(SiteMatcher.registrableDomain("a.sample.b.ck"), "sample.b.ck")
    XCTAssertEqual(SiteMatcher.registrableDomain("a.www.ck"), "www.ck")
  }

  func testNonExactSavedHostSurfacesSubdomainAndCrossSiteHostsOnly() {
    let entry = FillLoginEntry(
      item: "1",
      name: "Work SSO",
      pinned: false,
      username: "alice@company.example",
      password: "pw",
      totp: "",
      urls: ["https://other.net/login", "https://auth.company.example/signin"]
    )
    XCTAssertNil(SiteMatcher.nonExactSavedHost(for: entry, target: "https://auth.company.example/login"))
    XCTAssertEqual(SiteMatcher.nonExactSavedHost(for: entry, target: "https://billing.company.example/login"), "auth.company.example")
    XCTAssertEqual(SiteMatcher.nonExactSavedHost(for: entry, target: "https://unrelated.org"), "other.net")
    XCTAssertNil(SiteMatcher.nonExactSavedHost(for: entry, target: nil))

    let appOnly = FillLoginEntry(
      item: "2",
      name: "Native",
      pinned: false,
      username: "alice",
      password: "pw",
      totp: "",
      urls: ["androidapp://com.example.app#sha256:" + String(repeating: "0", count: 64)]
    )
    XCTAssertNil(SiteMatcher.nonExactSavedHost(for: appOnly, target: "https://billing.company.example"))
  }

  func testStoreSkipsOversizedMetadata() throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: temp) }
    let store = FillStore(containerDir: temp, keychain: InMemoryFillKeychain())
    let data = try JSONEncoder().encode(FillMeta(v: 1, account: String(repeating: "a", count: 64)))
    try store.writeAtomic(data, to: store.metaURL)
    XCTAssertNotNil(store.readMeta())
    try store.writeAtomic(data + Data(repeating: 32, count: 65536), to: store.metaURL)
    XCTAssertNil(store.readMeta())
  }

  static func appWrapData(_ account: String) throws -> Data {
    try JSONEncoder().encode(AppWrapEnvelope(
      account: account, keyEpoch: 1, hkdfSalt: Data(count: 32).base64EncodedString(),
      nonce: Data(count: 12).base64EncodedString(), ct: Data(count: 48).base64EncodedString()
    ))
  }

  func testSuspendRequiresConsistentOwnerBeforeRemovingCopy() throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: temp) }
    let store = FillStore(containerDir: temp, keychain: InMemoryFillKeychain())
    let owner = String(repeating: "a", count: 64)
    let other = String(repeating: "b", count: 64)
    try store.writeAtomic(Self.appWrapData(owner), to: store.appWrapURL)
    try store.writeAtomic(Data([1]), to: store.copyURL)
    XCTAssertEqual(store.ownedAppWrap(for: nil)?.owner, owner)
    XCTAssertNil(store.ownedAppWrap(for: other))
    store.suspendForPhraseChange(account: other)
    XCTAssertTrue(store.hasFillCopy())
    XCTAssertNil(store.readMeta())
    try store.writeMeta(FillMeta(v: 1, account: other))
    XCTAssertNil(store.ownedAppWrap(for: owner))
    store.suspendForPhraseChange(account: owner)
    XCTAssertTrue(store.hasFillCopy())
    try store.writeAtomic(Data("{}".utf8), to: store.metaURL)
    store.suspendForPhraseChange(account: owner)
    XCTAssertTrue(store.hasFillCopy())
    try store.writeMeta(FillMeta(v: 1, account: owner))
    store.suspendForPhraseChange(account: owner)
    XCTAssertFalse(store.hasFillCopy())
  }

  func testWrongWrapSizeFailsBeforeDerivation() throws {
    let account = String(repeating: "a", count: 64)
    let wrapped = AppWrapEnvelope(
      account: account, keyEpoch: 1, hkdfSalt: Data(count: 32).base64EncodedString(),
      nonce: Data(count: 12).base64EncodedString(), ct: Data(count: 47).base64EncodedString()
    )
    XCTAssertThrowsError(try FillCrypto.openAppWrap(wrapped, expectedAccount: wrapped.account, fillAppSubkey: Data(), deviceAppSecret: Data())) {
      XCTAssertEqual($0 as? FillCryptoError, .invalidEnvelope)
    }
  }

  func testOpenCopyFromSlice() throws {
    let key = Data(repeating: 7, count: 32)
    let payload = FillCopyPayload(account: String(repeating: "a", count: 64), updatedAt: 2, items: [])
    let bin = try FillCrypto.sealFillCopy(payload, fillKey: key)
    let framed = Data([0]) + bin
    XCTAssertEqual(try FillCrypto.openFillCopy(framed.dropFirst(), fillKey: key, account: payload.account), payload)
    XCTAssertNotEqual(try FillCrypto.sealFillCopy(payload, fillKey: key), bin)
  }

  func testStoreReadsOnlyRegularFilesWithinTheRequestedSize() throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: temp) }
    let store = FillStore(containerDir: temp, keychain: InMemoryFillKeychain())
    try store.writeAtomic(Data([0, 1]), to: store.copyURL)
    XCTAssertEqual(try store.readRegular(store.copyURL, maxBytes: 2), Data([0, 1]))
    XCTAssertThrowsError(try store.readRegular(store.copyURL, maxBytes: 1))
    XCTAssertThrowsError(try store.readRegular(store.fillDir, maxBytes: 4096))
    XCTAssertNil(try store.readRegular(store.pendingURL, maxBytes: 2))
  }

  func testMissingMetadataKeepsQuickTypeOffUntilReenabled() throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: temp) }
    let store = FillStore(containerDir: temp, keychain: InMemoryFillKeychain())
    let owner = String(repeating: "a", count: 64)
    try store.writeAtomic(Self.appWrapData(owner), to: store.appWrapURL)
    try store.writeMeta(FillMeta(account: owner, quickTypeEnabled: false))
    XCTAssertEqual(store.ownedMeta(account: owner)?.quickTypeEnabled, false)
    try FileManager.default.removeItem(at: store.metaURL)

    let status = try XCTUnwrap(store.ownedAppWrap(for: nil))
    XCTAssertEqual(status.meta.quickTypeEnabled, false)
    XCTAssertNil(store.readMeta())
    var refreshed = try XCTUnwrap(store.ownedMeta(account: owner))
    refreshed.itemCount = 1
    try store.writeMeta(refreshed)
    XCTAssertEqual(store.ownedAppWrap(for: owner)?.meta.quickTypeEnabled, false)
    refreshed.quickTypeEnabled = true
    try store.writeMeta(refreshed)
    XCTAssertEqual(store.ownedMeta(account: owner)?.quickTypeEnabled, true)
  }

  func testOwnerCanRecoverMetadataOnlyWhenAbsent() throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: temp) }
    let store = FillStore(containerDir: temp, keychain: InMemoryFillKeychain())
    let owner = String(repeating: "a", count: 64)
    let other = String(repeating: "b", count: 64)
    XCTAssertNil(store.ownedMeta(account: owner))
    let invalid = AppWrapEnvelope(account: owner, keyEpoch: 1, hkdfSalt: "", nonce: "", ct: "")
    try store.writeAtomic(JSONEncoder().encode(invalid), to: store.appWrapURL)
    XCTAssertNil(store.ownedMeta(account: owner))
    try store.writeAtomic(Self.appWrapData(owner), to: store.appWrapURL)
    try store.keychain.writeLastCopyAt(123, account: owner)
    let secret = SecretWrapEnvelope(
      account: owner, secretKind: "passcode", iterations: 600_000,
      pbkdf2Salt: Data(count: 24).base64EncodedString(), hkdfSalt: Data(count: 32).base64EncodedString(),
      nonce: Data(count: 12).base64EncodedString(), ct: Data(count: 48).base64EncodedString()
    )
    try store.writeAtomic(JSONEncoder().encode(secret), to: store.secretWrapURL)
    XCTAssertNil(store.ownedMeta(account: other))
    let recovered = try XCTUnwrap(store.ownedMeta(account: owner))
    XCTAssertEqual(store.ownedAppWrap(for: owner)?.meta, recovered)
    XCTAssertEqual(recovered.account, owner)
    XCTAssertEqual(recovered.updatedAt, 123)
    XCTAssertEqual(recovered.secretKind, "passcode")
    XCTAssertNil(store.readMeta())
    XCTAssertTrue(store.suspendForPhraseChange(account: owner))
    XCTAssertEqual(store.readMeta()?.account, owner)
    XCTAssertEqual(store.readMeta()?.suspendedByPhraseChange, true)
  }

  func testWrapReadersCheckTheFileBudget() throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: temp) }
    let store = FillStore(containerDir: temp, keychain: InMemoryFillKeychain())
    let owner = String(repeating: "a", count: 64)
    let app = try Self.appWrapData(owner)
    let secret = try JSONEncoder().encode(SecretWrapEnvelope(
      account: owner, secretKind: "pin", iterations: 600_000,
      pbkdf2Salt: Data(count: 16).base64EncodedString(), hkdfSalt: Data(count: 32).base64EncodedString(),
      nonce: Data(count: 12).base64EncodedString(), ct: Data(count: 48).base64EncodedString()
    ))
    for size in [65536, 65537] {
      try store.writeAtomic(app + Data(repeating: 32, count: size - app.count), to: store.appWrapURL)
      try store.writeAtomic(secret + Data(repeating: 32, count: size - secret.count), to: store.secretWrapURL)
      XCTAssertEqual(store.readAppWrap() != nil, size == 65536)
      XCTAssertEqual(store.readSecretWrap() != nil, size == 65536)
      XCTAssertEqual(store.ownedMeta(account: owner) != nil, size == 65536)
    }
  }

  func testSecretWrapBudget() {
    for (size, rounds) in [(65, 100_000), (16, 2_000_001)] {
      XCTAssertThrowsError(try FillCrypto.deriveFillSecretWrapKey(
        secret: "sample", pbkdf2Salt: Data(count: size), hkdfSalt: Data(count: 32),
        deviceSecret: Data(count: 32), iterations: rounds
      ))
    }
  }
}
