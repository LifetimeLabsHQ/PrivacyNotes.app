import XCTest
@testable import PhoneAutofillCore

final class FillVaultGeneratorTests: XCTestCase {
  private typealias Generator = FillVaultGenerator
  private typealias Contract = VaultGeneratorContract

  func testPasswordAlphabetAndEntropy() {
    let options = FillPasswordOptions(length: 4)
    let groups = [Contract.uppercase, Contract.lowercase, Contract.digits, Contract.symbols]
    let outcomes = groups.reduce(24) { $0 * $1.count }
    XCTAssertEqual(Generator.passwordBits(options), log2(Double(outcomes)), accuracy: 1e-10)
    for _ in 0..<40 {
      let password = Generator.generatePassword(options)
      XCTAssertEqual(password.count, 4)
      XCTAssertTrue(groups.allSatisfy { group in password.contains(where: group.contains) })
      XCTAssertTrue(Set(password).isDisjoint(with: Contract.ambiguousChars))
    }
    let long = FillPasswordOptions(length: 128, includeUppercase: false, includeDigits: false,
                                   includeSymbols: false, avoidAmbiguous: false)
    XCTAssertEqual(Generator.generatePassword(long).count, 128)
    XCTAssertEqual(Generator.passwordBits(long), 128 * log2(26.0), accuracy: 1e-10)
    let pin = FillPasswordOptions(length: 6, includeUppercase: false, includeLowercase: false, includeSymbols: false)
    let values = (0..<100).map { _ in Generator.generatePassword(pin) }
    XCTAssertTrue(values.allSatisfy { $0.count == 6 })
    XCTAssertEqual(Set(values.joined()), Set(Contract.fullDigits))
    XCTAssertEqual(Generator.passwordBits(pin), log2(1_000_000.0), accuracy: 1e-10)
  }

  func testAppleRulesAndStrengthBoundaries() {
    let rules = ["minlength: 8; maxlength: 8; required: digit; max-consecutive: 1;"]
    let password = Generator.generatePassword(.init(), rules: rules)
    XCTAssertEqual(password.count, 8)
    XCTAssertTrue(password.allSatisfy(\.isNumber))
    XCTAssertTrue(Generator.satisfies(password, rules: rules))
    XCTAssertFalse(Generator.satisfies("11234567", rules: rules))
    XCTAssertFalse(Generator.satisfies("abcdefgh", rules: rules))
    XCTAssertFalse(Generator.satisfies("12345", rules: rules))
    XCTAssertEqual([0, 39.99, 40, 59.99, 60, 89.99, 90].map(FillStrength.init(bits:)),
                   [.weak, .weak, .fair, .fair, .strong, .strong, .veryStrong])
  }

  func testBip39AndPassphraseModes() {
    let words = Set(Generator.wordList)
    XCTAssertEqual(words.count, 2048)
    XCTAssertEqual(Generator.wordList.first, "abandon")
    XCTAssertEqual(Generator.wordList.last, "zoo")
    for mode in FillPhraseOptions.Capitalization.allCases {
      for separator in Contract.passphraseSeparators {
        let options = FillPhraseOptions(words: 20, separator: separator, capitalize: mode, digits: 9, symbols: 9)
        let phrase = Generator.generatePassphrase(options)
        let parts = phrase.components(separatedBy: separator).map { String($0.prefix(while: \.isLetter)) }
        XCTAssertEqual(parts.count, 20)
        XCTAssertTrue(parts.allSatisfy { words.contains($0.lowercased()) })
        XCTAssertEqual(phrase.filter { Contract.digits.contains($0) }.count, 9)
        XCTAssertEqual(phrase.filter { Contract.symbols.contains($0) }.count, 9)
        switch mode {
        case .none: XCTAssertEqual(parts, parts.map { $0.lowercased() })
        case .one: XCTAssertEqual(parts.filter { $0.first?.isUppercase == true }.count, 1)
        case .all: XCTAssertEqual(parts, parts.map(\.capitalized))
        case .upper: XCTAssertEqual(parts, parts.map { $0.uppercased() })
        case .random: XCTAssertTrue(parts.allSatisfy { [$0.capitalized, $0.uppercased(), $0.lowercased()].contains($0) })
        }
      }
    }
    var options = FillPhraseOptions(words: 3, capitalize: .none, digits: 0)
    XCTAssertEqual(Generator.passphraseBits(options), 33)
    options.capitalize = .one
    XCTAssertEqual(Generator.passphraseBits(options), 33 + log2(3.0), accuracy: 1e-10)
    options.capitalize = .random
    options.digits = 2
    options.symbols = 1
    XCTAssertEqual(Generator.passphraseBits(options), 33 + log2(27.0 * 6 * 64 * 3 * 5), accuracy: 1e-10)
  }

  func testUsernameSeparatorsAndSuffixes() {
    let words = Set(Generator.wordList)
    for separator in Contract.usernameSeparators {
      let name = Generator.generateUsername(.init(words: 4, separator: separator, symbol: true))
      XCTAssertTrue(Contract.symbols.contains(name.last!))
      XCTAssertTrue((100...999).contains(Int(name.dropLast().suffix(3)) ?? 0))
      if !separator.isEmpty {
        let parts = String(name.dropLast(4)).components(separatedBy: separator)
        XCTAssertEqual(parts.count, 4)
        XCTAssertTrue(parts.allSatisfy { words.contains($0.lowercased()) && $0 == $0.capitalized })
      }
    }
    XCTAssertTrue(words.contains(Generator.generateUsername(.init(words: 1, capitalize: false, number: false))))
  }

  func testAliasInputsAndTags() {
    XCTAssertEqual(Generator.extractSiteTag(" https://www.id.My-Shop.co.uk:443/a "), "myshop")
    for host in ["", "localhost", "127.0.0.1", "https://[::1]/"] {
      XCTAssertEqual(Generator.extractSiteTag(host), "")
    }
    for email in ["a@localhost", "a@a..com", "a@-a.com", "a@@a.com", "+@a.com", "x y@a.com",
                  String(repeating: "x", count: 250) + "@a.org"] {
      XCTAssertNil(Generator.parseAliasEmail(email))
    }
    XCTAssertEqual(Generator.parseAliasDomain("@@HTTPS://Example.org/path"), "example.org")
    XCTAssertEqual(Generator.parseAliasDomain("münchen.de"), "münchen.de")
    for domain in ["a.com:80", "a-.com", ".org", "a..org", "a@b.org"] {
      XCTAssertNil(Generator.parseAliasDomain(domain))
    }
    var config = FillAliasConfig(style: "plus", email: " Me+old@Sample.ORG ", domain: "@sample.org", useSite: true, random: false)
    XCTAssertEqual(Generator.generateAlias(config, siteHint: "login.demo.com"), "Me+demo@sample.org")
    config.style = "catchall"
    XCTAssertEqual(Generator.generateAlias(config, siteHint: "demo.com"), "demo@sample.org")
    config.random = true
    let alias = Generator.generateAlias(config, siteHint: "demo.com")
    XCTAssertTrue(alias.hasPrefix("demo.") && alias.hasSuffix("@sample.org"))
    let tag = alias.dropFirst(5).prefix(while: { $0 != "@" })
    XCTAssertEqual(tag.count, 4)
    XCTAssertTrue(tag.allSatisfy(Contract.aliasTagChars.contains))
    config.useSite = false
    config.random = false
    XCTAssertTrue(Generator.wordList.contains(String(Generator.generateAlias(config, siteHint: "demo.com").prefix { $0 != "@" })))
    config.domain = ""
    XCTAssertEqual(Generator.generateAlias(config, siteHint: "demo.com"), "")
  }

  func testLegacyAndExpandedVaultRoundTrip() throws {
    let legacy = #"{"v":1,"account":"sample","updatedAt":1,"items":[{"v":2,"kind":"login","item":"a","name":"A","pinned":false,"username":"user","password":"pw","totp":"","urls":[]}]}"#
    let old = try JSONDecoder().decode(FillCopyPayload.self, from: Data(legacy.utf8))
    XCTAssertNil(old.cards)
    XCTAssertNil(old.identities)
    XCTAssertNil(old.aliasConfig)
    XCTAssertNil(old.items.first?.extrasV)
    let json = """
    {"v":1,"account":"\(String(repeating: "a", count: 64))","updatedAt":1,
    "items":[{"v":2,"kind":"login","item":"a","name":"A","pinned":false,"username":"user","password":"pw",
    "totp":"","urls":[],"extrasV":1,"fields":[{"type":"question","label":"City","value":"Paris"}],
    "notes":"note","signIn":"google","expires":"2027-01-01"}],
    "cards":[{"v":2,"kind":"card","item":"b","name":"B","pinned":true,"holder":"Ada","number":"1234",
    "expMonth":"02","expYear":"29","cvv":"123","network":"Visa","billingZip":"456","fieldsOmitted":true}],
    "identities":[{"v":2,"kind":"identity","item":"c","name":"C","pinned":false,"title":"","firstName":"Ada",
    "middleName":"","lastName":"","suffix":"","birthDate":"","username":"","company":"","jobTitle":"","ssn":"",
    "passportNumber":"","licenseNumber":"","email":"","phone":"","address1":"","address2":"","address3":"",
    "city":"","state":"","postalCode":"","country":"","notesOmitted":true}],
    "aliasConfig":{"style":"plus","email":"me@example.org","domain":"","useSite":true,"random":false}}
    """
    let payload = try JSONDecoder().decode(FillCopyPayload.self, from: Data(json.utf8))
    XCTAssertEqual(payload.items.first?.fields?.first?.value, "Paris")
    XCTAssertEqual(payload.cards?.first?.billingZip, "456")
    XCTAssertEqual(payload.identities?.first?.firstName, "Ada")
    XCTAssertEqual(payload.aliasConfig?.email, "me@example.org")
    let key = Data(repeating: 7, count: 32)
    let sealed = try FillCrypto.sealFillCopy(payload, fillKey: key)
    XCTAssertEqual(try FillCrypto.openFillCopy(sealed, fillKey: key, account: payload.account), payload)
    var draft = FillLoginDraft(payload.items[0])
    draft.fields = []
    draft.notes = ""
    let result = try draft.edit(payload.items[0], rowId: "row", sequence: 1)
    XCTAssertEqual(result.payload["setFields"] as? [[String: String]], [])
    XCTAssertEqual(result.payload["set"] as? [String: String], ["notes": ""])
    XCTAssertEqual(result.entry.signIn, "google")
    XCTAssertEqual(result.entry.expires, "2027-01-01")
  }

  func testOmittedExtrasNeverBecomeReplacements() throws {
    for version: Int? in [nil, 1] {
      let entry = FillLoginEntry(item: "id", name: "demo", pinned: true, username: "user", password: "pw",
                                 totp: "secret", urls: ["https://example.org", "https://extra.org"],
                                 extrasV: version, notesOmitted: version == 1, fieldsOmitted: version == 1)
      var draft = FillLoginDraft(entry)
      draft.notes = "ignored"
      draft.fields = [.init(type: "text", label: "ignored", value: "ignored")]
      XCTAssertThrowsError(try draft.edit(entry, rowId: "row", sequence: 2))
      draft.password = "new"
      draft.url = "https://example.com"
      let result = try draft.edit(entry, rowId: "row", sequence: 2)
      XCTAssertEqual(result.payload["set"] as? [String: String], ["password": "new", "url": draft.url])
      XCTAssertNil(result.payload["setFields"])
      XCTAssertNil(result.entry.fields)
      XCTAssertNil(result.entry.notes)
      XCTAssertEqual(result.entry.totp, "secret")
      XCTAssertEqual(result.entry.urls, [draft.url, "https://extra.org"])
    }
  }
}
