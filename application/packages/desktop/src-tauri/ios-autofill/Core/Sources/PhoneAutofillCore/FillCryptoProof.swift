import CryptoKit
import Foundation

extension FillCrypto {
  private static let phoneProofInfo = Data("privacynotes-phone-loginedit-proof-v1".utf8)

  // MARK: - Canonical JSON & phoneProof

  public static func canonicalJson(_ value: Any) throws -> String {
    if value is NSNull {
      return "null"
    }
    if let num = value as? NSNumber {
      // Check CFBoolean before Bool bridging: NSNumber(1) bridges to Bool(true).
      if CFGetTypeID(num) == CFBooleanGetTypeID() {
        return num.boolValue ? "true" : "false"
      }
      if floor(num.doubleValue) == num.doubleValue, abs(num.doubleValue) < 9_007_199_254_740_992 {
        return String(num.int64Value)
      }
      return num.stringValue
    }
    if let b = value as? Bool {
      return b ? "true" : "false"
    }
    if let s = value as? String {
      return jsonEscape(s)
    }
    if let arr = value as? [Any] {
      let parts = try arr.map { try canonicalJson($0) }
      return "[\(parts.joined(separator: ","))]"
    }
    if let dict = value as? [String: Any] {
      let keys = dict.keys.sorted { $0.utf16.lexicographicallyPrecedes($1.utf16) }
      var parts: [String] = []
      parts.reserveCapacity(keys.count)
      for key in keys {
        guard let v = dict[key] else { continue }
        parts.append("\(jsonEscape(key)):\(try canonicalJson(v))")
      }
      return "{\(parts.joined(separator: ","))}"
    }
    throw FillCryptoError.invalidEncoding
  }

  private static func jsonEscape(_ s: String) -> String {
    var out = "\""
    out.reserveCapacity(s.count + 2)
    for scalar in s.unicodeScalars {
      switch scalar.value {
      case 0x22: out += "\\\""
      case 0x5C: out += "\\\\"
      case 0x08: out += "\\b"
      case 0x0C: out += "\\f"
      case 0x0A: out += "\\n"
      case 0x0D: out += "\\r"
      case 0x09: out += "\\t"
      case 0x00..<0x20:
        out += String(format: "\\u%04x", scalar.value)
      default:
        out.unicodeScalars.append(scalar)
      }
    }
    out += "\""
    return out
  }

  public static func base64UrlEncode(_ data: Data) -> String {
    data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  public static func base64UrlDecode(_ string: String) -> Data? {
    var s = string
      .replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    let rem = s.count % 4
    if rem == 2 { s += "==" }
    else if rem == 3 { s += "=" }
    else if rem == 1 { return nil }
    return Data(base64Encoded: s)
  }

  static func routeNewLogin(_ payload: inout [String: Any], to destination: FillSpace?,
                            fillKey: Data?, account: String, rowId: String) throws {
    guard let destination else { return }
    guard destination.valid else { throw FillCryptoError.invalidEnvelope }
    payload["spaceId"] = destination.id
    if destination.shared {
      guard let fillKey else { throw FillCryptoError.invalidKeyLength }
      payload["phoneProof"] = try phoneLoginEditProof(
        fillKey: fillKey, account: account, rowId: rowId, itemId: rowId, editObject: payload
      )
    }
  }

  public static func phoneLoginEditProof(
    fillKey: Data,
    account: String,
    rowId: String,
    itemId: String,
    editObject: [String: Any]
  ) throws -> String {
    guard fillKey.count == 32 else { throw FillCryptoError.invalidKeyLength }
    guard isValidAccount(account) else { throw FillCryptoError.invalidAccount }

    var stripped = editObject
    stripped.removeValue(forKey: "phoneProof")
    let canonical = try canonicalJson(stripped)
    let payloadHash = Data(SHA256.hash(data: Data(canonical.utf8)))

    let proofKey = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: SymmetricKey(data: fillKey),
      salt: Data(),
      info: phoneProofInfo,
      outputByteCount: 32
    )
    var msg = Data("\(account)|\(rowId)|\(itemId)|".utf8)
    msg.append(payloadHash)
    let mac = HMAC<SHA256>.authenticationCode(for: msg, using: proofKey)
    return base64UrlEncode(Data(mac))
  }
}
