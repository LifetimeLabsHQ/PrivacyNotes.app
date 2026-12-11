import Foundation

public enum FillCrypto {
  public static let magic = Data([0x50, 0x4E, 0x46, 0x43])  // "PNFC"
  public static let version: UInt8 = 0x01
  public static let padBlock = 4096
  public static let maxPlaintextBytes = 8 * 1024 * 1024
  public static let maxItems = 5000
  public static let maxLockoutFails = 10
  public static let pbkdf2Iterations = 600_000
  public static let deviceAppContext = Data("privacynotes-phone-fill-device-app-v1".utf8)
  public static let deviceSecretContext = Data("privacynotes-phone-fill-device-secret-v1".utf8)

  public static func isValidAccount(_ account: String) -> Bool {
    guard account.count == 64 else { return false }
    return account.utf8.allSatisfy { ($0 >= 0x30 && $0 <= 0x39) || ($0 >= 0x61 && $0 <= 0x66) }
  }

  public static func zeroize(_ data: inout Data) {
    let count = data.count
    guard count > 0 else { return }
    data.withUnsafeMutableBytes { raw in
      if let base = raw.baseAddress {
        _ = memset_s(base, count, 0, count)
      }
    }
  }

  public static func randomBytes(_ count: Int) throws -> Data {
    var out = Data(count: count)
    let status = out.withUnsafeMutableBytes { buf -> Int32 in
      guard let base = buf.baseAddress else { return errSecParam }
      return SecRandomCopyBytes(kSecRandomDefault, count, base)
    }
    guard status == errSecSuccess else { throw FillCryptoError.invalidEnvelope }
    return out
  }
}
