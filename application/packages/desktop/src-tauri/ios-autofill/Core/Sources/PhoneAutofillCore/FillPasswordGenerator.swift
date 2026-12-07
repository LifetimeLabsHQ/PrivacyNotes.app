import Foundation
import Security

/// Options controlling local CSPRNG password generation.
public struct FillPasswordOptions: Equatable, Sendable {
  public var length: Int
  public var includeUppercase: Bool
  public var includeLowercase: Bool
  public var includeDigits: Bool
  public var includeSymbols: Bool
  public var avoidAmbiguous: Bool

  public init(
    length: Int = 20,
    includeUppercase: Bool = true,
    includeLowercase: Bool = true,
    includeDigits: Bool = true,
    includeSymbols: Bool = true,
    avoidAmbiguous: Bool = true
  ) {
    self.length = min(max(length, 1), 256)
    self.includeUppercase = includeUppercase
    self.includeLowercase = includeLowercase
    self.includeDigits = includeDigits
    self.includeSymbols = includeSymbols
    self.avoidAmbiguous = avoidAmbiguous
  }
}

/// Parsed and merged representation of Apple's `password-rules` syntax.
public struct PasswordRulesSpec: Equatable, Sendable {
  public var minLength: Int?
  public var maxLength: Int?
  public var maxConsecutive: Int?
  public var requiredGroups: [[Character]]
  public var allowedCharacters: [Character]?

  public init(
    minLength: Int? = nil,
    maxLength: Int? = nil,
    maxConsecutive: Int? = nil,
    requiredGroups: [[Character]] = [],
    allowedCharacters: [Character]? = nil
  ) {
    self.minLength = minLength
    self.maxLength = maxLength
    self.maxConsecutive = maxConsecutive
    self.requiredGroups = requiredGroups
    self.allowedCharacters = allowedCharacters
  }
}

/// Unbiased CSPRNG password generator supporting Apple's `password-rules`
/// syntax (`minlength`, `maxlength`, `max-consecutive`, `required`, `allowed`)
/// up to 256 characters. Zero network calls.
/// Spec: docs/internal/specs/save-login-parity.md (section 2)
public enum FillPasswordGenerator {
  private static let upperAll = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
  private static let lowerAll = Array("abcdefghijklmnopqrstuvwxyz")
  private static let digitsAll = Array("0123456789")
  private static let symbolsSafe = Array("!@#$%^&*-_=+")
  private static let asciiPrintable = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~")
  private static let ambiguous: Set<Character> = Set("0OoLl1I")

  private static let maxSupportedLength = 256
  private static let minSupportedLength = 4

  /// Unbiased uniform integer in `0 ..< upperBound` via SecRandomCopyBytes rejection sampling.
  public static func randomIndex(upperBound: Int) -> Int {
    precondition(upperBound > 0)
    if upperBound == 1 { return 0 }
    let bound = UInt32(upperBound)
    let limit = UInt32.max - (UInt32.max % bound)
    var val: UInt32 = 0
    while true {
      let status = withUnsafeMutableBytes(of: &val) { ptr in
        SecRandomCopyBytes(kSecRandomDefault, MemoryLayout<UInt32>.size, ptr.baseAddress!)
      }
      if status != errSecSuccess {
        // Fallback only if CSPRNG fails transiently, though SecRandomCopyBytes never fails on Darwin.
        return Int(arc4random_uniform(bound))
      }
      if val < limit {
        return Int(val % bound)
      }
    }
  }

  private static func filterPool(_ chars: [Character], avoidAmbiguous: Bool) -> [Character] {
    if !avoidAmbiguous { return chars }
    let filtered = chars.filter { !ambiguous.contains($0) }
    return filtered.isEmpty ? chars : filtered
  }

  /// Splits `password-rules` directives on `;` while ignoring `;` inside `[...]`.
  private static func splitDirectives(_ raw: String) -> [String] {
    var out: [String] = []
    var current = ""
    var inBracket = false
    var escaped = false
    for ch in raw {
      if escaped {
        current.append(ch)
        escaped = false
        continue
      }
      if ch == "\\" {
        current.append(ch)
        escaped = true
        continue
      }
      if ch == "[" {
        inBracket = true
      } else if ch == "]" {
        inBracket = false
      }
      if ch == ";" && !inBracket {
        let trimmed = current.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { out.append(trimmed) }
        current = ""
      } else {
        current.append(ch)
      }
    }
    let trimmed = current.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmed.isEmpty { out.append(trimmed) }
    return out
  }

  /// Splits comma-separated tokens inside `allowed:` / `required:`, ignoring commas inside `[...]`.
  private static func splitClassList(_ raw: String) -> [String] {
    var out: [String] = []
    var current = ""
    var inBracket = false
    var escaped = false
    for ch in raw {
      if escaped {
        current.append(ch)
        escaped = false
        continue
      }
      if ch == "\\" {
        current.append(ch)
        escaped = true
        continue
      }
      if ch == "[" {
        inBracket = true
      } else if ch == "]" {
        inBracket = false
      }
      if ch == "," && !inBracket {
        let trimmed = current.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { out.append(trimmed) }
        current = ""
      } else {
        current.append(ch)
      }
    }
    let trimmed = current.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmed.isEmpty { out.append(trimmed) }
    return out
  }

  private static func expandCharacterClass(_ token: String) -> [Character] {
    let trimmed = token.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.hasPrefix("[") && trimmed.hasSuffix("]") && trimmed.count >= 2 {
      let inner = trimmed.dropFirst().dropLast()
      var chars: [Character] = []
      var seen: Set<Character> = []
      var escaped = false
      for ch in inner {
        if !escaped && ch == "\\" {
          escaped = true
          continue
        }
        escaped = false
        if seen.insert(ch).inserted {
          chars.append(ch)
        }
      }
      return chars
    }
    switch trimmed.lowercased() {
    case "upper":
      return upperAll
    case "lower":
      return lowerAll
    case "digit":
      return digitsAll
    case "special":
      return symbolsSafe
    case "ascii-printable", "unicode":
      return asciiPrintable
    default:
      return []
    }
  }

  private static func parseClassUnion(_ value: String) -> [Character] {
    var result: [Character] = []
    var seen: Set<Character> = []
    for tok in splitClassList(value) {
      for ch in expandCharacterClass(tok) where seen.insert(ch).inserted {
        result.append(ch)
      }
    }
    return result
  }

  /// Parse a single Apple `password-rules` descriptor string.
  public static func parsePasswordRules(_ raw: String?) -> PasswordRulesSpec? {
    guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
      return nil
    }
    var minLen: Int?
    var maxLen: Int?
    var maxConsec: Int?
    var required: [[Character]] = []
    var allowedParts: [[Character]] = []

    for directive in splitDirectives(raw) {
      guard let colon = directive.firstIndex(of: ":") else { continue }
      let key = directive[..<colon].trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      let value = String(directive[directive.index(after: colon)...]).trimmingCharacters(in: .whitespacesAndNewlines)
      switch key {
      case "minlength":
        if let n = Int(value), n > 0 {
          let clamped = min(n, maxSupportedLength)
          minLen = minLen.map { max($0, clamped) } ?? clamped
        }
      case "maxlength":
        if let n = Int(value), n > 0 {
          let clamped = min(n, maxSupportedLength)
          maxLen = maxLen.map { min($0, clamped) } ?? clamped
        }
      case "max-consecutive":
        if let n = Int(value), n > 0 {
          maxConsec = maxConsec.map { min($0, n) } ?? n
        }
      case "required":
        let union = parseClassUnion(value)
        if !union.isEmpty { required.append(union) }
      case "allowed":
        let union = parseClassUnion(value)
        if !union.isEmpty { allowedParts.append(union) }
      default:
        break
      }
    }

    let mergedAllowed: [Character]?
    if !allowedParts.isEmpty {
      var seen: Set<Character> = []
      var unioned: [Character] = []
      for part in allowedParts {
        for ch in part where seen.insert(ch).inserted {
          unioned.append(ch)
        }
      }
      mergedAllowed = unioned.isEmpty ? nil : unioned
    } else {
      mergedAllowed = nil
    }

    if minLen == nil && maxLen == nil && maxConsec == nil && required.isEmpty && mergedAllowed == nil {
      return nil
    }
    return PasswordRulesSpec(
      minLength: minLen,
      maxLength: maxLen,
      maxConsecutive: maxConsec,
      requiredGroups: required,
      allowedCharacters: mergedAllowed
    )
  }

  /// Merge multiple `password-rules` strings into one tight spec.
  public static func mergePasswordRules(_ raws: [String?]) -> PasswordRulesSpec? {
    let specs = raws.compactMap { parsePasswordRules($0) }
    guard !specs.isEmpty else { return nil }
    var minLen: Int?
    var maxLen: Int?
    var maxConsec: Int?
    var required: [[Character]] = []
    var allowedSet: Set<Character>?
    var allowedOrder: [Character]?

    for spec in specs {
      if let lo = spec.minLength { minLen = minLen.map { max($0, lo) } ?? lo }
      if let hi = spec.maxLength { maxLen = maxLen.map { min($0, hi) } ?? hi }
      if let mc = spec.maxConsecutive { maxConsec = maxConsec.map { min($0, mc) } ?? mc }
      required.append(contentsOf: spec.requiredGroups)
      if let allowed = spec.allowedCharacters {
        if let existing = allowedSet {
          allowedSet = existing.intersection(allowed)
        } else {
          allowedSet = Set(allowed)
          allowedOrder = allowed
        }
      }
    }

    let mergedAllowed: [Character]? = allowedSet.flatMap { set in
      let list = (allowedOrder ?? Array(set)).filter { set.contains($0) }
      return list.isEmpty ? nil : list
    }
    if let lo = minLen, let hi = maxLen, lo > hi {
      minLen = hi
    }
    return PasswordRulesSpec(
      minLength: minLen,
      maxLength: maxLen,
      maxConsecutive: maxConsec,
      requiredGroups: required,
      allowedCharacters: mergedAllowed
    )
  }

  /// Resolve the effective length and required/allowed character pools for a UI or autofill request.
  public static func effectiveParameters(
    options: FillPasswordOptions = FillPasswordOptions(),
    rules: [String?] = []
  ) -> (targetLength: Int, adjustedByRules: Bool, spec: PasswordRulesSpec?) {
    let spec = mergePasswordRules(rules)
    var target = min(max(options.length, minSupportedLength), maxSupportedLength)
    var adjusted = false
    if let lo = spec?.minLength, target < lo {
      target = lo
      adjusted = true
    }
    if let hi = spec?.maxLength, target > hi {
      target = max(minSupportedLength, hi)
      adjusted = true
    }
    if target < minSupportedLength { target = minSupportedLength }
    if target > maxSupportedLength { target = maxSupportedLength }
    return (target, adjusted, spec)
  }

  /// Generate a CSPRNG password satisfying options and merged Apple `password-rules`.
  public static func generate(
    options: FillPasswordOptions = FillPasswordOptions(),
    rules: [String?] = []
  ) -> String {
    let resolved = effectiveParameters(options: options, rules: rules)
    let targetLength = resolved.targetLength
    let spec = resolved.spec

    // Apple password-rules semantics: total allowed set is required ∪ allowed.
    // Never filter required groups by `allowed` (nor let default options add
    // classes outside required ∪ allowed, nor let `allowed` override disabled options).
    var siteRequiredPools: [[Character]] = []
    for req in spec?.requiredGroups ?? [] {
      let filtered = filterPool(req, avoidAmbiguous: options.avoidAmbiguous)
      let pool = filtered.isEmpty ? req : filtered
      if !pool.isEmpty { siteRequiredPools.append(pool) }
    }

    let ruleAllowedSet: Set<Character>?
    if spec?.allowedCharacters != nil || !(spec?.requiredGroups.isEmpty ?? true) {
      var set = Set(spec?.allowedCharacters ?? [])
      for req in spec?.requiredGroups ?? [] {
        set.formUnion(req)
      }
      ruleAllowedSet = set.isEmpty ? nil : set
    } else {
      ruleAllowedSet = nil
    }

    let filterOptionPool: ([Character]) -> [Character] = { group in
      let base = ruleAllowedSet.map { set in group.filter { set.contains($0) } } ?? group
      return filterPool(base, avoidAmbiguous: options.avoidAmbiguous)
    }

    var optionPools: [[Character]] = []
    if options.includeUppercase {
      let g = filterOptionPool(upperAll)
      if !g.isEmpty { optionPools.append(g) }
    }
    if options.includeLowercase {
      let g = filterOptionPool(lowerAll)
      if !g.isEmpty { optionPools.append(g) }
    }
    if options.includeDigits {
      let g = filterOptionPool(digitsAll)
      if !g.isEmpty { optionPools.append(g) }
    }
    if options.includeSymbols {
      var symCandidates = symbolsSafe
      var symSeen = Set(symbolsSafe)
      for ch in spec?.allowedCharacters ?? [] where !ch.isLetter && !ch.isNumber && symSeen.insert(ch).inserted {
        symCandidates.append(ch)
      }
      let g = filterOptionPool(symCandidates)
      if !g.isEmpty { optionPools.append(g) }
    }

    var requiredPools = siteRequiredPools
    for pool in optionPools {
      let pSet = Set(pool)
      let alreadyCovered = requiredPools.contains { existing in !Set(existing).intersection(pSet).isEmpty }
      if !alreadyCovered {
        requiredPools.append(pool)
      }
    }

    var combinedPool: [Character] = []
    var seenPool: Set<Character> = []
    for group in (requiredPools + optionPools) {
      for ch in group where seenPool.insert(ch).inserted {
        combinedPool.append(ch)
      }
    }
    if combinedPool.isEmpty {
      if let specAllowed = spec?.allowedCharacters, !specAllowed.isEmpty {
        let filtered = filterPool(specAllowed, avoidAmbiguous: options.avoidAmbiguous)
        combinedPool = filtered.isEmpty ? specAllowed : filtered
      } else {
        combinedPool = filterPool(upperAll + lowerAll + digitsAll, avoidAmbiguous: options.avoidAmbiguous)
      }
    }

    var chars: [Character] = []
    chars.reserveCapacity(targetLength)
    for pool in requiredPools where chars.count < targetLength {
      chars.append(pool[randomIndex(upperBound: pool.count)])
    }
    while chars.count < targetLength {
      chars.append(combinedPool[randomIndex(upperBound: combinedPool.count)])
    }

    // CSPRNG Fisher-Yates shuffle.
    if chars.count > 1 {
      for i in stride(from: chars.count - 1, through: 1, by: -1) {
        let j = randomIndex(upperBound: i + 1)
        if i != j { chars.swapAt(i, j) }
      }
    }

    // Repair consecutive identical runs when `max-consecutive` is constrained.
    if let limit = spec?.maxConsecutive, limit >= 1, combinedPool.count > 1 {
      let reqSets = requiredPools.map { Set($0) }
      let isSoleWitness: (Int, Set<Character>) -> Bool = { pos, rSet in
        guard rSet.contains(chars[pos]) else { return false }
        for k in 0 ..< chars.count where k != pos {
          if rSet.contains(chars[k]) { return false }
        }
        return true
      }

      var run = 1
      for idx in 1 ..< chars.count {
        if chars[idx] == chars[idx - 1] {
          run += 1
          if run > limit {
            let forbidden = chars[idx]
            let prev = chars[idx - 1]
            let next: Character? = (idx + 1 < chars.count) ? chars[idx + 1] : nil
            let soleGroups = requiredPools.indices.filter { isSoleWitness(idx, reqSets[$0]) }
            var replaced = false
            if let firstSole = soleGroups.first {
              let intersection = requiredPools[firstSole].filter { ch in
                soleGroups.allSatisfy { reqSets[$0].contains(ch) }
              }
              let strictSameGroup = intersection.filter { ch in
                ch != forbidden && ch != prev && (limit > 1 || ch != next)
              }
              if !strictSameGroup.isEmpty {
                chars[idx] = strictSameGroup[randomIndex(upperBound: strictSameGroup.count)]
                replaced = true
              } else {
                let relaxedSameGroup = intersection.filter { $0 != forbidden && $0 != prev }
                if !relaxedSameGroup.isEmpty {
                  chars[idx] = relaxedSameGroup[randomIndex(upperBound: relaxedSameGroup.count)]
                  replaced = true
                }
              }
            }
            if !replaced {
              let strictAlts = combinedPool.filter { ch in
                ch != forbidden && ch != prev && (limit > 1 || ch != next)
              }
              let alts = !strictAlts.isEmpty ? strictAlts : combinedPool.filter { $0 != forbidden && $0 != prev }
              if !alts.isEmpty {
                chars[idx] = alts[randomIndex(upperBound: alts.count)]
              }
            }
            run = 1
          }
        } else {
          run = 1
        }
      }

      // Restore any required class coverage lost during consecutive-run repair.
      if requiredPools.count <= chars.count {
        let maxRunAround: (Int, Character) -> Int = { pos, candidate in
          var left = 0
          var i = pos - 1
          while i >= 0 && chars[i] == candidate {
            left += 1
            i -= 1
          }
          var right = 0
          var j = pos + 1
          while j < chars.count && chars[j] == candidate {
            right += 1
            j += 1
          }
          return left + 1 + right
        }

        for (poolIdx, pool) in requiredPools.enumerated() {
          let rSet = reqSets[poolIdx]
          if chars.contains(where: { rSet.contains($0) }) { continue }
          var restored = false
          for pos in 0 ..< chars.count {
            let safeToReplace = reqSets.allSatisfy { !isSoleWitness(pos, $0) }
            guard safeToReplace else { continue }
            let fit = pool.filter { maxRunAround(pos, $0) <= limit }
            if !fit.isEmpty {
              chars[pos] = fit[randomIndex(upperBound: fit.count)]
              restored = true
              break
            }
          }
          if !restored, !pool.isEmpty {
            for pos in 0 ..< chars.count where reqSets.allSatisfy({ !isSoleWitness(pos, $0) }) {
              chars[pos] = pool[randomIndex(upperBound: pool.count)]
              break
            }
          }
        }
      }
    }

    return String(chars)
  }

  /// Convenience helper for generating an alphanumeric password matching rules (without symbols unless required).
  public static func generateAlphanumeric(rules: [String?] = []) -> String {
    let opts = FillPasswordOptions(
      length: 20,
      includeUppercase: true,
      includeLowercase: true,
      includeDigits: true,
      includeSymbols: false,
      avoidAmbiguous: true
    )
    return generate(options: opts, rules: rules)
  }
}
