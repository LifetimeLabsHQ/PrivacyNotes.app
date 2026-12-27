import Foundation

/// Localized string lookup for the iOS AutoFill extension with English defaults
/// generated from packages/web/src/locales/*/autofill.json by sync-version.mjs.
enum AutofillStrings {
  static func text(_ key: String, fallback: String) -> String {
    let val = NSLocalizedString(key, tableName: "Localizable", bundle: .main, value: fallback, comment: "")
    return val.isEmpty ? fallback : val
  }

  static var notSetUpBody: String {
    text("notSetUpBody", fallback: "Open PrivacyNotes > Settings > This device > Phone autofill to turn on Phone autofill.")
  }

  static func remainingTries(isPasscode: Bool, count: Int) -> String {
    let key: String
    let fallback: String
    if isPasscode {
      key = count == 1 ? "wrongPasscodeRemaining_one" : "wrongPasscodeRemaining_other"
      fallback = count == 1 ? "Wrong passcode - \(count) try left" : "Wrong passcode - \(count) tries left"
    } else {
      key = count == 1 ? "wrongPinRemaining_one" : "wrongPinRemaining_other"
      fallback = count == 1 ? "Wrong PIN - \(count) try left" : "Wrong PIN - \(count) tries left"
    }
    return text(key, fallback: fallback).replacingOccurrences(of: "{{count}}", with: String(count))
  }

  static func activeOffline(count: Int) -> String {
    let key = count == 1 ? "active_one" : "active_other"
    let fallback = count == 1 ? "Active - \(count) login ready offline" : "Active - \(count) logins ready offline"
    return text(key, fallback: fallback).replacingOccurrences(of: "{{count}}", with: String(count))
  }
}
