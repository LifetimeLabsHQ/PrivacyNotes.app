import AuthenticationServices
import CxpHook
import Foundation
@preconcurrency import Tauri
import UIKit

/// iOS 26 Credential Exchange: an import another app hands over
/// (`ASCredentialImportManager`) and a transfer of the Vault to another app
/// (`ASCredentialExportManager`). Both carry one FIDO CXF 1.0 document as
/// JSON; the web app reads and writes it with its one codec, so this file only
/// moves the document. Nothing is written to disk.

/// The largest document that crosses IPC either way (8 MiB of UTF-8).
private let cxpMaxJsonBytes = 8 * 1024 * 1024

/// Decoding a large document must not hold up the plugin's IPC queue.
private let cxpQueue = DispatchQueue(label: "app.privacynotes.phoneautofill.cxp")

/// Apple's private domain for a closed export sheet on iOS 26.0 (code 2).
private let cxpPrivateAuthorizationDomain = "com.apple.AuthenticationServicesCore.AuthorizationError"

private struct CxpStatusResult: Encodable {
  let supported: Bool
  let canImport: Bool
  let canExport: Bool
  let supportsPrfExtensions: Bool
}

private struct CxpPendingResult: Encodable {
  let hasPending: Bool
  let token: String?
}

private struct CxpTokenArgs: Decodable {
  let token: String
}

private struct CxpConsumeResult: Encodable {
  let cxfJson: String
}

private struct CxpExportArgs: Decodable {
  let cxfJson: String
}

private struct CxpExportResult: Encodable {
  let cancelled: Bool
}

/// True when this build and OS can transfer: iOS 26 and Phone autofill built in
/// (the AutoFill extension is the provider the system lists).
private func cxpSupported() -> Bool {
  guard #available(iOS 26.0, *) else { return false }
  return Bundle.main.object(forInfoDictionaryKey: "PNKeychainFillGroup") != nil
}

/// A closed sheet: the public cancel code, or Apple's private code 2.
private func cxpIsCancel(_ error: Error) -> Bool {
  if let auth = error as? ASAuthorizationError, auth.code == .canceled { return true }
  let ns = error as NSError
  if ns.domain == ASAuthorizationError.errorDomain && ns.code == ASAuthorizationError.Code.canceled.rawValue { return true }
  return ns.domain == cxpPrivateAuthorizationDomain && ns.code == 2
}

/// Where a document failed to decode, as JSON keys and indexes only: never a value.
private func cxpCodingPath(_ error: Error) -> String {
  let path: [CodingKey]
  switch error as? DecodingError {
  case .typeMismatch(_, let ctx), .valueNotFound(_, let ctx), .keyNotFound(_, let ctx), .dataCorrupted(let ctx):
    path = ctx.codingPath
  default:
    return "-"
  }
  return path.map { key in key.intValue.map { "[\($0)]" } ?? key.stringValue }.joined(separator: ".")
}

/// The window the export sheet hangs from: the calling web view's, else the
/// foreground key window.
@MainActor
private func cxpAnchor(_ invoke: Invoke) -> UIWindow? {
  if let window = invoke.presentingViewController()?.view.window { return window }
  let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
  let active = scenes.filter { $0.activationState == .foregroundActive }
  let windows = (active.isEmpty ? scenes : active).flatMap(\.windows)
  return windows.first(where: \.isKeyWindow) ?? windows.first
}

@available(iOS 26.0, *)
private func cxpEncode(_ data: ASExportedCredentialData) throws -> String {
  let encoder = JSONEncoder()
  encoder.outputFormatting = [.withoutEscapingSlashes]
  // Whole seconds: the default strategy writes seconds since 2001 as a fraction.
  encoder.dateEncodingStrategy = .custom { date, encoder in
    var container = encoder.singleValueContainer()
    try container.encode(Int64(date.timeIntervalSince1970.rounded(.down)))
  }
  return String(decoding: try encoder.encode(data), as: UTF8.self)
}

extension PhoneAutofillPlugin {
  @objc public func cxpStatus(_ invoke: Invoke) {
    let supported = cxpSupported()
    var prf = false
    // A passkey's PRF secret (`fido2Extensions`) travels from iOS 26.4.
    if #available(iOS 26.4, *) { prf = supported }
    invoke.resolve(
      CxpStatusResult(supported: supported, canImport: supported, canExport: supported, supportsPrfExtensions: prf)
    )
  }

  @objc public func cxpPendingImport(_ invoke: Invoke) {
    let token = pn_cxp_peek_token()
    invoke.resolve(CxpPendingResult(hasPending: token != nil, token: token))
  }

  @objc public func cxpConsumeImport(_ invoke: Invoke) {
    let args: CxpTokenArgs
    do {
      args = try invoke.parseArgs(CxpTokenArgs.self)
    } catch {
      return invoke.reject("bad-arg", code: "bad-arg")
    }
    guard #available(iOS 26.0, *), cxpSupported() else {
      return invoke.reject("unsupported", code: "unsupported")
    }
    guard let requested = UUID(uuidString: args.token) else {
      return invoke.reject("bad-arg", code: "bad-arg")
    }
    // One step: a second call for the same token finds it gone.
    guard let taken = pn_cxp_take_token(requested.uuidString), let token = UUID(uuidString: taken) else {
      return invoke.reject("gone", code: "gone")
    }
    Task {
      do {
        let data = try await ASCredentialImportManager().importCredentials(token: token)
        let json = try cxpEncode(data)
        guard json.utf8.count <= cxpMaxJsonBytes else {
          return invoke.reject("too-large", code: "too-large")
        }
        invoke.resolve(CxpConsumeResult(cxfJson: json))
      } catch {
        let code = cxpIsCancel(error) ? "cancelled" : "io"
        invoke.reject(code, code: code)
      }
    }
  }

  /// Not inside `clear` (`fill_clear`): a sign-in clears Phone autofill before
  /// the notes view opens, and must not drop an import waiting for it.
  @objc public func cxpClearPending(_ invoke: Invoke) {
    pn_cxp_clear_token()
    invoke.resolve()
  }

  @objc public func cxpExport(_ invoke: Invoke) {
    let args: CxpExportArgs
    do {
      args = try invoke.parseArgs(CxpExportArgs.self)
    } catch {
      return invoke.reject("bad-arg", code: "bad-arg")
    }
    guard #available(iOS 26.0, *), cxpSupported() else {
      return invoke.reject("unsupported", code: "unsupported")
    }
    cxpQueue.async {
      let bytes = Data(args.cxfJson.utf8)
      guard bytes.count <= cxpMaxJsonBytes else {
        return invoke.reject("too-large", code: "too-large")
      }
      let decoder = JSONDecoder()
      decoder.dateDecodingStrategy = .secondsSince1970
      let document: ASExportedCredentialData
      do {
        document = try decoder.decode(ASExportedCredentialData.self, from: bytes)
      } catch {
        return invoke.reject("bad-format at \(cxpCodingPath(error))", code: "bad-format")
      }
      Task { @MainActor in
        guard let anchor = cxpAnchor(invoke) else {
          return invoke.reject("unavailable", code: "unavailable")
        }
        let manager = ASCredentialExportManager(presentationAnchor: anchor)
        do {
          let options = try await manager.requestExport(for: nil)
          guard options.formatVersion == .v1 else {
            return invoke.reject("unsupported", code: "unsupported")
          }
          try await manager.exportCredentials(document)
          invoke.resolve(CxpExportResult(cancelled: false))
        } catch where cxpIsCancel(error) {
          invoke.resolve(CxpExportResult(cancelled: true))
        } catch {
          invoke.reject("io", code: "io")
        }
      }
    }
  }
}
