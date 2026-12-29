import Foundation

/// Host and registrable-domain matching aligned with packages/extension/src/match.ts.
public enum SiteMatcher {
  private static let suffixes: Set<String> = {
    #if SWIFT_PACKAGE
    let bundle = Bundle.module
    #else
    let bundle = Bundle.main
    #endif
    guard let url = bundle.url(forResource: "phone-suffixes", withExtension: "txt"),
          let text = try? String(contentsOf: url, encoding: .utf8) else { return [] }
    return Set(text.split(separator: "\n").filter { !$0.hasPrefix("//") }
      .flatMap { $0.split(separator: " ").map(String.init) })
  }()

  /// True for a login only an Android app vouches for: a cert-bound app URI and
  /// no web address. Its passkeys came from that app, whose RP ID claim nothing
  /// checked, so iOS never offers them. Mirrors `isAppBoundLogin` in
  /// packages/shared/src/extension.ts.
  public static func isAppBoundLogin(urls: [String]) -> Bool {
    var app = false
    for raw in urls {
      let url = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      if url.isEmpty { continue }
      if isAndroidAppUrl(url) {
        app = true
      } else if url.range(of: "^android(app)?:", options: [.regularExpression, .caseInsensitive]) == nil {
        return false
      }
    }
    return app
  }

  private static func isAndroidAppUrl(_ url: String) -> Bool {
    guard url.count <= 4096 else { return false }
    return url.range(of: "^androidapp://[A-Za-z0-9_]+(\\.[A-Za-z0-9_]+)+#sha256:[0-9a-f]{64}$", options: .regularExpression) != nil
      || url.range(of: "^android:apk-key-hash:[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil
  }

  public static func matchableHost(_ raw: String) -> String? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }

    if let range = trimmed.range(of: "://") {
      let scheme = trimmed[..<range.lowerBound].lowercased()
      guard scheme == "http" || scheme == "https" else { return nil }
      return extractHost(from: trimmed)
    }

    // Reject other schemes like mailto:name or android:apk-key-hash:...,
    // while allowing host:port (digits after the colon).
    if let colon = trimmed.firstIndex(of: ":") {
      let prefix = trimmed[..<colon]
      let after = trimmed[trimmed.index(after: colon)...]
      let prefixLooksLikeScheme = prefix.first?.isLetter == true && prefix.allSatisfy {
        $0.isLetter || $0.isNumber || $0 == "+" || $0 == "." || $0 == "-"
      }
      let portDigits = after.prefix(while: { $0.isNumber })
      let nextChar = after.dropFirst(portDigits.count).first
      let isPort = !portDigits.isEmpty && portDigits.count <= 5 && (nextChar == nil || nextChar == "/" || nextChar == "?" || nextChar == "#")
      if prefixLooksLikeScheme && !isPort {
        return nil
      }
    }

    return extractHost(from: "https://\(trimmed)")
  }

  private static func extractHost(from urlString: String) -> String? {
    guard let components = URLComponents(string: urlString), let rawHost = components.host, !rawHost.isEmpty else {
      return nil
    }
    var host = rawHost.lowercased()
    while host.hasSuffix(".") {
      host.removeLast()
    }
    return host.isEmpty ? nil : host
  }

  private static let suffixDepth = suffixes.map { $0.split(separator: ".").count }.max() ?? 0

  public static func registrableDomain(_ hostOrUrl: String) -> String? {
    guard let host = matchableHost(hostOrUrl) else { return nil }
    if host == "localhost" || isIPAddress(host) {
      return host
    }
    let labels = host.split(separator: ".").map(String.init)
    guard labels.count >= 2, suffixDepth > 0 else { return nil }

    for depth in stride(from: min(labels.count, suffixDepth), through: 2, by: -1) {
      let suffix = labels.suffix(depth).joined(separator: ".")
      if suffixes.contains("!" + suffix) { return suffix }
      if suffixes.contains(suffix) || suffixes.contains("*." + labels.suffix(depth - 1).joined(separator: ".")) {
        return labels.count > depth ? labels.suffix(depth + 1).joined(separator: ".") : nil
      }
    }
    return labels.suffix(2).joined(separator: ".")
  }

  private static func isIPAddress(_ host: String) -> Bool {
    if host.contains(":") { return true }
    let parts = host.split(separator: ".")
    guard parts.count == 4 else { return false }
    return parts.allSatisfy { part in
      guard let n = Int(part), n >= 0, n <= 255 else { return false }
      return String(n) == String(part)
    }
  }

  /// Exact host match first; if none, registrable domain match (private suffixes on).
  public static func matchLogins(_ items: [FillLoginEntry], for targetUrl: String) -> [FillLoginEntry] {
    guard let targetHost = matchableHost(targetUrl) else { return [] }
    let exact = items.filter { entry in
      entry.urls.compactMap(matchableHost).contains(targetHost)
    }
    if !exact.isEmpty {
      return exact
    }
    guard let targetDomain = registrableDomain(targetHost) else { return [] }
    return items.filter { entry in
      entry.urls.compactMap(matchableHost).contains { host in
        registrableDomain(host) == targetDomain
      }
    }
  }

  public static func pickerPartition(
    _ entries: [FillLoginEntry], matching host: String?, spaceId: String? = nil,
    eligible: (FillLoginEntry) -> Bool = { _ in true }
  ) -> (matches: [FillLoginEntry], other: [FillLoginEntry]) {
    let candidates = entries.filter { (spaceId == nil || $0.effectiveSpaceId == spaceId) && eligible($0) }
    let matches = host.map { matchLogins(candidates, for: $0) } ?? []
    let matchedIDs = Set(matches.map(\.item))
    return (matches, candidates.filter { !matchedIDs.contains($0.item) })
  }

  /// Saved web host to surface on a login row whenever the entry does not match
  /// `targetHostOrUrl` by exact host (such as a sibling subdomain under "For this
  /// site" or a search result), or `nil` on an exact host match.
  public static func nonExactSavedHost(for entry: FillLoginEntry, target targetHostOrUrl: String?) -> String? {
    guard let rawTarget = targetHostOrUrl, let targetHost = matchableHost(rawTarget) else {
      return nil
    }
    let savedHosts = entry.urls.compactMap(matchableHost)
    guard !savedHosts.isEmpty, !savedHosts.contains(targetHost) else {
      return nil
    }
    if let targetDomain = registrableDomain(targetHost),
       let sameSiteHost = savedHosts.first(where: { registrableDomain($0) == targetDomain }) {
      return sameSiteHost
    }
    return savedHosts.first
  }

  /// Matches cert-bound `androidapp://<pkg>#sha256:<64-hex>` URLs (for cross-platform KAT parity).
  public static func matchAndroidApp(
    _ items: [FillLoginEntry],
    packageName: String,
    certSha256: String
  ) -> [FillLoginEntry] {
    let expected = "androidapp://\(packageName.lowercased())#sha256:\(certSha256.lowercased())"
    return items.filter { entry in
      entry.urls.contains { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == expected }
    }
  }

  /// Searches name, username, and URLs (never passwords or TOTP secrets).
  public static func searchLogins(_ items: [FillLoginEntry], query: String, limit: Int = 100) -> [FillLoginEntry] {
    let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if q.isEmpty { return Array(items.prefix(limit)) }
    return Array(
      items.filter { entry in
        if entry.name.lowercased().contains(q) { return true }
        if entry.username.lowercased().contains(q) { return true }
        return entry.urls.contains { $0.lowercased().contains(q) }
      }.prefix(limit)
    )
  }

  public static func sortedForDisplay(_ items: [FillLoginEntry]) -> [FillLoginEntry] {
    items.sorted { a, b in
      if a.pinned != b.pinned { return a.pinned && !b.pinned }
      return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
    }
  }
}
