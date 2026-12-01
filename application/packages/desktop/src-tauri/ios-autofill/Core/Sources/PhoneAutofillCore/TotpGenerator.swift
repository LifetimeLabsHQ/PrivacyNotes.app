import CryptoKit
import Foundation

public enum TotpAlgorithm: String, Equatable, Sendable {
  case sha1 = "SHA1"
  case sha256 = "SHA256"
  case sha512 = "SHA512"
}

public struct TotpParams: Equatable, Sendable {
  public let secret: Data
  public let digits: Int
  public let period: Int
  public let algorithm: TotpAlgorithm

  public init(secret: Data, digits: Int, period: Int, algorithm: TotpAlgorithm) {
    self.secret = secret
    self.digits = digits
    self.period = period
    self.algorithm = algorithm
  }
}

/// RFC 6238 TOTP parser and code generator matching packages/shared/src/totp.ts.
public enum TotpGenerator {
  private static let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".utf8)

  public static func decodeBase32(_ raw: String) -> Data? {
    let cleaned = raw
      .uppercased()
      .filter { $0 != " " && $0 != "\t" && $0 != "\n" && $0 != "\r" && $0 != "-" }
    var trimmed = cleaned
    while trimmed.hasSuffix("=") {
      trimmed.removeLast()
    }
    guard trimmed.count >= 8 else { return nil }

    var bytes: [UInt8] = []
    bytes.reserveCapacity((trimmed.count * 5) / 8)
    var buffer = 0
    var bits = 0

    for byte in trimmed.utf8 {
      guard let idx = alphabet.firstIndex(of: byte) else { return nil }
      buffer = (buffer << 5) | idx
      bits += 5
      if bits >= 8 {
        bits -= 8
        bytes.append(UInt8((buffer >> bits) & 0xFF))
      }
    }
    return Data(bytes)
  }

  public static func parse(_ raw: String) -> TotpParams? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }

    if trimmed.lowercased().hasPrefix("otpauth://") {
      guard let comps = URLComponents(string: trimmed) else { return nil }
      guard comps.scheme?.lowercased() == "otpauth", comps.host?.lowercased() == "totp" else { return nil }
      let query = comps.queryItems ?? []
      func param(_ name: String) -> String? {
        query.first(where: { $0.name.lowercased() == name })?.value
      }
      guard let secretParam = param("secret"), let secret = decodeBase32(secretParam) else {
        return nil
      }
      let digits: Int
      if let dStr = param("digits") {
        guard let d = Int(dStr), d >= 6, d <= 8 else { return nil }
        digits = d
      } else {
        digits = 6
      }
      let period: Int
      if let pStr = param("period") {
        guard let p = Int(pStr), p >= 5, p <= 300 else { return nil }
        period = p
      } else {
        period = 30
      }
      let algorithm: TotpAlgorithm
      if let algStr = param("algorithm") {
        guard let parsed = TotpAlgorithm(rawValue: algStr.uppercased()) else { return nil }
        algorithm = parsed
      } else {
        algorithm = .sha1
      }
      return TotpParams(secret: secret, digits: digits, period: period, algorithm: algorithm)
    }

    if let range = trimmed.range(of: "://"), trimmed[..<range.lowerBound].allSatisfy(\.isLetter) {
      return nil
    }

    guard let secret = decodeBase32(trimmed) else { return nil }
    return TotpParams(secret: secret, digits: 6, period: 30, algorithm: .sha1)
  }

  public static func generateCode(_ params: TotpParams, nowMs: Int64) -> String {
    let secs = Int64(floor(Double(nowMs) / 1000.0))
    let counter = UInt64(max(0, secs / Int64(params.period)))
    var bigEndian = counter.bigEndian
    let msg = withUnsafeBytes(of: &bigEndian) { Data($0) }
    let key = SymmetricKey(data: params.secret)

    let digest: Data
    switch params.algorithm {
    case .sha1:
      digest = Data(HMAC<Insecure.SHA1>.authenticationCode(for: msg, using: key))
    case .sha256:
      digest = Data(HMAC<SHA256>.authenticationCode(for: msg, using: key))
    case .sha512:
      digest = Data(HMAC<SHA512>.authenticationCode(for: msg, using: key))
    }

    let offset = Int(digest[digest.count - 1] & 0x0F)
    let binary =
      (UInt32(digest[offset] & 0x7F) << 24)
      | (UInt32(digest[offset + 1]) << 16)
      | (UInt32(digest[offset + 2]) << 8)
      | UInt32(digest[offset + 3])

    var mod: UInt32 = 1
    for _ in 0..<params.digits { mod *= 10 }
    let code = binary % mod
    return String(format: "%0*u", params.digits, code)
  }

  public static func secondsRemaining(period: Int, nowMs: Int64) -> Int {
    let secs = Int(floor(Double(nowMs) / 1000.0))
    return period - (secs % period)
  }
}
