import Foundation

enum FillStrength: Int, CaseIterable {
  case weak = 1, fair, strong, veryStrong

  init(bits: Double) {
    if bits < Double(VaultGeneratorContract.strengthWeakMax) { self = .weak }
    else if bits < Double(VaultGeneratorContract.strengthFairMax) { self = .fair }
    else if bits < Double(VaultGeneratorContract.strengthStrongMax) { self = .strong }
    else { self = .veryStrong }
  }
}

struct FillPhraseOptions: Equatable {
  enum Capitalization: CaseIterable { case none, one, all, upper, random }
  var words = VaultGeneratorContract.defaultPassphraseWords
  var separator = VaultGeneratorContract.defaultPassphraseSeparator
  var capitalize: Capitalization = .one
  var digits = 1
  var symbols = 0
}

struct FillUsernameOptions: Equatable {
  var words = 2
  var separator = ""
  var capitalize = true
  var number = true
  var symbol = false
}

enum FillVaultGenerator {
  private typealias Contract = VaultGeneratorContract

  static let wordList: [String] = {
    #if SWIFT_PACKAGE
    let bundle = Bundle.module
    #else
    let bundle = Bundle.main
    #endif
    guard let url = bundle.url(forResource: "bip39-en", withExtension: "txt"),
          let text = try? String(contentsOf: url, encoding: .utf8) else { return [] }
    let words = text.split(whereSeparator: \.isWhitespace).map(String.init)
    guard words.count == 2048, Set(words).count == words.count else { return [] }
    return words
  }()

  private static func index(_ count: Int) -> Int {
    FillPasswordGenerator.randomIndex(upperBound: count)
  }

  private static func draw(_ chars: String, count: Int) -> String {
    let pool = Array(chars)
    return String((0..<count).map { _ in pool[index(pool.count)] })
  }

  private static func groups(_ options: FillPasswordOptions) -> [String] {
    let avoid = options.avoidAmbiguous
    let lower = avoid ? Contract.lowercase : Contract.fullLowercase
    var pools: [String] = []
    if options.includeUppercase { pools.append(avoid ? Contract.uppercase : Contract.fullUppercase) }
    if options.includeLowercase { pools.append(lower) }
    if options.includeDigits {
      let pin = pools.isEmpty && !options.includeSymbols
      pools.append(avoid && !pin ? Contract.digits : Contract.fullDigits)
    }
    if options.includeSymbols { pools.append(Contract.symbols) }
    return pools.isEmpty ? [lower] : pools
  }

  static func generatePassword(_ options: FillPasswordOptions, rules: [String?] = []) -> String {
    if FillPasswordGenerator.mergePasswordRules(rules) != nil {
      return FillPasswordGenerator.generate(options: options, rules: rules)
    }
    let pools = groups(options)
    let length = min(Contract.passwordLengthMax, max(Contract.passwordLengthMin, options.length))
    if pools.count == 1 && options.includeDigits {
      var pin = options
      pin.length = length
      return FillPasswordGenerator.generate(options: pin)
    }
    let pool = pools.joined()
    // Conditioning a uniform draw on coverage keeps every valid password equally likely.
    while true {
      let password = draw(pool, count: length)
      if pools.allSatisfy({ group in password.contains(where: group.contains) }) { return password }
    }
  }

  static func passwordBits(_ options: FillPasswordOptions) -> Double {
    let sizes = groups(options).map(\.count)
    let length = min(Contract.passwordLengthMax, max(Contract.passwordLengthMin, options.length))
    let total = Double(sizes.reduce(0, +))
    var ratio = 1.0
    for mask in 1..<(1 << sizes.count) {
      var omitted = 0
      for i in sizes.indices where mask & (1 << i) != 0 { omitted += sizes[i] }
      let term = pow(1 - Double(omitted) / total, Double(length))
      ratio += mask.nonzeroBitCount.isMultiple(of: 2) ? term : -term
    }
    return Double(length) * log2(total) + log2(ratio)
  }

  // A saved password has no generator settings. Estimate from its observed alphabet.
  static func estimatedBits(_ value: String) -> Double {
    guard !value.isEmpty else { return 0 }
    let unique = Set(value)
    var size = 0
    if unique.contains(where: \.isLowercase) { size += Contract.fullLowercase.count }
    if unique.contains(where: \.isUppercase) { size += Contract.fullUppercase.count }
    if unique.contains(where: \.isNumber) { size += Contract.fullDigits.count }
    if unique.contains(where: { !$0.isLetter && !$0.isNumber }) { size += Contract.symbols.count }
    return Double(min(value.count, unique.count * 2)) * log2(Double(max(size, unique.count)))
  }

  static func satisfies(_ value: String, rules: [String?]) -> Bool {
    guard let spec = FillPasswordGenerator.mergePasswordRules(rules) else { return true }
    guard value.count >= (spec.minLength ?? 0), value.count <= (spec.maxLength ?? Int.max),
          spec.requiredGroups.allSatisfy({ group in value.contains(where: group.contains) }) else { return false }
    let allowed = Set((spec.allowedCharacters ?? []) + spec.requiredGroups.flatMap { $0 })
    if !allowed.isEmpty && !value.allSatisfy(allowed.contains) { return false }
    if let limit = spec.maxConsecutive {
      var previous: Character?
      var run = 0
      for char in value {
        run = previous == char ? run + 1 : 1
        if run > limit { return false }
        previous = char
      }
    }
    return true
  }

  private static func phraseCounts(_ options: FillPhraseOptions) -> (Int, [(Int, String)]) {
    let count = min(Contract.passphraseWordsMax, max(Contract.passphraseWordsMin, options.words))
    return (count, [
      (min(Contract.exactCountMax, max(0, options.digits)), Contract.digits),
      (min(Contract.exactCountMax, max(0, options.symbols)), Contract.symbols),
    ])
  }

  static func generatePassphrase(_ options: FillPhraseOptions) -> String {
    guard !wordList.isEmpty else { return "" }
    let (count, suffixes) = phraseCounts(options)
    let chosen = options.capitalize == .one ? index(count) : -1
    var words = (0..<count).map { i in
      let word = wordList[index(wordList.count)]
      switch options.capitalize {
      case .upper: return word.uppercased()
      case .all: return word.capitalized
      case .random: return [word, word.capitalized, word.uppercased()][index(3)]
      default: return i == chosen ? word.capitalized : word
      }
    }
    for (amount, pool) in suffixes where amount > 0 {
      // Sampling divider positions uniformly gives each stars-and-bars allocation one outcome.
      let slots = amount + count - 1
      var positions = Array(0..<slots)
      for i in 0..<(count - 1) { positions.swapAt(i, i + index(slots - i)) }
      let dividers = positions.prefix(count - 1).sorted() + [slots]
      var start = 0
      for i in words.indices {
        words[i] += draw(pool, count: dividers[i] - start)
        start = dividers[i] + 1
      }
    }
    let separator = Contract.passphraseSeparators.contains(options.separator)
      ? options.separator : Contract.defaultPassphraseSeparator
    return words.joined(separator: separator)
  }

  static func passphraseBits(_ options: FillPhraseOptions) -> Double {
    guard !wordList.isEmpty else { return 0 }
    let (count, suffixes) = phraseCounts(options)
    var bits = Double(count) * log2(Double(wordList.count))
    if options.capitalize == .one { bits += log2(Double(count)) }
    if options.capitalize == .random { bits += Double(count) * log2(3.0) }
    for (amount, pool) in suffixes {
      for i in 0..<amount {
        bits += log2(Double(count + i) / Double(i + 1)) + log2(Double(pool.count))
      }
    }
    return bits
  }

  static func generateUsername(_ options: FillUsernameOptions) -> String {
    guard !wordList.isEmpty else { return "" }
    let count = min(Contract.usernameWordsMax, max(Contract.usernameWordsMin, options.words))
    let words = (0..<count).map { _ in
      let word = wordList[index(wordList.count)]
      return options.capitalize ? word.capitalized : word
    }
    var result = words.joined(separator: Contract.usernameSeparators.contains(options.separator) ? options.separator : "")
    if options.number { result += String(100 + index(900)) }
    if options.symbol { result += draw(Contract.symbols, count: 1) }
    return result
  }

  static func extractSiteTag(_ hint: String) -> String {
    let raw = hint.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let url = raw.contains("://") ? raw : "https://" + raw
    let host = URL(string: url)?.host?.lowercased() ?? raw
    guard !host.isEmpty, host != "localhost", !host.contains(":"),
          host.range(of: #"^\d+(?:\.\d+)+$"#, options: .regularExpression) == nil else { return "" }
    var parts = host.split(separator: ".")
    if parts.first == "www" { parts.removeFirst() }
    guard !parts.isEmpty else { return "" }
    let suffixes = ["co", "com", "org", "net", "gov", "edu", "ac", "ne", "or"]
    let multipart = parts.count >= 3 && parts.last?.count == 2 && suffixes.contains(String(parts[parts.count - 2]))
    let label = parts[max(0, parts.count - (multipart ? 3 : 2))]
    return String(label.filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.prefix(20))
  }

  private static func mailDomain(_ domain: String) -> Bool {
    let labels = domain.split(separator: ".", omittingEmptySubsequences: false)
    return labels.count > 1 && labels.allSatisfy { label in
      !label.isEmpty && label.first != "-" && label.last != "-" &&
        label.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" }
    }
  }

  static func parseAliasEmail(_ raw: String) -> (local: String, domain: String)? {
    let email = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    let parts = email.split(separator: "@", omittingEmptySubsequences: false)
    guard email.utf16.count <= Contract.usernameAliasMax, !email.contains(where: \.isWhitespace),
          parts.count == 2 else { return nil }
    let local = String(parts[0].prefix { $0 != "+" })
    let domain = parts[1].lowercased()
    guard !local.isEmpty, mailDomain(domain) else { return nil }
    return (local, domain)
  }

  static func parseAliasDomain(_ raw: String) -> String? {
    var domain = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().drop(while: { $0 == "@" })
    if domain.hasPrefix("https://") { domain = domain.dropFirst(8) }
    else if domain.hasPrefix("http://") { domain = domain.dropFirst(7) }
    let host = String(domain.prefix { $0 != "/" })
    return host.utf16.count <= Contract.usernameAliasMax && mailDomain(host) ? host : nil
  }

  static func generateAlias(_ config: FillAliasConfig, siteHint: String) -> String {
    let site = config.useSite ? extractSiteTag(siteHint) : ""
    guard !site.isEmpty || !wordList.isEmpty else { return "" }
    var tag = site.isEmpty ? wordList[index(wordList.count)] : site
    if config.random { tag += "." + draw(Contract.aliasTagChars, count: 4) }
    if config.style == "plus", let mail = parseAliasEmail(config.email) {
      return mail.local + "+" + tag + "@" + mail.domain
    }
    if config.style == "catchall", let domain = parseAliasDomain(config.domain) { return tag + "@" + domain }
    return ""
  }
}
