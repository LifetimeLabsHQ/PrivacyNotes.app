import XCTest
@testable import PhoneAutofillCore

final class FillPasswordGeneratorTests: XCTestCase {

  func testRepeatedRequirementsUseOneSlotPerClass() {
    let rule = "required: [abc]; required: [cba]; required: digit;"
    XCTAssertEqual(FillPasswordGenerator.parsePasswordRules(rule)?.requiredGroups.count, 2)
    XCTAssertEqual(FillPasswordGenerator.mergePasswordRules([rule, rule, "required: digit"])?.requiredGroups.count, 2)
  }

  func testDefaultGeneratesTwentyUnambiguousCharacters() {
    let ambiguous = Set(VaultGeneratorContract.ambiguousChars)
    let allowedSymbols = Set(VaultGeneratorContract.symbols)
    var sawCapitalL = false
    for _ in 0 ..< 40 {
      let pw = FillPasswordGenerator.generate()
      XCTAssertEqual(pw.count, VaultGeneratorContract.defaultPasswordLength)
      XCTAssertFalse(pw.contains { ambiguous.contains($0) })
      XCTAssertTrue(pw.contains { $0.isUppercase })
      XCTAssertTrue(pw.contains { $0.isLowercase })
      XCTAssertTrue(pw.contains { $0.isNumber })
      XCTAssertTrue(pw.contains { allowedSymbols.contains($0) })
      for ch in pw where !ch.isLetter && !ch.isNumber {
        XCTAssertTrue(allowedSymbols.contains(ch), "Unexpected non-contract symbol \(ch) in \(pw)")
      }
      if pw.contains("L") { sawCapitalL = true }
    }
    XCTAssertTrue(sawCapitalL, "Uppercase L is not ambiguous in VaultGeneratorContract")
  }

  func testPinModeUsesFullZeroToNineDigits() {
    let opts = FillPasswordOptions(
      length: 32,
      includeUppercase: false,
      includeLowercase: false,
      includeDigits: true,
      includeSymbols: false,
      avoidAmbiguous: true
    )
    var seen = Set<Character>()
    for _ in 0 ..< 20 {
      let pin = FillPasswordGenerator.generate(options: opts)
      XCTAssertEqual(pin.count, 32)
      XCTAssertTrue(pin.allSatisfy { $0.isASCII && $0.isNumber })
      seen.formUnion(pin)
    }
    XCTAssertTrue(seen.contains("0") && seen.contains("1"), "PIN mode must keep 0 and 1")
  }

  func testParsesAndEnforcesApplePasswordRules() {
    let rules = "minlength: 14; maxlength: 18; required: upper; required: lower; required: digit; max-consecutive: 2;"
    for _ in 0 ..< 10 {
      let opts = FillPasswordOptions(length: 8, includeUppercase: true, includeLowercase: true, includeDigits: true, includeSymbols: false)
      let pw = FillPasswordGenerator.generate(options: opts, rules: [rules])
      XCTAssertGreaterThanOrEqual(pw.count, 14)
      XCTAssertLessThanOrEqual(pw.count, 18)
      XCTAssertTrue(pw.contains { $0.isUppercase })
      XCTAssertTrue(pw.contains { $0.isLowercase })
      XCTAssertTrue(pw.contains { $0.isNumber })
      var prev: Character?
      var run = 0
      for ch in pw {
        if ch == prev {
          run += 1
          XCTAssertLessThanOrEqual(run, 2)
        } else {
          prev = ch
          run = 1
        }
      }
    }
  }

  func testMergesFieldConfirmAndQuirkRulesWith256Cap() {
    let r1 = "minlength: 16; allowed: upper, lower, digit;"
    let r2 = "maxlength: 20; required: upper, digit;"
    let r3 = "minlength: 999;"
    let merged = FillPasswordGenerator.mergePasswordRules([r1, r2, r3])
    XCTAssertEqual(merged?.maxLength, 20)
    XCTAssertEqual(merged?.minLength, 20)

    let pw = FillPasswordGenerator.generate(rules: [r1, r2])
    XCTAssertEqual(pw.count, 20)
    let sym = Set("!@#$%^&*-_=+")
    XCTAssertFalse(pw.contains { sym.contains($0) })
  }

  func testDefaultOptionsRespectRequiredOnlyRulesWithoutInjectingSymbols() {
    let rules = "minlength: 14; maxlength: 18; required: upper; required: lower; required: digit; max-consecutive: 2;"
    let symbols = Set("!@#$%^&*-_=+")
    for _ in 0 ..< 20 {
      // Default FillPasswordOptions has includeSymbols: true.
      let pw = FillPasswordGenerator.generate(rules: [rules])
      XCTAssertGreaterThanOrEqual(pw.count, 14)
      XCTAssertLessThanOrEqual(pw.count, 18)
      XCTAssertFalse(pw.contains { symbols.contains($0) }, "Unexpected symbol in \(pw)")
      XCTAssertTrue(pw.contains { $0.isUppercase })
      XCTAssertTrue(pw.contains { $0.isLowercase })
      XCTAssertTrue(pw.contains { $0.isNumber })
      var prev: Character?
      var run = 0
      for ch in pw {
        run = (ch == prev) ? (run + 1) : 1
        prev = ch
        XCTAssertLessThanOrEqual(run, 2)
      }
    }
  }

  func testMaxConsecutiveOnePreservesRequiredClasses() {
    let rules = "minlength: 6; maxlength: 6; required: upper; required: lower; required: digit; max-consecutive: 1;"
    for _ in 0 ..< 25 {
      let pw = FillPasswordGenerator.generate(rules: [rules])
      XCTAssertEqual(pw.count, 6)
      XCTAssertTrue(pw.contains { $0.isUppercase })
      XCTAssertTrue(pw.contains { $0.isLowercase })
      XCTAssertTrue(pw.contains { $0.isNumber })
      let arr = Array(pw)
      for i in 1 ..< arr.count {
        XCTAssertNotEqual(arr[i], arr[i - 1])
      }
    }
  }

  func testRequiredOutsideAllowedAndOptionFilteringAndAlphanumericFuzz() {
    // 1. required: [~]; allowed: lower, upper, digit with default options (200 runs)
    let tildeRule = "minlength: 14; maxlength: 16; required: [~]; allowed: lower, upper, digit;"
    let tildeSet = Set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789~")
    for _ in 0 ..< 200 {
      let pw = FillPasswordGenerator.generate(rules: [tildeRule])
      XCTAssertTrue(pw.contains("~"), "Missing required tilde in \(pw)")
      XCTAssertTrue(pw.allSatisfy { tildeSet.contains($0) }, "Disallowed char in \(pw)")
    }

    // 2. allowed: ascii-printable on generateAlphanumeric must not inject symbols (200 runs)
    let asciiRule = "minlength: 16; allowed: ascii-printable; required: upper; required: lower; required: digit;"
    for _ in 0 ..< 200 {
      let pw = FillPasswordGenerator.generateAlphanumeric(rules: [asciiRule])
      XCTAssertTrue(pw.allSatisfy { $0.isLetter || $0.isNumber }, "Unexpected symbol in alphanumeric \(pw)")
      XCTAssertTrue(pw.contains { $0.isUppercase })
      XCTAssertTrue(pw.contains { $0.isLowercase })
      XCTAssertTrue(pw.contains { $0.isNumber })
    }

    // 3. required: special still honored on generateAlphanumeric when site demands it (50 runs)
    let specialReqRule = "minlength: 14; required: special; allowed: lower, upper, digit;"
    for _ in 0 ..< 50 {
      let pw = FillPasswordGenerator.generateAlphanumeric(rules: [specialReqRule])
      XCTAssertTrue(pw.contains { !$0.isLetter && !$0.isNumber }, "Missing required special in \(pw)")
    }

    // 4. Disabled Digits / Uppercase in FillPasswordOptions stays disabled even if in allowed:
    let basicAllowed = "minlength: 16; allowed: lower, upper, digit; required: lower;"
    let noDigitsOpts = FillPasswordOptions(includeUppercase: true, includeLowercase: true, includeDigits: false, includeSymbols: true)
    let noUpperOpts = FillPasswordOptions(includeUppercase: false, includeLowercase: true, includeDigits: true, includeSymbols: true)
    for _ in 0 ..< 100 {
      let pwNoDigits = FillPasswordGenerator.generate(options: noDigitsOpts, rules: [basicAllowed])
      XCTAssertFalse(pwNoDigits.contains { $0.isNumber }, "Disabled digits leaked into \(pwNoDigits)")
      let pwNoUpper = FillPasswordGenerator.generate(options: noUpperOpts, rules: [basicAllowed])
      XCTAssertFalse(pwNoUpper.contains { $0.isUppercase }, "Disabled uppercase leaked into \(pwNoUpper)")
    }

    // 5. Intra-string multiple allowed: declarations union cleanly without injecting symbols
    let multiAllowed = "minlength: 14; allowed: lower; allowed: upper; allowed: digit;"
    for _ in 0 ..< 50 {
      let pw = FillPasswordGenerator.generate(rules: [multiAllowed])
      XCTAssertEqual(pw.count, 20)
      XCTAssertTrue(pw.allSatisfy { $0.isLetter || $0.isNumber }, "Unexpected symbol in multiAllowed \(pw)")
    }
  }

  func testCustomAllowedCharsetHonored() {
    let rule = "minlength: 12; maxlength: 12; allowed: lower, [!@#]; required: [!@#];"
    let pw = FillPasswordGenerator.generate(rules: [rule])
    XCTAssertEqual(pw.count, 12)
    XCTAssertTrue(pw.contains { "!@#".contains($0) })
    XCTAssertFalse(pw.contains { $0.isNumber || $0.isUppercase })
  }

  func testEditSequenceSurvivesReopeningAndClockRollback() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = FillStore(containerDir: dir, keychain: InMemoryFillKeychain())
    XCTAssertEqual(try store.nextEditSequence(now: 100), 100)
    XCTAssertEqual(try store.nextEditSequence(now: 100), 101)
    let reopened = FillStore(containerDir: dir, keychain: InMemoryFillKeychain())
    XCTAssertEqual(try reopened.nextEditSequence(now: 50), 102)
  }

  func testIdleRequiresEveryProviderToFinishEvenAcrossClear() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: dir) }
    let app = FillStore(containerDir: dir, keychain: InMemoryFillKeychain())
    try app.ensureDirectories()
    XCTAssertTrue(app.outboxWritersIdle())
    let first = try app.beginOutboxSession()
    let second = try app.beginOutboxSession()
    defer { try? first.close(); try? second.close() }
    app.clear(keepOutbox: true)
    let reopened = FillStore(containerDir: dir, keychain: InMemoryFillKeychain())
    XCTAssertTrue(try FileManager.default.contentsOfDirectory(atPath: app.inboxDir.path).isEmpty)
    XCTAssertFalse(reopened.outboxWritersIdle())
    try first.close()
    XCTAssertFalse(reopened.outboxWritersIdle())
    let id = UUID().uuidString.lowercased()
    try app.writeOutboxItem(id: id, kind: "loginedit", wirePayload: "late")
    try second.close()
    XCTAssertTrue(reopened.outboxWritersIdle())
    XCTAssertTrue(FileManager.default.fileExists(atPath: app.inboxDir.appendingPathComponent("\(id).json").path))
  }

  func testDisableKeepsTheEditOnlyUntilAcknowledged() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = FillStore(containerDir: dir, keychain: InMemoryFillKeychain())
    let id = UUID().uuidString.lowercased()
    let file = store.inboxDir.appendingPathComponent("\(id).json")
    try store.writeOutboxItem(id: id, kind: "loginedit", wirePayload: "queued")
    let original = try Data(contentsOf: file)
    let artifacts = [store.copyURL, store.pendingURL, store.appWrapURL, store.secretWrapURL]
    for url in artifacts { try store.writeAtomic(Data([1]), to: url) }
    store.clear(keepOutbox: true)
    XCTAssertFalse(artifacts.contains { FileManager.default.fileExists(atPath: $0.path) })
    XCTAssertEqual(try Data(contentsOf: file), original)
    try store.removeOutboxItem(id: id)
    XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
  }

  func testOutboxRemoveAndSaveSessionsTtlPruning() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("pn-fill-gen-test-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = FillStore(containerDir: dir, keychain: InMemoryFillKeychain())
    let id1 = UUID().uuidString.lowercased()
    try store.writeOutboxItem(id: id1, kind: "login", wirePayload: "{\"v\":1}")
    XCTAssertTrue(FileManager.default.fileExists(atPath: store.inboxDir.appendingPathComponent("\(id1).json").path))
    try store.removeOutboxItem(id: id1)
    XCTAssertFalse(FileManager.default.fileExists(atPath: store.inboxDir.appendingPathComponent("\(id1).json").path))
    XCTAssertThrowsError(try store.removeOutboxItem(id: "../bad"))

    let rowId = UUID().uuidString.lowercased()
    try store.recordSaveSession(sessionID: "s-expired", rowId: rowId, completedInteractively: false, now: 1000)
    try store.recordSaveSession(sessionID: "s-fresh", rowId: rowId, completedInteractively: true, now: 2000)
    XCTAssertNil(store.readSaveSession(sessionID: "s-expired", now: 2100))
    let fresh = store.readSaveSession(sessionID: "s-fresh", now: 2100)
    XCTAssertEqual(fresh?.completedInteractively, true)
    XCTAssertEqual(fresh?.rowId, rowId)
  }
}
