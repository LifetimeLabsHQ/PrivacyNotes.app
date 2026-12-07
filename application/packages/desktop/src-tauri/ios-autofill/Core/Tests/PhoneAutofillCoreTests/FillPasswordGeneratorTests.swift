import XCTest
@testable import PhoneAutofillCore

final class FillPasswordGeneratorTests: XCTestCase {
  func testDefaultGeneratesTwentyUnambiguousCharacters() {
    let pw = FillPasswordGenerator.generate()
    XCTAssertEqual(pw.count, 20)
    let ambiguous = Set("0OoLl1I")
    XCTAssertFalse(pw.contains { ambiguous.contains($0) })
    XCTAssertTrue(pw.contains { $0.isUppercase })
    XCTAssertTrue(pw.contains { $0.isLowercase })
    XCTAssertTrue(pw.contains { $0.isNumber })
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
