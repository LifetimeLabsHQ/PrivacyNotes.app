import AuthenticationServices
import LocalAuthentication

extension CredentialProviderViewController {
  func biometricButtonAppearance() -> (title: String, icon: String) {
    let ctx = LAContext()
    _ = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    if ctx.biometryType == .touchID {
      return (AutofillStrings.text("unlockWithTouchId", fallback: "Unlock with Touch ID"), "touchid")
    }
    return (AutofillStrings.text("unlockWithFaceId", fallback: "Unlock with Face ID"), "faceid")
  }

  func extractAssertionExtensionInput(
    from parameters: ASPasskeyCredentialRequestParameters
  ) -> Any? {
    if #available(iOS 18.0, *) {
      return parameters.extensionInput
    }
    return nil
  }

  func extractAssertionExtensionInput(
    from request: ASPasskeyCredentialRequest
  ) -> Any? {
    if #available(iOS 18.0, *) {
      if case .assertion(let ext) = request.extensionInput {
        return ext
      }
    }
    return nil
  }

  func normalizeSaveTarget(
    from serviceIdentifier: ASCredentialServiceIdentifier,
    rawTitle: String?
  ) -> (displayName: String, normalizedUrl: String, isAppService: Bool, rawService: String) {
    let rawService = serviceIdentifier.identifier
    let isAppService: Bool
    if #available(iOS 26.2, *) {
      isAppService = serviceIdentifier.type == .app
    } else {
      isAppService = false
    }
    let normalizedUrl: String
    if isAppService {
      // Never convert a reverse-DNS native App ID into an https:// web URL.
      normalizedUrl = ""
    } else if rawService.lowercased().hasPrefix("http://") || rawService.lowercased().hasPrefix("https://") {
      normalizedUrl = rawService
    } else if !rawService.isEmpty {
      normalizedUrl = "https://\(rawService)"
    } else {
      normalizedUrl = ""
    }
    let trimmedTitle = rawTitle?.trimmingCharacters(in: .whitespacesAndNewlines)
    let fallbackServiceTitle: String?
    if #available(iOS 26.2, *) {
      let dn = serviceIdentifier.displayName?.trimmingCharacters(in: .whitespacesAndNewlines)
      fallbackServiceTitle = (dn?.isEmpty == false) ? dn : nil
    } else {
      fallbackServiceTitle = nil
    }
    let displayName = (trimmedTitle?.isEmpty == false ? trimmedTitle! : nil)
      ?? (isAppService ? fallbackServiceTitle : SiteMatcher.matchableHost(rawService))
      ?? fallbackServiceTitle
      ?? rawService
    return (displayName, normalizedUrl, isAppService, rawService)
  }

  func validatedWebUrl(_ rawUrl: String) -> String {
    let trimmedUrl = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
    let candidateUrl: String
    if trimmedUrl.isEmpty {
      candidateUrl = ""
    } else if trimmedUrl.lowercased().hasPrefix("http://") || trimmedUrl.lowercased().hasPrefix("https://") {
      candidateUrl = trimmedUrl
    } else {
      candidateUrl = "https://\(trimmedUrl)"
    }
    if let comps = URLComponents(string: candidateUrl),
       let scheme = comps.scheme?.lowercased(),
       (scheme == "http" || scheme == "https"),
       let host = comps.host, !host.isEmpty,
       candidateUrl.utf16.count <= 4096 {
      return candidateUrl
    }
    return ""
  }

  /// The website a list request is for. Only a domain or URL identifier names
  /// one: an app's bundle ID (iOS 26.2+ `.app`) is not a host, so a request
  /// carrying only that matches nothing and the list shows search alone.
  func firstHost(from identifiers: [ASCredentialServiceIdentifier]) -> String? {
    for id in identifiers where id.type == .domain || id.type == .URL {
      if let host = SiteMatcher.matchableHost(id.identifier) {
        return host
      }
    }
    return nil
  }
}
