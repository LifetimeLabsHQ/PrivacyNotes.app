import SwiftUI

enum GeneratorMode: String, CaseIterable, Identifiable {
  case password, passphrase, username, alias
  var id: Self { self }
  var isSecret: Bool { self == .password || self == .passphrase }
  var title: String {
    switch self {
    case .password: AutofillStrings.text("modePassword", fallback: "Password")
    case .passphrase: AutofillStrings.text("modePassphrase", fallback: "Passphrase")
    case .username: AutofillStrings.text("modeUsername", fallback: "Username")
    case .alias: AutofillStrings.text("modeAlias", fallback: "Alias")
    }
  }
}

struct GeneratePasswordView: View {
  private typealias Contract = VaultGeneratorContract
  private typealias Generator = FillVaultGenerator
  private struct Settings: Equatable {
    var mode: GeneratorMode
    var password = FillPasswordOptions()
    var phrase = FillPhraseOptions()
    var username = FillUsernameOptions()
    var alias: FillAliasConfig
  }

  let serviceLabel: String
  let rules: [String?]
  let isPro: Bool
  let passwordRequest: Bool
  let onUse: (String, GeneratorMode, Double?) -> Void
  let onCancel: () -> Void
  private let lengths: ClosedRange<Int>
  private let siteRules: Bool
  @Environment(\.colorScheme) private var scheme
  @State private var settings: Settings
  @State private var generated = ""
  @State private var message: String?
  @State private var covered = false

  init(serviceLabel: String, rules: [String?] = [], isPro: Bool, aliasConfig: FillAliasConfig? = nil,
       mode: GeneratorMode = .password, passwordRequest: Bool = false,
       onUse: @escaping (String, GeneratorMode, Double?) -> Void, onCancel: @escaping () -> Void) {
    self.serviceLabel = serviceLabel
    self.rules = rules
    self.isPro = isPro
    self.passwordRequest = passwordRequest
    self.onUse = onUse
    self.onCancel = onCancel
    let resolved = FillPasswordGenerator.effectiveParameters(rules: rules)
    siteRules = resolved.spec != nil
    let low = max(Contract.passwordLengthMin, resolved.spec?.minLength ?? 0)
    let ceiling = max(Contract.passwordLengthMax, low)
    let high = min(resolved.spec?.maxLength ?? ceiling, ceiling)
    lengths = low...max(low, high)
    var initial = Settings(mode: mode, alias: aliasConfig ?? .init(style: "plus", email: "", domain: "", useSite: true, random: false))
    initial.password.length = min(max(resolved.targetLength, lengths.lowerBound), lengths.upperBound)
    _settings = State(initialValue: initial)
  }

  private var palette: VaultPalette { scheme.vault }
  private var locked: Bool { settings.mode == .passphrase && !isPro }
  private var canUse: Bool {
    !generated.isEmpty && !locked && (!passwordRequest || (settings.mode.isSecret && Generator.satisfies(generated, rules: rules)))
  }

  private var bits: Double? {
    switch settings.mode {
    case .password: siteRules ? nil : Generator.passwordBits(settings.password)
    case .passphrase: Generator.passphraseBits(settings.phrase)
    default: nil
    }
  }

  private func regenerate() {
    switch settings.mode {
    case .password: generated = Generator.generatePassword(settings.password, rules: rules)
    case .passphrase: generated = isPro ? Generator.generatePassphrase(settings.phrase) : ""
    case .username: generated = Generator.generateUsername(settings.username)
    case .alias: generated = Generator.generateAlias(settings.alias, siteHint: serviceLabel)
    }
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          PnChips(options: GeneratorMode.allCases, selection: $settings.mode) { $0.title }
          if locked {
            VStack(alignment: .leading, spacing: 10) {
              Label(AutofillStrings.text("passphraseProTitle", fallback: "Passphrases are Pro"), systemImage: "sparkles")
                .font(.headline).foregroundStyle(Color(palette.pro))
              Text(AutofillStrings.text("passphraseProOfflineHint", fallback: "Passphrases require PrivacyNotes Pro. Open PrivacyNotes to upgrade."))
                .foregroundStyle(Color(palette.textSoft))
            }.pnCard(palette)
          } else {
            preview
            VStack(alignment: .leading, spacing: 15) {
              switch settings.mode {
              case .password: passwordOptions
              case .passphrase: phraseOptions
              case .username: usernameOptions
              case .alias: aliasOptions
              }
            }.pnCard(palette)
          }
        }.padding()
      }
      .scrollDismissesKeyboard(.interactively)
      .safeAreaInset(edge: .bottom) { if !locked { actions } }
      .pnSurface(palette)
      .pnFeedback($message)
      .navigationTitle(AutofillStrings.text("generatorTitle", fallback: "Generator"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(AutofillStrings.text("cancel", fallback: "Cancel"), action: onCancel)
        }
      }
      .onChange(of: settings, initial: true) { _, _ in regenerate() }
    }
    // A presented sheet lives above the provider view that covers the picker during inactivity.
    .opacity(covered ? 0 : 1)
    .onReceive(NotificationCenter.default.publisher(for: .NSExtensionHostWillResignActive)) { _ in covered = true }
    .onReceive(NotificationCenter.default.publisher(for: .NSExtensionHostDidBecomeActive)) { _ in covered = false }
  }

  private var preview: some View {
    VStack(alignment: .leading, spacing: 12) {
      if !serviceLabel.isEmpty {
        Text(serviceLabel).lineLimit(1).truncationMode(.middle).font(.caption).foregroundStyle(Color(palette.textMuted))
      }
      if generated.isEmpty && settings.mode == .alias {
        Text(AutofillStrings.text("aliasNotSetUp", fallback: "Set your base email or catch-all domain in PrivacyNotes > Generator, or enter one below."))
          .font(.callout).foregroundStyle(Color(palette.textSoft))
      } else if settings.mode.isSecret {
        PnPasswordText(value: generated).font(.title3)
        PnStrengthBar(bits: bits ?? Generator.estimatedBits(generated), estimated: bits == nil)
        if siteRules {
          Text(AutofillStrings.text("passwordRulesNote", fallback: "Adjusted to match this site's password rules"))
            .font(.caption).foregroundStyle(Color(palette.textMuted))
        }
      } else {
        Text(generated).font(.title3.monospaced()).privacySensitive()
      }
    }.pnCard(palette)
  }

  private var actions: some View {
    HStack(spacing: 12) {
      Button(action: regenerate) { Image(systemName: "arrow.clockwise") }
        .accessibilityLabel(AutofillStrings.text("regenerate", fallback: "Regenerate"))
        .buttonStyle(.bordered)
      Button { message = pnCopy(generated) } label: {
        Label(AutofillStrings.text("copyField", fallback: "Copy"), systemImage: "doc.on.doc")
      }.buttonStyle(.bordered).disabled(generated.isEmpty)
      Button { if canUse { onUse(generated, settings.mode, bits) } } label: {
        Label(AutofillStrings.text("useValue", fallback: "Use"), systemImage: "checkmark")
          .foregroundStyle(.white)
          .frame(maxWidth: .infinity)
      }.buttonStyle(.borderedProminent).tint(Color(palette.accentFill)).disabled(!canUse)
    }.controlSize(.large).padding().background(Color(palette.surface1))
  }

  @ViewBuilder private var passwordOptions: some View {
    counter(AutofillStrings.text("lengthLabel", fallback: "Length"), $settings.password.length, lengths)
    if lengths.lowerBound < lengths.upperBound {
      Slider(value: Binding(get: { Double(settings.password.length) }, set: { settings.password.length = Int($0) }),
             in: Double(lengths.lowerBound)...Double(lengths.upperBound), step: 1)
        .accessibilityLabel(AutofillStrings.text("lengthLabel", fallback: "Length"))
    }
    HStack {
      ForEach([12, 16, 20], id: \.self) { length in
        Button(String(length)) {
          settings.password = FillPasswordOptions(length: length, avoidAmbiguous: settings.password.avoidAmbiguous)
        }.disabled(!lengths.contains(length))
      }
      Button(AutofillStrings.text("pinPreset", fallback: "PIN (0-9)")) {
        settings.password = FillPasswordOptions(length: min(lengths.upperBound, max(lengths.lowerBound, 6)),
                                               includeUppercase: false, includeLowercase: false, includeSymbols: false)
      }
    }.buttonStyle(.bordered)
    Divider()
    HStack {
      group("A-Z", \.includeUppercase)
      group("a-z", \.includeLowercase)
      group("0-9", \.includeDigits)
      group(Contract.symbols, \.includeSymbols)
    }
    Toggle(AutofillStrings.text("avoidAmbiguousLabel", fallback: "Avoid ambiguous"), isOn: $settings.password.avoidAmbiguous)
      .disabled(isPin)
  }

  private var isPin: Bool {
    let p = settings.password
    return !p.includeUppercase && !p.includeLowercase && !p.includeSymbols && p.includeDigits
  }

  private func group(_ title: String, _ key: WritableKeyPath<FillPasswordOptions, Bool>) -> some View {
    let active = settings.password[keyPath: key]
    return Button {
      var p = settings.password
      p[keyPath: key].toggle()
      if p.includeDigits || p.includeUppercase || p.includeLowercase || p.includeSymbols { settings.password = p }
    } label: {
      Text(title).font(.callout.monospaced().weight(.semibold)).minimumScaleFactor(0.8).lineLimit(1)
        .frame(maxWidth: .infinity, minHeight: 40)
        .foregroundStyle(active ? .white : Color(palette.textSoft))
        .background(Color(active ? palette.accentFill : palette.track), in: Capsule())
    }.buttonStyle(.plain).accessibilityAddTraits(active ? .isSelected : [])
  }

  private func counter(_ title: String, _ count: Binding<Int>, _ range: ClosedRange<Int>) -> some View {
    Stepper(value: count, in: range) {
      HStack { Text(title); Spacer(); Text(String(count.wrappedValue)).monospacedDigit().bold() }
    }
  }

  @ViewBuilder private func separators(_ choices: [String], _ selection: Binding<String>) -> some View {
    Text(AutofillStrings.text("separatorLabel", fallback: "Separator")).font(.subheadline.bold())
    PnChips(options: choices, selection: selection) { value in
      switch value {
      case " ": AutofillStrings.text("separatorSpace", fallback: "Space")
      case "": AutofillStrings.text("separatorNone", fallback: "None")
      default: value
      }
    }
  }

  @ViewBuilder private var phraseOptions: some View {
    counter(AutofillStrings.text("wordsLabel", fallback: "Words"), $settings.phrase.words,
            Contract.passphraseWordsMin...Contract.passphraseWordsMax)
    separators(Contract.passphraseSeparators, $settings.phrase.separator)
    Text(AutofillStrings.text("capitalizeLabel", fallback: "Capitalize")).font(.subheadline.bold())
    PnChips(options: FillPhraseOptions.Capitalization.allCases, selection: $settings.phrase.capitalize) { mode in
      switch mode {
      case .none: AutofillStrings.text("capitalizeOff", fallback: "Off")
      case .one: AutofillStrings.text("capitalizeOne", fallback: "One word")
      case .all: AutofillStrings.text("capitalizeAll", fallback: "All words")
      case .upper: AutofillStrings.text("capitalizeUpper", fallback: "All uppercase")
      case .random: AutofillStrings.text("capitalizeRandom", fallback: "Random")
      }
    }
    counter(AutofillStrings.text("digitsLabel", fallback: "Digits"), $settings.phrase.digits, 0...Contract.exactCountMax)
    counter(AutofillStrings.text("symbolsLabel", fallback: "Symbols"), $settings.phrase.symbols, 0...Contract.exactCountMax)
  }

  @ViewBuilder private var usernameOptions: some View {
    counter(AutofillStrings.text("wordsLabel", fallback: "Words"), $settings.username.words,
            Contract.usernameWordsMin...Contract.usernameWordsMax)
    separators(Contract.usernameSeparators, $settings.username.separator)
    Toggle(AutofillStrings.text("capitalizeWords", fallback: "Capitalize words"), isOn: $settings.username.capitalize)
    Toggle(AutofillStrings.text("addNumber", fallback: "Add a number"), isOn: $settings.username.number)
    Toggle(AutofillStrings.text("addSymbol", fallback: "Add a symbol"), isOn: $settings.username.symbol)
  }

  @ViewBuilder private var aliasOptions: some View {
    Picker(GeneratorMode.alias.title, selection: $settings.alias.style) {
      Text(AutofillStrings.text("aliasPlus", fallback: "+ Plus address")).tag("plus")
      Text(AutofillStrings.text("aliasCatchAll", fallback: "Catch-all domain")).tag("catchall")
    }.pickerStyle(.segmented)
    let plus = settings.alias.style == "plus"
    let label = plus ? AutofillStrings.text("aliasEmailLabel", fallback: "Your email")
      : AutofillStrings.text("aliasDomainLabel", fallback: "Your domain")
    TextField(label, text: plus ? $settings.alias.email : $settings.alias.domain)
      .keyboardType(plus ? .emailAddress : .URL).textFieldStyle(.roundedBorder)
      .textInputAutocapitalization(.never).autocorrectionDisabled()
    let site = Generator.extractSiteTag(serviceLabel)
    if !site.isEmpty {
      Toggle(AutofillStrings.text("aliasUseSite", fallback: "Use website name ({{site}})")
        .replacingOccurrences(of: "{{site}}", with: site), isOn: $settings.alias.useSite)
    }
    Toggle(AutofillStrings.text("aliasRandom", fallback: "Add random tag"), isOn: $settings.alias.random)
  }
}
