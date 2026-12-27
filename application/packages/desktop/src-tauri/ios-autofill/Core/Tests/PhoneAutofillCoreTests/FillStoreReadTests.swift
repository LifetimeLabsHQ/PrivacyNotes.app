import Foundation
import XCTest
@testable import PhoneAutofillCore

final class FillStoreReadTests: XCTestCase {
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
