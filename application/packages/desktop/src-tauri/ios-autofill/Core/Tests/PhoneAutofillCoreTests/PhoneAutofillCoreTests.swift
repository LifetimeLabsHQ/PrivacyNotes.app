import AuthenticationServices
import CryptoKit
import Foundation
import XCTest
@testable import PhoneAutofillCore

final class PhoneAutofillCoreTests: XCTestCase {

  private func loadKatJson() throws -> [String: Any] {
    // Package lives at packages/desktop/src-tauri/ios-autofill/Core
    // Repo root is 5 directories above this test file's package root.
    let fileURL = URL(fileURLWithPath: #filePath)
    let repoRoot = fileURL
      .deletingLastPathComponent()  // PhoneAutofillCoreTests
      .deletingLastPathComponent()  // Tests
      .deletingLastPathComponent()  // Core
      .deletingLastPathComponent()  // ios-autofill
      .deletingLastPathComponent()  // src-tauri
      .deletingLastPathComponent()  // desktop
      .deletingLastPathComponent()  // packages
      .deletingLastPathComponent()  // repo root
    let fixtureURL = repoRoot.appendingPathComponent("tools/fixtures/phone-fill-kat.json")
    let data = try Data(contentsOf: fixtureURL)
    guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      XCTFail("KAT fixture must be a JSON object")
      throw FillCryptoError.invalidEnvelope
    }
    return json
  }

  private func dataFromB64(_ s: String) -> Data {
    Data(base64Encoded: s)!
  }

  func testFillCopyAndPendingCopyKat() throws {
    let kat = try loadKatJson()
    let account = kat["account"] as! String
    let fillKey = dataFromB64(kat["fillKeyB64"] as! String)

    let fillCopy = kat["fillCopy"] as! [String: Any]
    let bin = dataFromB64(fillCopy["binB64"] as! String)
    let opened = try FillCrypto.openFillCopy(bin, fillKey: fillKey, account: account, pending: false)
    XCTAssertEqual(opened.v, 1)
    XCTAssertEqual(opened.account, account)
    XCTAssertEqual(opened.items.count, 2)
    XCTAssertEqual(opened.items[0].item, "11111111-1111-4111-8111-111111111111")
    XCTAssertEqual(opened.items[0].name, "GitHub")
    XCTAssertEqual(opened.items[0].passkeys?.count, 1)
    XCTAssertEqual(opened.items[1].name, "Example Mail")

    // Wrong AAD (pending vs main) must fail
    XCTAssertThrowsError(try FillCrypto.openFillCopy(bin, fillKey: fillKey, account: account, pending: true))

    // Round-trip re-seal
    let resealed = try FillCrypto.sealFillCopy(
      opened,
      fillKey: fillKey,
      pending: false,
      fixedNonce: dataFromB64(fillCopy["nonceB64"] as! String)
    )
    let reopened = try FillCrypto.openFillCopy(resealed, fillKey: fillKey, account: account, pending: false)
    XCTAssertEqual(reopened, opened)

    // pending.bin
    let pendingCopy = kat["pendingCopy"] as! [String: Any]
    let pendingBin = dataFromB64(pendingCopy["binB64"] as! String)
    let openedPending = try FillCrypto.openFillCopy(pendingBin, fillKey: fillKey, account: account, pending: true)
    XCTAssertEqual(openedPending.items.count, 1)
    XCTAssertEqual(openedPending.items[0].item, "11111111-1111-4111-8111-111111111111")
    XCTAssertThrowsError(try FillCrypto.openFillCopy(pendingBin, fillKey: fillKey, account: account, pending: false))
  }

  func testAppWrapKat() throws {
    let kat = try loadKatJson()
    let localDataKey = dataFromB64(kat["localDataKeyB64"] as! String)
    let expectedSubkey = dataFromB64(kat["fillAppSubkeyB64"] as! String)
    let fillKey = dataFromB64(kat["fillKeyB64"] as! String)
    let dApp = dataFromB64(kat["deviceDAppB64"] as! String)

    let derivedSubkey = try FillCrypto.deriveFillAppSubkey(localDataKey: localDataKey)
    XCTAssertEqual(derivedSubkey, expectedSubkey)

    let appWrap = kat["appWrap"] as! [String: Any]
    let envData = try JSONSerialization.data(withJSONObject: appWrap["envelope"]!)
    let envelope = try JSONDecoder().decode(AppWrapEnvelope.self, from: envData)

    let derivedWrapKey = try FillCrypto.deriveFillAppWrapKey(
      fillAppSubkey: derivedSubkey,
      deviceAppSecret: dApp,
      hkdfSalt: dataFromB64(envelope.hkdfSalt)
    )
    XCTAssertEqual(derivedWrapKey, dataFromB64(appWrap["expectedWrapKeyB64"] as! String))

    let unwrapped = try FillCrypto.openAppWrap(envelope, expectedAccount: envelope.account, fillAppSubkey: derivedSubkey, deviceAppSecret: dApp)
    XCTAssertEqual(unwrapped, fillKey)
    XCTAssertThrowsError(try FillCrypto.openAppWrap(
      envelope, expectedAccount: String(repeating: "e", count: 64), fillAppSubkey: derivedSubkey, deviceAppSecret: dApp
    ))

    // Tampered keyEpoch must fail AAD verification
    let tampered = AppWrapEnvelope(
      v: envelope.v,
      account: envelope.account,
      keyEpoch: envelope.keyEpoch + 1,
      hkdfSalt: envelope.hkdfSalt,
      peerPub: envelope.peerPub,
      nonce: envelope.nonce,
      ct: envelope.ct
    )
    XCTAssertThrowsError(try FillCrypto.openAppWrap(tampered, expectedAccount: tampered.account, fillAppSubkey: derivedSubkey, deviceAppSecret: dApp))
  }

  func testSecretWrapsPinAndNfcPasscodeKat() throws {
    let kat = try loadKatJson()
    let fillKey = dataFromB64(kat["fillKeyB64"] as! String)
    let dSec = dataFromB64(kat["deviceDSecB64"] as! String)
    let wraps = kat["secretWraps"] as! [String: Any]

    // PIN
    let pinCase = wraps["pin"] as! [String: Any]
    let pinEnv = try JSONDecoder().decode(
      SecretWrapEnvelope.self,
      from: JSONSerialization.data(withJSONObject: pinCase["envelope"]!)
    )
    let short = SecretWrapEnvelope(
      account: pinEnv.account, secretKind: "pin", iterations: pinEnv.iterations,
      pbkdf2Salt: pinEnv.pbkdf2Salt, hkdfSalt: pinEnv.hkdfSalt, nonce: pinEnv.nonce,
      ct: Data(count: 47).base64EncodedString()
    )
    XCTAssertThrowsError(try FillCrypto.openSecretWrap(short, expectedAccount: pinEnv.account, secret: "sample", deviceSecret: Data())) {
      XCTAssertEqual($0 as? FillCryptoError, .invalidEnvelope)
    }
    let pinWrapKey = try FillCrypto.deriveFillSecretWrapKey(
      secret: pinCase["secret"] as! String,
      pbkdf2Salt: dataFromB64(pinEnv.pbkdf2Salt),
      hkdfSalt: dataFromB64(pinEnv.hkdfSalt),
      deviceSecret: dSec,
      iterations: pinEnv.iterations
    )
    XCTAssertEqual(pinWrapKey, dataFromB64(pinCase["expectedWrapKeyB64"] as! String))
    XCTAssertEqual(try FillCrypto.openSecretWrap(pinEnv, expectedAccount: pinEnv.account, secret: pinCase["secret"] as! String, deviceSecret: dSec), fillKey)
    XCTAssertThrowsError(try FillCrypto.openSecretWrap(pinEnv, expectedAccount: pinEnv.account, secret: pinCase["wrongSecret"] as! String, deviceSecret: dSec))

    XCTAssertThrowsError(try FillCrypto.openSecretWrap(
      pinEnv, expectedAccount: String(repeating: "e", count: 64), secret: pinCase["secret"] as! String, deviceSecret: dSec
    ))

    // Passcode: NFC + NFD succeed; NFKC and trimmed MUST fail
    let passCase = wraps["passcode"] as! [String: Any]
    let passEnv = try JSONDecoder().decode(
      SecretWrapEnvelope.self,
      from: JSONSerialization.data(withJSONObject: passCase["envelope"]!)
    )
    XCTAssertEqual(try FillCrypto.openSecretWrap(passEnv, expectedAccount: passEnv.account, secret: passCase["secretNfc"] as! String, deviceSecret: dSec), fillKey)
    XCTAssertEqual(try FillCrypto.openSecretWrap(passEnv, expectedAccount: passEnv.account, secret: passCase["secretNfd"] as! String, deviceSecret: dSec), fillKey)
    XCTAssertThrowsError(try FillCrypto.openSecretWrap(passEnv, expectedAccount: passEnv.account, secret: passCase["wrongNfkc"] as! String, deviceSecret: dSec))
    XCTAssertThrowsError(try FillCrypto.openSecretWrap(passEnv, expectedAccount: passEnv.account, secret: passCase["wrongTrimmed"] as! String, deviceSecret: dSec))
  }

  func testOutboxSealInboxAndPhoneProofKat() throws {
    let kat = try loadKatJson()
    let account = kat["account"] as! String
    let fillKey = dataFromB64(kat["fillKeyB64"] as! String)
    let inboxSecret = dataFromB64(kat["inboxSecretB64"] as! String)
    let inboxPublic = dataFromB64(kat["inboxPublicB64"] as! String)
    let outbox = kat["outbox"] as! [String: Any]

    // 1. login v1: open frozen wire and re-seal exact bytes with fixed esk/nonce
    let login = outbox["login"] as! [String: Any]
    let loginRowId = login["rowId"] as! String
    let loginWire = login["wireB64"] as! String
    let loginPlain = try FillCrypto.openInbox(
      wireB64: loginWire,
      inboxSecret: inboxSecret,
      account: account,
      rowId: loginRowId,
      kind: "login"
    )
    let loginResealed = try FillCrypto.sealInbox(
      plaintext: loginPlain,
      inboxPublic: inboxPublic,
      account: account,
      rowId: loginRowId,
      kind: "login",
      fixedEphemeralSecret: dataFromB64(login["eskB64"] as! String),
      fixedNonce: dataFromB64(login["nonceB64"] as! String)
    )
    XCTAssertEqual(loginResealed, loginWire)

    // 2. loginedit v2 + canonicalJson + phoneProof
    let edit = outbox["loginedit"] as! [String: Any]
    let editRowId = edit["rowId"] as! String
    let editItemId = edit["itemId"] as! String
    let editWire = edit["wireB64"] as! String
    let editPayload = edit["payload"] as! [String: Any]

    var stripped = editPayload
    stripped.removeValue(forKey: "phoneProof")
    let canonical = try FillCrypto.canonicalJson(stripped)
    XCTAssertEqual(canonical, edit["canonicalJsonWithoutPhoneProof"] as! String)

    let proof = try FillCrypto.phoneLoginEditProof(
      fillKey: fillKey,
      account: account,
      rowId: editRowId,
      itemId: editItemId,
      editObject: editPayload
    )
    XCTAssertEqual(proof, edit["expectedPhoneProof"] as! String)

    let editPlain = try FillCrypto.openInbox(
      wireB64: editWire,
      inboxSecret: inboxSecret,
      account: account,
      rowId: editRowId,
      kind: "loginedit"
    )
    let editResealed = try FillCrypto.sealInbox(
      plaintext: editPlain,
      inboxPublic: inboxPublic,
      account: account,
      rowId: editRowId,
      kind: "loginedit",
      fixedEphemeralSecret: dataFromB64(edit["eskB64"] as! String),
      fixedNonce: dataFromB64(edit["nonceB64"] as! String)
    )
    XCTAssertEqual(editResealed, editWire)
  }

  func testQueuedIdentityClearChecksAccountAndGenerationAtRemoval() async throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: temp) }
    let store = FillStore(containerDir: temp, keychain: InMemoryFillKeychain())
    try store.ensureDirectories()
    let owner = String(repeating: "ab", count: 32)
    try store.writeAtomic(FillStoreReadTests.appWrapData(owner), to: store.appWrapURL)
    let queue = DispatchQueue(label: "test.queuedClear")
    let updates = IdentityUpdates(queue: queue)
    for change in ["account", "generation", "none"] {
      let gate = AsyncStream<Void>.makeStream()
      let done = expectation(description: change)
      var cleared = false
      try queue.sync {
        try store.writeMeta(FillMeta(account: owner))
        updates.enqueue { _ in for await _ in gate.stream { break } }
        updates.enqueue { current in
          try? await IdentityUpdates.remove(ifCurrent: { current { store.ownedMeta(account: owner) != nil } }) {
            cleared = true
          }
          done.fulfill()
        }
        if change == "account" { try store.writeMeta(FillMeta(account: String(repeating: "cd", count: 32))) }
        if change == "generation" { updates.enqueue { _ in } }
      }
      gate.continuation.finish()
      await fulfillment(of: [done], timeout: 2)
      XCTAssertEqual(cleared, change == "none", change)
    }
  }

  func testIdentityRemovalIgnoresOnlyDisabledStores() async throws {
    try await IdentityUpdates.remove { throw ASCredentialIdentityStoreError(.storeDisabled) }
    do {
      try await IdentityUpdates.remove { throw CocoaError(.fileWriteUnknown) }
      XCTFail("A failed removal must reach the caller")
    } catch let error as CocoaError {
      XCTAssertEqual(error.code, .fileWriteUnknown)
    }
  }

  func testIdentityUpdatesWaitForCompletionAndSkipStaleReplacements() async {
    let queue = DispatchQueue(label: "test.identity")
    let updates = IdentityUpdates(queue: queue)
    let started = expectation(description: "in flight")
    let done = expectation(description: "drained")
    let resume = AsyncStream<Void>.makeStream()
    var events: [String] = []
    queue.sync {
      updates.enqueue { current in
        started.fulfill()
        for await _ in resume.stream { break }
        if current({ true }) { events.append("stale") }
        events.append("finished")
      }
    }
    await fulfillment(of: [started], timeout: 2)
    queue.sync {
      updates.enqueue { _ in events.append("clear") }
      updates.enqueue { current in
        XCTAssertFalse(current({ false }))
        XCTAssertTrue(current({ true }))
        events.append("new")
        done.fulfill()
      }
    }
    resume.continuation.finish()
    await fulfillment(of: [done], timeout: 2)
    XCTAssertEqual(events, ["finished", "clear", "new"])
  }

  func testLongestListedSuffixDefinesTheTenant() {
    let suffix = "blob.core.windows.net"
    XCTAssertNil(SiteMatcher.registrableDomain(suffix))
    XCTAssertEqual(SiteMatcher.registrableDomain("tenant." + suffix), "tenant." + suffix)
    XCTAssertEqual(SiteMatcher.registrableDomain("auth.tenant." + suffix), "tenant." + suffix)
  }

  func testTotpAndSiteMatcherKat() throws {
    let kat = try loadKatJson()
    let totpCases = kat["totp"] as! [[String: Any]]
    for c in totpCases {
      let input = c["input"] as! String
      let nowMs = (c["nowMs"] as! NSNumber).int64Value
      let params = try XCTUnwrap(TotpGenerator.parse(input))
      XCTAssertEqual(params.period, c["period"] as! Int)
      XCTAssertEqual(params.digits, c["digits"] as! Int)
      XCTAssertEqual(params.algorithm.rawValue, c["algorithm"] as! String)
      XCTAssertEqual(TotpGenerator.generateCode(params, nowMs: nowMs), c["code"] as! String)
    }

    let account = kat["account"] as! String
    let fillKey = dataFromB64(kat["fillKeyB64"] as! String)
    let fillCopy = kat["fillCopy"] as! [String: Any]
    let payload = try FillCrypto.openFillCopy(
      dataFromB64(fillCopy["binB64"] as! String),
      fillKey: fillKey,
      account: account,
      pending: false
    )

    let matchCases = kat["match"] as! [[String: Any]]
    for c in matchCases {
      let expected = c["expectItems"] as! [String]
      if let target = c["target"] as? String {
        let got = SiteMatcher.matchLogins(payload.items, for: target).map(\.item)
        XCTAssertEqual(got, expected, "target=\(target)")
      } else if let pkg = c["androidPackage"] as? String, let cert = c["certSha256"] as? String {
        let got = SiteMatcher.matchAndroidApp(payload.items, packageName: pkg, certSha256: cert).map(\.item)
        XCTAssertEqual(got, expected, "pkg=\(pkg)")
      }
    }

    if let regCases = kat["registrableDomain"] as? [[String: Any]] {
      for c in regCases {
        let host = c["host"] as! String
        let expected = c["expect"] as? String
        XCTAssertEqual(SiteMatcher.registrableDomain(host), expected, "host=\(host)")
      }
    }
  }

  func testLockoutWipesCopyAndWrapsWhilePreservingOutbox() throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent("pn-fill-test-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: temp) }

    let account = String(repeating: "ab", count: 32)
    let keychain = InMemoryFillKeychain()
    let store = FillStore(containerDir: temp, keychain: keychain)
    try store.ensureInstallMarkerOrCleanupOrphans()

    try keychain.ensureDeviceKey(account: account)
    let peerPub = try keychain.createEphemeralPeerPub()
    let dSec = try keychain.deriveDeviceSecret(account: account, peerPub: peerPub, context: FillCrypto.deviceSecretContext)
    let fillKey = try FillCrypto.randomBytes(32)

    let wrap = try FillCrypto.sealSecretWrap(
      fillKey: fillKey,
      secret: "4829",
      secretKind: "pin",
      account: account,
      deviceSecret: dSec,
      peerPub: peerPub
    )
    try store.writeAtomic(JSONEncoder().encode(wrap), to: store.secretWrapURL)
    try store.writeAtomic(Data("{\"v\":1}".utf8), to: store.appWrapURL)
    try store.writeAtomic(
      FillCrypto.sealFillCopy(FillCopyPayload(account: account, updatedAt: 1, items: []), fillKey: fillKey),
      to: store.copyURL
    )
    try keychain.saveBioFillKey(fillKey, account: account)
    try keychain.writeFailCount(0, account: account)

    // Stage an outbox passkey/login item that MUST survive lockout wipe
    let outboxId = "55555555-5555-4555-8555-555555555555"
    try store.writeOutboxItem(id: outboxId, kind: "login", wirePayload: "dummy-wire")

    // 9 wrong attempts keep files intact and decrement remaining tries
    for attempt in 1...9 {
      do {
        _ = try store.unlockWithSecret("0000", account: account)
        XCTFail("expected wrongSecret on attempt \(attempt)")
      } catch FillCryptoError.wrongSecret(let remaining) {
        XCTAssertEqual(remaining, 10 - attempt)
      }
      XCTAssertTrue(store.hasFillCopy())
      XCTAssertTrue(store.hasSecretWrap())
    }

    // 10th wrong attempt wipes copy & wraps, sets wipedByLockout, preserves outbox
    var callbackFired = false
    do {
      _ = try store.unlockWithSecret("0000", account: account, onLockoutWipe: { callbackFired = true })
      XCTFail("expected lockedOut on attempt 10")
    } catch FillCryptoError.lockedOut {
      // expected
    }
    XCTAssertTrue(callbackFired)
    XCTAssertFalse(store.hasFillCopy())
    XCTAssertFalse(store.hasSecretWrap())
    XCTAssertFalse(store.hasAppWrap())
    XCTAssertFalse(keychain.hasBioFillKey(account: account))
    XCTAssertEqual(store.readMeta()?.wipedByLockout, true)
    let outboxPath = store.inboxDir.appendingPathComponent("\(outboxId).json")
    XCTAssertTrue(FileManager.default.fileExists(atPath: outboxPath.path))
  }

  func testFreshInstallDeletesOrphanedKeychainItems() throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent("pn-fill-orphan-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: temp) }

    let account = String(repeating: "cd", count: 32)
    let keychain = InMemoryFillKeychain()
    try keychain.saveBioFillKey(Data(repeating: 7, count: 32), account: account)
    try keychain.saveInboxPublic(Data(repeating: 9, count: 32), account: account)
    XCTAssertTrue(keychain.hasBioFillKey(account: account))

    // Container has no install.marker -> must wipe orphaned Keychain items
    let store = FillStore(containerDir: temp, keychain: keychain)
    try store.ensureInstallMarkerOrCleanupOrphans()
    XCTAssertFalse(keychain.hasBioFillKey(account: account))
    XCTAssertNil(keychain.loadInboxPublic(account: account))
    XCTAssertTrue(FileManager.default.fileExists(atPath: store.installMarkerURL.path))
  }

  func testOnlyAMissingKeychainRecordAllowsALegacyCopy() throws {
    XCTAssertNil(try SecurityFillKeychain.decodeCopyFloor(errSecItemNotFound, item: nil))
    XCTAssertThrowsError(try SecurityFillKeychain.decodeCopyFloor(errSecInteractionNotAllowed, item: nil))
    for data in [Data([1]), Data(repeating: 255, count: 8)] {
      XCTAssertThrowsError(try SecurityFillKeychain.decodeCopyFloor(errSecSuccess, item: data as CFData))
    }
    let bytes = withUnsafeBytes(of: UInt64(1234).bigEndian) { Data($0) }
    XCTAssertEqual(try SecurityFillKeychain.decodeCopyFloor(errSecSuccess, item: bytes as CFData), 1234)
  }

  func testLoadUnlockedLoginsRejectsRolledBackFillCopy() throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent("pn-fill-rollback-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: temp) }

    let account = String(repeating: "ef", count: 32)
    let keychain = InMemoryFillKeychain()
    let store = FillStore(containerDir: temp, keychain: keychain)
    let fillKey = try FillCrypto.randomBytes(32)

    let olderBin = try FillCrypto.sealFillCopy(
      FillCopyPayload(account: account, updatedAt: 1000, items: []),
      fillKey: fillKey
    )
    try store.writeAtomic(olderBin, to: store.copyURL)
    XCTAssertNoThrow(try store.loadUnlockedLogins(fillKey: fillKey, account: account))
    keychain.lastCopyAt[account] = -1
    XCTAssertThrowsError(try store.loadUnlockedLogins(fillKey: fillKey, account: account))
    keychain.lastCopyAt.removeAll()
    try keychain.writeLastCopyAt(2000, account: account)
    XCTAssertThrowsError(try keychain.writeLastCopyAt(2000, account: account))
    XCTAssertThrowsError(try keychain.writeLastCopyAt(1000, account: account))
    XCTAssertEqual(keychain.lastCopyAt[account], 2000)

    XCTAssertThrowsError(try store.loadUnlockedLogins(fillKey: fillKey, account: account))

    let newerBin = try FillCrypto.sealFillCopy(
      FillCopyPayload(account: account, updatedAt: 2000, items: []),
      fillKey: fillKey
    )
    try store.writeAtomic(newerBin, to: store.copyURL)
    let loaded = try store.loadUnlockedLogins(fillKey: fillKey, account: account)
    XCTAssertTrue(loaded.isEmpty)
  }

  func testUpsertPendingLoginDropsEntriesBelowTheCopyFloor() throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent("pn-fill-pending-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: temp) }

    let account = String(repeating: "ef", count: 32)
    let keychain = InMemoryFillKeychain()
    let store = FillStore(containerDir: temp, keychain: keychain)
    let fillKey = try FillCrypto.randomBytes(32)
    func login(_ item: String, password: String) -> FillLoginEntry {
      FillLoginEntry(item: item, name: item, pinned: false, username: "u", password: password, totp: "", urls: ["https://example.com"])
    }
    let staleId = "11111111-1111-4111-8111-111111111111"
    let newId = "22222222-2222-4222-8222-222222222222"

    // An old pending.bin (T1) carries a since-changed login; the copy moved on to T2.
    let stalePending = try FillCrypto.sealFillCopy(
      FillCopyPayload(account: account, updatedAt: 1000, items: [login(staleId, password: "old")]),
      fillKey: fillKey,
      pending: true
    )
    try store.writeAtomic(stalePending, to: store.pendingURL)
    let copy = try FillCrypto.sealFillCopy(
      FillCopyPayload(account: account, updatedAt: 2000, items: [login(staleId, password: "new")]),
      fillKey: fillKey
    )
    try store.writeAtomic(copy, to: store.copyURL)
    try keychain.writeLastCopyAt(2000, account: account)

    // A new save must not re-stamp the stale entry above the floor.
    try store.upsertPendingLogin(login(newId, password: "fresh"), fillKey: fillKey, account: account)
    let loaded = try store.loadUnlockedLogins(fillKey: fillKey, account: account)
    XCTAssertEqual(loaded.first { $0.item == staleId }?.password, "new")
    XCTAssertEqual(loaded.first { $0.item == newId }?.password, "fresh")

    // A wall clock far ahead of the main copy must not extend a pending
    // entry's lifetime past the next copy.
    let next = try FillCrypto.sealFillCopy(
      FillCopyPayload(account: account, updatedAt: 2001, items: []), fillKey: fillKey)
    try keychain.writeLastCopyAt(2001, account: account)
    try store.writeAtomic(next, to: store.copyURL)
    XCTAssertTrue(try store.loadUnlockedLogins(fillKey: fillKey, account: account).isEmpty)
  }

  func testPhraseChangeSuspensionNeedsASetUp() throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent("pn-fill-suspend-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: temp) }
    let account = String(repeating: "ef", count: 32)
    let store = FillStore(containerDir: temp, keychain: InMemoryFillKeychain())

    // Never turned on: no meta.json, so Settings shows no pause.
    store.suspendForPhraseChange(account: account)
    XCTAssertNil(store.readMeta())

    let files = [store.copyURL, store.pendingURL, store.secretWrapURL, store.saveSessionsURL]
    for file in files { try store.writeAtomic(Data([1]), to: file) }
    try store.keychain.writeFailCount(4, account: account)
    try store.writeMeta(FillMeta(account: account))
    store.suspendForPhraseChange(account: account)
    try store.writeAtomic(Data("{}".utf8), to: store.appWrapURL)
    store.suspendForPhraseChange(account: account)
    XCTAssertTrue(files.allSatisfy { FileManager.default.fileExists(atPath: $0.path) })
    try store.writeAtomic(FillStoreReadTests.appWrapData(account), to: store.appWrapURL)
    store.suspendForPhraseChange(account: String(repeating: "cd", count: 32))
    try FileManager.default.removeItem(at: store.metaURL)
    store.suspendForPhraseChange(account: String(repeating: "cd", count: 32))
    XCTAssertNil(store.readMeta())
    XCTAssertTrue(files.allSatisfy { FileManager.default.fileExists(atPath: $0.path) })
    XCTAssertEqual(store.keychain.readFailCount(account: account), 4)
    try store.writeMeta(FillMeta(account: account))
    store.suspendForPhraseChange(account: account)
    XCTAssertTrue(store.hasAppWrap())
    XCTAssertFalse(files.contains { FileManager.default.fileExists(atPath: $0.path) })
    XCTAssertEqual(store.readMeta()?.suspendedByPhraseChange, true)
  }

  func testAppBoundLoginsAreRecognized() {
    let apkHash = "android:apk-key-hash:" + String(repeating: "A", count: 43)
    let certApp = "androidapp://com.example.app#sha256:" + String(repeating: "0", count: 64)
    XCTAssertTrue(SiteMatcher.isAppBoundLogin(urls: [apkHash]))
    XCTAssertTrue(SiteMatcher.isAppBoundLogin(urls: ["", certApp]))
    XCTAssertFalse(SiteMatcher.isAppBoundLogin(urls: [apkHash, "https://google.com"]))
    XCTAssertFalse(SiteMatcher.isAppBoundLogin(urls: [apkHash, "google.com"]))
    XCTAssertFalse(SiteMatcher.isAppBoundLogin(urls: []))
    XCTAssertFalse(SiteMatcher.isAppBoundLogin(urls: ["androidapp://com.example"]))
  }

  private func dataFromHex(_ hex: String) -> Data {
    var out = Data(capacity: hex.count / 2)
    var idx = hex.startIndex
    while idx < hex.endIndex {
      let next = hex.index(idx, offsetBy: 2)
      out.append(UInt8(hex[idx..<next], radix: 16)!)
      idx = next
    }
    return out
  }

  func testPasskeyAuthenticatorKatAndRoundTrip() throws {
    let kat = try loadKatJson()
    let pk = kat["passkey"] as! [String: Any]

    let rpId = pk["rpId"] as! String
    let credId = try XCTUnwrap(FillCrypto.base64UrlDecode(pk["credentialIdB64Url"] as! String))
    let pkcs8 = try XCTUnwrap(FillCrypto.base64UrlDecode(pk["pkcs8B64Url"] as! String))
    let expectedPub = dataFromHex(pk["publicKeyHex"] as! String)
    let expectedCose = dataFromHex(pk["coseKeyHex"] as! String)
    let expectedAuthCreate = dataFromHex(pk["authDataCreateHex"] as! String)
    let expectedAttObj = dataFromHex(pk["attestationObjectHex"] as! String)
    let expectedAuthAssert = dataFromHex(pk["authDataAssertHex"] as! String)
    let clientDataHash = dataFromHex(pk["clientDataHashHex"] as! String)
    let expectedSignedBytes = dataFromHex(pk["signedBytesHex"] as! String)
    let expectedSigDer = dataFromHex(pk["signatureDerHex"] as! String)
    let prfSecret = try XCTUnwrap(FillCrypto.base64UrlDecode(pk["prfSecretB64Url"] as! String))
    let prfFirst = dataFromHex(pk["prfFirstHex"] as! String)
    let prfSecond = dataFromHex(pk["prfSecondHex"] as! String)
    let expectedPrfFirst = dataFromHex(pk["expectedPrfFirstHex"] as! String)
    let expectedPrfSecond = dataFromHex(pk["expectedPrfSecondHex"] as! String)

    // Key parsing & public point
    let pub65 = try PasskeyAuthenticator.p256PublicKey(fromPkcs8: pkcs8)
    XCTAssertEqual(pub65, expectedPub)

    // Canonical CBOR COSE_Key & none attestation object
    let cose = try PasskeyAuthenticator.coseKeyEs256(publicKey: pub65)
    XCTAssertEqual(cose, expectedCose)

    let authCreate = try PasskeyAuthenticator.authenticatorData(
      rpId: rpId,
      flags: PasskeyAuthenticator.flagUP | PasskeyAuthenticator.flagUV | PasskeyAuthenticator.flagBE | PasskeyAuthenticator.flagBS | PasskeyAuthenticator.flagAT,
      attested: (credId, pub65)
    )
    XCTAssertEqual(authCreate, expectedAuthCreate)
    XCTAssertEqual(PasskeyAuthenticator.noneAttestationObject(authData: authCreate), expectedAttObj)

    // Assertion authData + direct clientDataHash signing (NO double-hash)
    let authAssert = try PasskeyAuthenticator.authenticatorData(
      rpId: rpId,
      flags: PasskeyAuthenticator.flagUP | PasskeyAuthenticator.flagUV | PasskeyAuthenticator.flagBE | PasskeyAuthenticator.flagBS
    )
    XCTAssertEqual(authAssert, expectedAuthAssert)
    XCTAssertEqual(authAssert + clientDataHash, expectedSignedBytes)
    XCTAssertTrue(
      PasskeyAuthenticator.verifyDerSignature(
        publicKey65: pub65,
        signedBytes: expectedSignedBytes,
        signatureDer: expectedSigDer
      )
    )

    // Assert with KAT passkey & verify DER signature + PRF outputs
    let sitePasskey = FillSitePasskey(
      v: 1,
      credentialId: pk["credentialIdB64Url"] as! String,
      rpId: rpId,
      userHandle: pk["userHandleB64Url"] as! String,
      userName: "alex@pn.test",
      displayName: "Alex",
      key: pk["pkcs8B64Url"] as! String,
      prfSecret: pk["prfSecretB64Url"] as! String,
      created: "2026-11-27T00:00:00.000Z"
    )
    let assertion = try PasskeyAuthenticator.assertPasskey(
      passkey: sitePasskey,
      clientDataHash: clientDataHash,
      prfEval: PasskeyPrfValues(first: prfFirst, second: prfSecond)
    )
    XCTAssertEqual(assertion.authData, expectedAuthAssert)
    XCTAssertTrue(
      PasskeyAuthenticator.verifyDerSignature(
        publicKey65: pub65,
        signedBytes: expectedSignedBytes,
        signatureDer: assertion.signatureDer
      )
    )
    XCTAssertEqual(assertion.prfResults?.first, expectedPrfFirst)
    XCTAssertEqual(assertion.prfResults?.second, expectedPrfSecond)
    XCTAssertEqual(try PasskeyAuthenticator.prfFromSecret(prfSecret: prfSecret, input: prfFirst), expectedPrfFirst)
    XCTAssertEqual(try PasskeyAuthenticator.prfFromSecret(prfSecret: prfSecret, input: prfSecond), expectedPrfSecond)

    // Create new passkey & immediately assert with it
    let reg = try PasskeyAuthenticator.createPasskey(
      rpId: "webauthn.io",
      userHandle: Data([1, 2, 3, 4, 5, 6, 7, 8]),
      userName: "alice@example.com",
      displayName: "Alice",
      prfEval: PasskeyPrfValues(first: prfFirst)
    )
    XCTAssertEqual(reg.credentialId.count, 16)
    XCTAssertNotNil(reg.prfResults?.first)
    let regPub = try PasskeyAuthenticator.p256PublicKey(
      fromPkcs8: try XCTUnwrap(FillCrypto.base64UrlDecode(reg.passkey.key))
    )
    let freshAssert = try PasskeyAuthenticator.assertPasskey(
      passkey: reg.passkey,
      clientDataHash: clientDataHash,
      prfEval: PasskeyPrfValues(first: prfFirst)
    )
    XCTAssertEqual(freshAssert.prfResults?.first, reg.prfResults?.first)
    XCTAssertTrue(
      PasskeyAuthenticator.verifyDerSignature(
        publicKey65: regPub,
        signedBytes: freshAssert.authData + clientDataHash,
        signatureDer: freshAssert.signatureDer
      )
    )
  }

  func testClipUtf16RespectsSurrogateAndGraphemeBoundaries() {
    // Each grinning face is 2 UTF-16 code units; 5 units fits at most 2 emoji (4 units).
    let faces = "😀😀😀"
    let clipped = PasskeyAuthenticator.clipUtf16(faces, maxUnits: 5)
    XCTAssertEqual(clipped, "😀😀")
    XCTAssertLessThanOrEqual(clipped.utf16.count, 5)

    // ZWJ family emoji is 11 UTF-16 units as one extended grapheme cluster.
    let family = "👨‍👩‍👧‍👦"
    XCTAssertEqual(PasskeyAuthenticator.clipUtf16(family, maxUnits: 5), "")
    XCTAssertEqual(PasskeyAuthenticator.clipUtf16("a" + family, maxUnits: 5), "a")
    XCTAssertEqual(PasskeyAuthenticator.clipUtf16(family, maxUnits: 11), family)
  }

  private let copyCases: [(name: String, pending: Bool)] = [("fillCopy", false), ("pendingCopy", true)]

  private func sha256Hex(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
  }

  private func assertFillError(
    _ expected: FillCryptoError,
    _ message: String = "",
    file: StaticString = #filePath,
    line: UInt = #line,
    _ body: () throws -> Any
  ) {
    XCTAssertThrowsError(try body(), message, file: file, line: line) { error in
      XCTAssertEqual(error as? FillCryptoError, expected, message, file: file, line: line)
    }
  }

  func testSealFillCopyRawKat() throws {
    let kat = try loadKatJson()
    let account = kat["account"] as! String
    let fillKey = dataFromB64(kat["fillKeyB64"] as! String)
    for (name, pending) in copyCases {
      let c = kat[name] as! [String: Any]
      let bin = dataFromB64(c["binB64"] as! String)
      let nonce = dataFromB64(c["nonceB64"] as! String)
      let aad = try FillCrypto.fillCopyAad(account: account, pending: pending)
      XCTAssertEqual(String(decoding: aad, as: UTF8.self), c["aad"] as! String, name)
      let padded = try AES.GCM.open(
        AES.GCM.SealedBox(combined: bin.subdata(in: 5..<bin.count)),
        using: SymmetricKey(data: fillKey),
        authenticating: aad
      )
      let resealed = try FillCrypto.sealFillCopyRaw(
        paddedPlaintext: padded,
        account: account,
        fillKey: fillKey,
        pending: pending,
        fixedNonce: nonce
      )
      XCTAssertEqual(resealed, bin, name)
    }
  }

  func testPadJsonBytesFillCopyKat() throws {
    let kat = try loadKatJson()
    let account = kat["account"] as! String
    let fillKey = dataFromB64(kat["fillKeyB64"] as! String)
    for (name, pending) in copyCases {
      let c = kat[name] as! [String: Any]
      let padded = try FillCrypto.padJsonBytes(Data((c["json"] as! String).utf8))
      let sealed = try FillCrypto.sealFillCopyRaw(
        paddedPlaintext: padded,
        account: account,
        fillKey: fillKey,
        pending: pending,
        fixedNonce: dataFromB64(c["nonceB64"] as! String)
      )
      XCTAssertEqual(sealed, dataFromB64(c["binB64"] as! String), name)
    }
  }

  func testPadJsonBytesBlockEdgeKat() throws {
    let vectors = try loadKatJson()["padJson"] as! [[String: Any]]
    for c in vectors {
      let body = Data(("\"" + String(repeating: "x", count: c["xCount"] as! Int) + "\"").utf8)
      XCTAssertEqual(body.count, c["bodyBytes"] as! Int)
      let padded = try FillCrypto.padJsonBytes(body)
      XCTAssertEqual(padded.count, c["paddedBytes"] as! Int, "body \(body.count)")
      XCTAssertEqual(sha256Hex(padded), c["paddedSha256Hex"] as! String, "body \(body.count)")
    }
  }

  func testFillCopyPayloadDecodesInFull() throws {
    let kat = try loadKatJson()
    let account = kat["account"] as! String
    let fillKey = dataFromB64(kat["fillKeyB64"] as! String)
    for (name, pending) in copyCases {
      let c = kat[name] as! [String: Any]
      let opened = try FillCrypto.openFillCopy(
        dataFromB64(c["binB64"] as! String),
        fillKey: fillKey,
        account: account,
        pending: pending
      )
      let decoded = try JSONSerialization.jsonObject(with: JSONEncoder().encode(opened))
      XCTAssertEqual(try FillCrypto.canonicalJson(decoded), try FillCrypto.canonicalJson(c["payload"]!), name)
    }
  }

  func testSealSecretWrapKat() throws {
    let kat = try loadKatJson()
    let account = kat["account"] as! String
    let fillKey = dataFromB64(kat["fillKeyB64"] as! String)
    let dSec = dataFromB64(kat["deviceDSecB64"] as! String)
    let wraps = kat["secretWraps"] as! [String: Any]
    for (name, secretField) in [("pin", "secret"), ("passcode", "secretNfc")] {
      let c = wraps[name] as! [String: Any]
      let env = try JSONDecoder().decode(
        SecretWrapEnvelope.self,
        from: JSONSerialization.data(withJSONObject: c["envelope"]!)
      )
      let sealed = try FillCrypto.sealSecretWrap(
        fillKey: fillKey,
        secret: c[secretField] as! String,
        secretKind: env.secretKind,
        account: account,
        deviceSecret: dSec,
        fixedPbkdf2Salt: dataFromB64(env.pbkdf2Salt),
        fixedHkdfSalt: dataFromB64(env.hkdfSalt),
        fixedNonce: dataFromB64(env.nonce)
      )
      XCTAssertEqual(sealed, env, name)
    }
  }

  func testDeriveFillSecretWrapKeyPasscodeKat() throws {
    let kat = try loadKatJson()
    let dSec = dataFromB64(kat["deviceDSecB64"] as! String)
    let passCase = (kat["secretWraps"] as! [String: Any])["passcode"] as! [String: Any]
    let env = try JSONDecoder().decode(
      SecretWrapEnvelope.self,
      from: JSONSerialization.data(withJSONObject: passCase["envelope"]!)
    )
    let expected = dataFromB64(passCase["expectedWrapKeyB64"] as! String)
    for field in ["secretNfc", "secretNfd"] {
      let wrapKey = try FillCrypto.deriveFillSecretWrapKey(
        secret: passCase[field] as! String,
        pbkdf2Salt: dataFromB64(env.pbkdf2Salt),
        hkdfSalt: dataFromB64(env.hkdfSalt),
        deviceSecret: dSec,
        iterations: env.iterations
      )
      XCTAssertEqual(wrapKey, expected, field)
    }
  }

  func testConstantsMatchWebPort() throws {
    let kat = try loadKatJson()
    let c = kat["constants"] as! [String: Any]
    XCTAssertEqual(FillCrypto.pbkdf2Iterations, c["pbkdf2Iterations"] as! Int)
    XCTAssertEqual(FillCrypto.padBlock, c["padBlock"] as! Int)
    XCTAssertEqual(FillCrypto.maxItems, c["maxItems"] as! Int)
    XCTAssertEqual(FillCrypto.maxPlaintextBytes, c["maxPlaintextBytes"] as! Int)
    // The salt sizes have no constant of their own: they sit in the random path of sealSecretWrap.
    let account = kat["account"] as! String
    for (kind, saltField) in [("pin", "pinSaltBytes"), ("passcode", "passcodeSaltBytes")] {
      let env = try FillCrypto.sealSecretWrap(
        fillKey: try FillCrypto.randomBytes(32),
        secret: "4829",
        secretKind: kind,
        account: account,
        deviceSecret: try FillCrypto.randomBytes(32)
      )
      XCTAssertEqual(dataFromB64(env.pbkdf2Salt).count, c[saltField] as! Int, kind)
      XCTAssertEqual(env.iterations, c["pbkdf2Iterations"] as! Int, kind)
    }
  }

  func testSealInboxRandomNonceLayoutAndRoundTrip() throws {
    let kat = try loadKatJson()
    let account = kat["account"] as! String
    let inboxSecret = dataFromB64(kat["inboxSecretB64"] as! String)
    let inboxPublic = dataFromB64(kat["inboxPublicB64"] as! String)
    let outbox = kat["outbox"] as! [String: Any]
    for kind in ["login", "loginedit"] {
      let c = outbox[kind] as! [String: Any]
      let rowId = c["rowId"] as! String
      let webWire = c["wireB64"] as! String
      let webRaw = dataFromB64(webWire)
      let plain = try FillCrypto.openInbox(
        wireB64: webWire,
        inboxSecret: inboxSecret,
        account: account,
        rowId: rowId,
        kind: kind
      )
      let seal = {
        self.dataFromB64(
          try FillCrypto.sealInbox(plaintext: plain, inboxPublic: inboxPublic, account: account, rowId: rowId, kind: kind)
        )
      }
      let first = try seal()
      let second = try seal()
      XCTAssertEqual(first.count, webRaw.count, kind)
      XCTAssertEqual(first[0], webRaw[0], kind)
      XCTAssertNotEqual(first.subdata(in: 1..<33), second.subdata(in: 1..<33), kind)
      XCTAssertNotEqual(first.subdata(in: 33..<57), second.subdata(in: 33..<57), kind)
      let reopened = try FillCrypto.openInbox(
        wireB64: first.base64EncodedString(),
        inboxSecret: inboxSecret,
        account: account,
        rowId: rowId,
        kind: kind
      )
      XCTAssertEqual(reopened, plain, kind)
    }
  }

  func testOpenInboxRejectsUnknownVersion() throws {
    let kat = try loadKatJson()
    let account = kat["account"] as! String
    let inboxSecret = dataFromB64(kat["inboxSecretB64"] as! String)
    let outbox = kat["outbox"] as! [String: Any]
    for (kind, version) in [("login", UInt8(2)), ("loginedit", UInt8(3))] {
      let c = outbox[kind] as! [String: Any]
      var raw = dataFromB64(c["wireB64"] as! String)
      raw[0] = version
      assertFillError(.invalidEnvelope, kind) {
        try FillCrypto.openInbox(
          wireB64: raw.base64EncodedString(),
          inboxSecret: inboxSecret,
          account: account,
          rowId: c["rowId"] as! String,
          kind: kind
        )
      }
    }
  }

  func testOpenInboxRejectsLowOrderEphemeralKey() throws {
    let kat = try loadKatJson()
    let login = (kat["outbox"] as! [String: Any])["login"] as! [String: Any]
    var raw = dataFromB64(login["wireB64"] as! String)
    raw.replaceSubrange(1..<33, with: Data(count: 32))
    assertFillError(.lowOrderPeerKey) {
      try FillCrypto.openInbox(
        wireB64: raw.base64EncodedString(),
        inboxSecret: self.dataFromB64(kat["inboxSecretB64"] as! String),
        account: kat["account"] as! String,
        rowId: login["rowId"] as! String,
        kind: "login"
      )
    }
  }

  func testOpenInboxRejectsShortRow() throws {
    let kat = try loadKatJson()
    let account = kat["account"] as! String
    let inboxSecret = dataFromB64(kat["inboxSecretB64"] as! String)
    let login = (kat["outbox"] as! [String: Any])["login"] as! [String: Any]
    let raw = dataFromB64(login["wireB64"] as! String)
    let minRow = 1 + 32 + 24 + 16
    func open(_ count: Int) throws -> Data {
      try FillCrypto.openInbox(
        wireB64: raw.prefix(count).base64EncodedString(),
        inboxSecret: inboxSecret,
        account: account,
        rowId: login["rowId"] as! String,
        kind: "login"
      )
    }
    assertFillError(.invalidEnvelope) { try open(minRow - 1) }
    // One byte more passes the length check and fails at the tag instead.
    assertFillError(.decryptFailed) { try open(minRow) }
  }

  func testSealInboxRejectsLowOrderInboxKey() throws {
    let kat = try loadKatJson()
    let login = (kat["outbox"] as! [String: Any])["login"] as! [String: Any]
    assertFillError(.lowOrderPeerKey) {
      try FillCrypto.sealInbox(
        plaintext: Data(count: 16),
        inboxPublic: Data(count: 32),
        account: kat["account"] as! String,
        rowId: login["rowId"] as! String,
        kind: "login"
      )
    }
  }

  func testOpenFillCopyRejectsBadHeaderAndShortEnvelope() throws {
    let kat = try loadKatJson()
    let account = kat["account"] as! String
    let fillKey = dataFromB64(kat["fillKeyB64"] as! String)
    let bin = dataFromB64((kat["fillCopy"] as! [String: Any])["binB64"] as! String)
    func open(_ bytes: Data) throws -> FillCopyPayload {
      try FillCrypto.openFillCopy(bytes, fillKey: fillKey, account: account)
    }
    // The header is outside the AAD, so only these checks refuse a changed one.
    var badMagic = bin
    badMagic[0] ^= 1
    assertFillError(.invalidEnvelope, "magic") { try open(badMagic) }
    var badVersion = bin
    badVersion[4] = 2
    assertFillError(.invalidEnvelope, "version") { try open(badVersion) }
    let minEnvelope = 5 + 12 + 16
    assertFillError(.invalidEnvelope, "short") { try open(bin.prefix(minEnvelope - 1)) }
    assertFillError(.decryptFailed, "minimum length") { try open(bin.prefix(minEnvelope)) }
  }
}
