import Foundation

/// Host and registrable-domain matching aligned with packages/extension/src/match.ts.
public enum SiteMatcher {
  private static let multiLabelSuffixes: Set<String> = [
    // Common public multi-label ccTLDs
    "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "net.uk",
    "com.au", "net.au", "org.au", "edu.au", "gov.au",
    "co.jp", "ne.jp", "or.jp", "go.jp", "ac.jp",
    "co.nz", "net.nz", "org.nz", "govt.nz", "ac.nz",
    "com.br", "net.br", "org.br", "gov.br", "edu.br",
    "com.cn", "net.cn", "org.cn", "gov.cn", "edu.cn",
    "co.in", "net.in", "org.in", "gov.in", "ac.in", "edu.in",
    "co.za", "org.za", "gov.za", "ac.za",
    "co.kr", "or.kr", "go.kr", "ac.kr", "ne.kr", "re.kr", "pe.kr",
    "com.mx", "org.mx", "gob.mx", "edu.mx",
    "com.sg", "org.sg", "gov.sg", "edu.sg",
    "com.hk", "org.hk", "gov.hk", "edu.hk",
    "com.tw", "org.tw", "gov.tw", "edu.tw",
    "com.tr", "org.tr", "gov.tr", "edu.tr",
    "com.ar", "org.ar", "gov.ar", "edu.ar",
    "com.co", "org.co", "gov.co", "edu.co",
    "com.pe", "org.pe", "gob.pe", "edu.pe",
    "com.vn", "net.vn", "org.vn", "gov.vn", "edu.vn",
    "com.my", "org.my", "gov.my", "edu.my",
    "com.ph", "org.ph", "gov.ph", "edu.ph",
    "co.id", "or.id", "go.id", "ac.id",
    "co.il", "org.il", "gov.il", "ac.il",
    "co.th", "or.th", "go.th", "ac.th",
    "com.ua", "org.ua", "gov.ua", "net.ua",
    "com.pl", "net.pl", "org.pl", "gov.pl", "edu.pl",
    "com.es", "org.es", "gob.es",
    "com.pk", "org.pk", "gov.pk", "com.eg", "com.ng", "com.bd",
    "com.ve", "co.ve", "com.ec", "com.uy", "com.py", "com.bo",
    "com.do", "com.gt", "com.sv", "com.hn", "com.ni", "com.cr", "co.cr",
    "com.pa", "com.pr", "com.sa", "com.ae", "com.qa", "com.kw",
    "com.bh", "com.om", "co.ke", "co.tz", "co.ug", "co.zw",
    "co.bw", "co.ma", "co.ao", "co.mz", "com.gr", "com.pt",
    "com.ro", "com.hr", "com.cy", "com.mt", "co.ck", "co.je",
    "co.gg", "co.im", "co.vi",
    // Private hosting & multi-tenant suffixes (allowPrivateDomains: true)
    // so distinct tenant subdomains never share credentials.
    "github.io", "gitlab.io", "bitbucket.io", "codeberg.page",
    "pages.dev", "workers.dev", "r2.dev", "trycloudflare.com",
    "vercel.app", "now.sh", "netlify.app", "netlify.com",
    "herokuapp.com", "herokudns.com", "appspot.com",
    "firebaseapp.com", "web.app", "cloudfunctions.net",
    "a.run.app", "run.app", "fly.dev", "onrender.com",
    "railway.app", "up.railway.app", "koyeb.app", "deno.dev",
    "val.run", "surge.sh", "glitch.me", "repl.co", "replit.dev",
    "replit.app", "adaptable.app", "cyclic.app", "deta.app", "deta.dev",
    "ngrok-free.app", "ngrok.io", "ngrok.app", "serveo.net",
    "loca.lt", "localtunnel.me", "tailscale.net", "ts.net",
    "cloudfront.net", "azurewebsites.net", "azurestaticapps.net",
    "blob.core.windows.net", "s3.amazonaws.com",
    "elasticbeanstalk.com", "amplifyapp.com", "b-cdn.net", "fastly.net",
    "pantheonsite.io", "wpengine.com", "wpenginepowered.com", "kinsta.cloud",
    "blogspot.com", "wordpress.com", "tumblr.com", "medium.com",
    "substack.com", "ghost.io", "notion.site", "myshopify.com",
    "squarespace.com", "wixsite.com", "webflow.io", "framer.website",
    "framer.app", "carrd.co", "bubbleapps.io", "pythonanywhere.com",
    "000webhostapp.com", "duckdns.org", "ddns.net", "no-ip.org",
    "no-ip.biz", "hopto.org", "zapto.org", "eu.org", "us.org",
    "uk.com", "us.com", "eu.com", "de.com", "cn.com", "jpn.com",
    "br.com", "za.com", "ru.com", "sa.com", "se.com", "gb.com",
    "gb.net", "uk.net", "se.net", "co.com", "com.de",
  ]

  /// True for a login only an Android app vouches for: a cert-bound app URI and
  /// no web address. Its passkeys came from that app, whose RP ID claim nothing
  /// checked, so iOS never offers them. Mirrors `isAppBoundLogin` in
  /// packages/shared/src/extension.ts.
  /// Spec: docs/internal/plans/mobile-password-manager.md (decision D10)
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

  public static func registrableDomain(_ hostOrUrl: String) -> String? {
    guard let host = matchableHost(hostOrUrl) else { return nil }
    if host == "localhost" || isIPAddress(host) {
      return host
    }
    let labels = host.split(separator: ".").map(String.init)
    guard labels.count >= 2 else { return nil }

    if labels.count >= 3 {
      let lastThree = labels.suffix(3).joined(separator: ".")
      if multiLabelSuffixes.contains(lastThree) {
        return labels.count >= 4 ? labels.suffix(4).joined(separator: ".") : nil
      }
    }
    let lastTwo = labels.suffix(2).joined(separator: ".")
    if multiLabelSuffixes.contains(lastTwo) {
      return labels.count >= 3 ? labels.suffix(3).joined(separator: ".") : nil
    }
    return lastTwo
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
