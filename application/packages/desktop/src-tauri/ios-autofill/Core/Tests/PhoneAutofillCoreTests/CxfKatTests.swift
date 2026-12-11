import AuthenticationServices
import Foundation
import XCTest

/// Decodes the shared known-answer fixtures (`tools/fixtures/cxf-kat.json`,
/// `cxf-login-kat.json`) with the system's own decoder, which refuses a whole
/// `ASExportedCredentialData` document for one value it does not accept, and
/// compares what the system writes back with what the web app wrote. Only
/// three encoder spellings are allowed to differ: padded base64 in `fingerprint`
/// and `privateKey`, empty lists or objects left out, `favorite` left out when false.
final class CxfKatTests: XCTestCase {
  private func loadExpected(_ name: String) throws -> Data {
    // Package lives at packages/desktop/src-tauri/ios-autofill/Core
    var repoRoot = URL(fileURLWithPath: #filePath)
    for _ in 0..<8 { repoRoot.deleteLastPathComponent() }
    let data = try Data(contentsOf: repoRoot.appendingPathComponent("tools/fixtures/\(name)"))
    let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    return try JSONSerialization.data(withJSONObject: try XCTUnwrap(json["expected"]))
  }

  /// The document without the three spellings the system's encoder changes.
  private func canonical(_ value: Any, key: String? = nil) -> Any? {
    if let object = value as? [String: Any] {
      var out: [String: Any] = [:]
      for (name, member) in object {
        if name == "favorite", (member as? Bool) == false { continue }
        if let kept = canonical(member, key: name) { out[name] = kept }
      }
      return out.isEmpty ? nil : out
    }
    if let list = value as? [Any] {
      let out = list.compactMap { canonical($0) }
      return out.isEmpty ? nil : out
    }
    if let text = value as? String, key == "fingerprint" || key == "privateKey" {
      return text
        .replacingOccurrences(of: "=", with: "")
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
    }
    return value
  }

  private func sortedJson(_ data: Data) throws -> String {
    let kept = try XCTUnwrap(canonical(try JSONSerialization.jsonObject(with: data)))
    let out = try JSONSerialization.data(withJSONObject: kept, options: [.sortedKeys, .prettyPrinted, .withoutEscapingSlashes])
    return String(decoding: out, as: UTF8.self)
  }

  @available(macOS 26.0, iOS 26.0, *)
  private func decode(_ name: String) throws -> (doc: ASExportedCredentialData, written: Data, expected: Data) {
    let expected = try loadExpected(name)
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .secondsSince1970
    let doc = try decoder.decode(ASExportedCredentialData.self, from: expected)
    let encoder = JSONEncoder()
    // Whole seconds: the default strategy writes seconds since 2001 as a fraction.
    encoder.dateEncodingStrategy = .custom { date, encoder in
      var container = encoder.singleValueContainer()
      try container.encode(Int64(date.timeIntervalSince1970.rounded(.down)))
    }
    return (doc, try encoder.encode(doc), expected)
  }

  func testSystemDecoderReadsTheExportedVault() throws {
    guard #available(macOS 26.0, iOS 26.0, *) else { throw XCTSkip("ASExportedCredentialData needs macOS 26") }
    let (doc, written, expected) = try decode("cxf-kat.json")
    XCTAssertEqual(doc.formatVersion, .v1)
    XCTAssertEqual(doc.exporterRelyingPartyIdentifier, "privacynotes.app")
    XCTAssertEqual(doc.exporterDisplayName, "PrivacyNotes")
    XCTAssertEqual(doc.timestamp, Date(timeIntervalSince1970: 1_767_225_600))
    let account = try XCTUnwrap(doc.accounts.first)
    XCTAssertEqual(doc.accounts.count, 1)
    XCTAssertEqual(account.userName, "")
    XCTAssertEqual(account.email, "")
    XCTAssertEqual(account.items.count, 13)
    XCTAssertEqual(account.collections.map(\.title), ["Work"])
    XCTAssertEqual(account.collections.first?.subcollections.map(\.title), ["Servers"])

    // The login: every credential kind it carries, with the values intact.
    let login = try XCTUnwrap(account.items.first)
    XCTAssertEqual(login.title, "Example")
    XCTAssertTrue(login.favorite)
    XCTAssertEqual(login.tags, ["work", "2fa"])
    XCTAssertEqual(login.created, Date(timeIntervalSince1970: 1_748_772_000))
    XCTAssertEqual(login.scope?.urls.map(\.absoluteString), [
      "https://example.com/login", "https://accounts.example.com", "http://192.168.1.10:8443", "https://example.com/a%20path",
    ])
    XCTAssertEqual(login.scope?.androidApps.map(\.bundleID), ["com.example.app", "com.example.other"])
    XCTAssertEqual(login.scope?.androidApps.first?.certificate?.fingerprint, Data(repeating: 0xab, count: 32))
    var kinds: [String] = []
    for credential in login.credentials {
      switch credential {
      case .basicAuthentication(let basic):
        kinds.append("basic-auth")
        XCTAssertEqual(basic.userName?.value, "ana@example.com")
        XCTAssertEqual(basic.password?.fieldType, .concealedString)
      case .totp(let totp):
        kinds.append("totp")
        // JBSWY3DPEHPK3PXP in Base32.
        XCTAssertEqual(totp.secret, Data([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x21, 0xde, 0xad, 0xbe, 0xef]))
        XCTAssertEqual(totp.period, 60)
        XCTAssertEqual(totp.digits, 8)
        XCTAssertEqual(totp.algorithm, .sha256)
        XCTAssertEqual(totp.issuer, "Example")
      case .passkey(let passkey):
        kinds.append("passkey")
        XCTAssertEqual(passkey.relyingPartyIdentifier, "example.com")
        XCTAssertEqual(passkey.credentialID, Data((0x10...0x1f).map { UInt8($0) }))
        XCTAssertEqual(passkey.key.count, 138)
        if #available(macOS 26.4, iOS 26.4, *) {
          let secret = Data((0xa1...0xc0).map { UInt8($0) })
          XCTAssertEqual(passkey.fido2Extensions?.hmacCredentials?.credentialWithUV, secret)
          XCTAssertEqual(passkey.fido2Extensions?.hmacCredentials?.credentialWithoutUV, secret)
        }
      case .note(let note):
        kinds.append("note")
        XCTAssertEqual(note.content.value, "Line one\nLine two")
      case .customFields(let custom):
        kinds.append("custom-fields")
        XCTAssertEqual(custom.fields.map(\.label), ["Member id", "Recovery code", "Website"])
        XCTAssertEqual(custom.fields.map(\.fieldType), [.string, .concealedString, .string])
      default:
        XCTFail("unexpected credential \(credential)")
      }
    }
    XCTAssertEqual(kinds, ["basic-auth", "totp", "passkey", "note", "custom-fields"])

    // An Ed25519 SSH key travels as its 48-byte PKCS#8.
    let sshKeys = account.items.flatMap(\.credentials).compactMap { credential -> ASImportableCredential.SSHKey? in
      if case .sshKey(let key) = credential { return key }
      return nil
    }
    XCTAssertEqual(sshKeys.map(\.keyType), ["ssh-ed25519", ""])
    XCTAssertEqual(sshKeys.first?.privateKey.count, 48)
    XCTAssertEqual(sshKeys.first?.keyComment, "deploy@example")

    XCTAssertEqual(try sortedJson(written), try sortedJson(expected))
  }

  func testSystemDecoderReadsTheExportedFillCopyLogins() throws {
    guard #available(macOS 26.0, iOS 26.0, *) else { throw XCTSkip("ASExportedCredentialData needs macOS 26") }
    let (doc, written, expected) = try decode("cxf-login-kat.json")
    let account = try XCTUnwrap(doc.accounts.first)
    XCTAssertEqual(account.items.map(\.title), ["Example", "App only", "Passkey only", "Timed key", "Accented site"])
    XCTAssertTrue(account.collections.isEmpty)
    XCTAssertEqual(account.items.map(\.created), Array(repeating: Date(timeIntervalSince1970: 1_767_225_600), count: 5))
    // The punycode host and the percent-encoded path, query and fragment come back as written.
    XCTAssertEqual(try sortedJson(written), try sortedJson(expected))
  }
}
