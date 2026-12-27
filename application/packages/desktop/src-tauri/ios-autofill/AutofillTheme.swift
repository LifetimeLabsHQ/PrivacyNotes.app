import SwiftUI
import UIKit

extension ColorScheme {
  var vault: VaultPalette { self == .dark ? VaultPaletteTokens.defaultDark : VaultPaletteTokens.defaultLight }
}

extension Color {
  init(_ rgb: UInt32) {
    self.init(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
  }
}

extension View {
  func pnCard(_ palette: VaultPalette) -> some View {
    padding(16).frame(maxWidth: .infinity, alignment: .leading)
      .background(Color(palette.surface2), in: RoundedRectangle(cornerRadius: 16))
      .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color(palette.divider), lineWidth: 0.75))
  }

  func pnSurface(_ palette: VaultPalette) -> some View {
    frame(maxWidth: .infinity, maxHeight: .infinity)
      .scrollContentBackground(.hidden)
      .background(Color(palette.surface0).ignoresSafeArea())
      .foregroundStyle(Color(palette.text))
      .tint(Color(palette.accent))
  }

  func pnFeedback(_ message: Binding<String?>) -> some View {
    overlay(alignment: .bottom) {
      if let text = message.wrappedValue {
        Text(text).font(.callout.weight(.medium)).multilineTextAlignment(.center)
          .padding(.horizontal, 18).padding(.vertical, 12)
          .background(.regularMaterial, in: Capsule()).shadow(radius: 4, y: 2)
          .padding().allowsHitTesting(false)
          .task(id: text) {
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { message.wrappedValue = nil }
          }
      }
    }
  }
}

@MainActor
func pnCopy(_ value: String) -> String {
  UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: value]],
                               options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(90)])
  return AutofillStrings.text("copied", fallback: "Copied")
}

struct PnBrandHeader: View {
  @Environment(\.colorScheme) private var scheme
  @ScaledMetric private var size = 30.0
  private let blue = Color(VaultPaletteTokens.brandBlue)

  var body: some View {
    HStack(spacing: 7) {
      Canvas { context, size in
        // Keep the fold, lock and check aligned with the app's favicon at every text size.
        context.scaleBy(x: size.width / 100, y: size.height / 100)
        context.clip(to: Path(roundedRect: CGRect(x: 0, y: 0, width: 100, height: 100), cornerRadius: 20))
        context.fill(Path(CGRect(x: 0, y: 0, width: 100, height: 100)), with: .color(Color(0x1E40AF)))
        var fold = Path()
        fold.addLines([CGPoint(x: 50, y: 0), CGPoint(x: 100, y: 0), CGPoint(x: 100, y: 50)])
        context.fill(fold, with: .color(blue))
        context.translateBy(x: -4.9419, y: -27.7035)
        context.scaleBy(x: 1.56975, y: 1.56975)
        var shackle = Path()
        shackle.move(to: CGPoint(x: 28.5, y: 45))
        shackle.addLine(to: CGPoint(x: 28.5, y: 36))
        shackle.addQuadCurve(to: CGPoint(x: 35, y: 30.5), control: CGPoint(x: 28.5, y: 30.5))
        shackle.addQuadCurve(to: CGPoint(x: 41.5, y: 36), control: CGPoint(x: 41.5, y: 30.5))
        shackle.addLine(to: CGPoint(x: 41.5, y: 45))
        context.stroke(shackle, with: .color(.white), lineWidth: 5)
        context.fill(Path(roundedRect: CGRect(x: 20, y: 44, width: 30, height: 20), cornerRadius: 2), with: .color(.white))
        context.fill(Path(ellipseIn: CGRect(x: 37, y: 49, width: 22, height: 22)), with: .color(Color(0x10B981)))
        var check = Path()
        check.addLines([CGPoint(x: 42, y: 61), CGPoint(x: 46, y: 64), CGPoint(x: 54, y: 56)])
        context.stroke(check, with: .color(.white), style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
      }
      .frame(width: size, height: size)
      HStack(spacing: 0) {
        Text(verbatim: "Privacy").foregroundStyle(blue)
        Text(verbatim: "Notes").foregroundStyle(Color(scheme.vault.text))
      }.bold().lineLimit(1).minimumScaleFactor(0.75)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(AutofillStrings.text("title", fallback: "PrivacyNotes"))
  }
}

/// Matches the app's `|**` Generator glyph (Phosphor Password, bold).
struct PnGeneratorIcon: View {
  var body: some View {
    Canvas { context, size in
      context.scaleBy(x: size.width / 256, y: size.height / 256)
      var path = Path()
      path.move(to: CGPoint(x: 36, y: 56))
      path.addLine(to: CGPoint(x: 36, y: 200))
      for cx in [108.0, 208.0] {
        for step in 0..<5 {
          let angle = (-90.0 + Double(step) * 72.0) * .pi / 180.0
          path.move(to: CGPoint(x: cx, y: 128))
          path.addLine(to: CGPoint(x: cx + cos(angle) * 32.0, y: 128 + sin(angle) * 32.0))
        }
      }
      context.stroke(path, with: .foreground, style: StrokeStyle(lineWidth: 24, lineCap: .round))
    }
    .frame(width: 20, height: 20)
  }
}

struct PnPasswordText: View {
  let value: String
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    Text(colored).monospaced().fontWeight(.medium).privacySensitive()
  }

  private var colored: AttributedString {
    var result = AttributedString()
    let dark = scheme == .dark
    for character in value {
      var part = AttributedString(String(character))
      let color: UInt32
      switch character.unicodeScalars.first?.properties.generalCategory {
      case .decimalNumber: color = dark ? VaultPasswordColors.digitDark : VaultPasswordColors.digitLight
      case .uppercaseLetter, .titlecaseLetter: color = dark ? VaultPasswordColors.upperDark : VaultPasswordColors.upperLight
      case .lowercaseLetter, .otherLetter, .modifierLetter, .nonspacingMark, .spacingMark, .enclosingMark:
        color = scheme.vault.text
      default: color = dark ? VaultPasswordColors.symbolDark : VaultPasswordColors.symbolLight
      }
      part.foregroundColor = Color(color)
      result.append(part)
    }
    return result
  }
}

struct PnStrengthBar: View {
  let bits: Double
  var estimated = false
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    let tier = FillStrength(bits: bits)
    let palette = scheme.vault
    let color = Color([palette.danger, palette.warning, palette.accent, palette.success][tier.rawValue - 1])
    let count = Int(bits.rounded())
    let unit = AutofillStrings.text(count == 1 ? "strengthBits_one" : "strengthBits_other", fallback: "{{count}} bits")
      .replacingOccurrences(of: "{{count}}", with: String(count))
    VStack(spacing: 6) {
      HStack(spacing: 4) {
        ForEach(0..<4, id: \.self) { index in
          Capsule().fill(index < tier.rawValue ? color : Color(palette.track)).frame(height: 5)
        }
      }
      HStack {
        Text(label(tier)).foregroundStyle(color)
        Spacer()
        Text((estimated ? "≈ " : "") + unit).monospacedDigit().foregroundStyle(Color(palette.textMuted))
      }.font(.caption.weight(.semibold))
    }.accessibilityElement(children: .combine)
  }

  private func label(_ tier: FillStrength) -> String {
    switch tier {
    case .weak: AutofillStrings.text("strengthWeak", fallback: "Weak")
    case .fair: AutofillStrings.text("strengthFair", fallback: "Fair")
    case .strong: AutofillStrings.text("strengthStrong", fallback: "Strong")
    case .veryStrong: AutofillStrings.text("strengthVeryStrong", fallback: "Very strong")
    }
  }
}

struct PnTotpBar: View {
  let params: TotpParams
  var onSelect: ((String) -> Void)?
  @Environment(\.colorScheme) private var scheme

  static func current(_ params: TotpParams) -> String {
    TotpGenerator.generateCode(params, nowMs: Int64(Date().timeIntervalSince1970 * 1000))
  }

  var body: some View {
    if let onSelect {
      Button { onSelect(Self.current(params)) } label: { display }.buttonStyle(.plain)
    } else {
      display
    }
  }

  private var display: some View {
    TimelineView(.periodic(from: .now, by: 1)) { tick in
      let now = Int64(tick.date.timeIntervalSince1970 * 1000)
      let code = TotpGenerator.generateCode(params, nowMs: now)
      let left = TotpGenerator.secondsRemaining(period: params.period, nowMs: now)
      VStack(spacing: 4) {
        Text(code.count == 6 ? "\(code.prefix(3)) \(code.suffix(3))" : code)
          .font(.body.monospacedDigit().weight(.semibold)).lineLimit(1)
        ProgressView(value: Double(left), total: Double(params.period))
          .tint(Color(left <= 5 ? scheme.vault.warning : scheme.vault.accent))
      }.frame(width: 96).privacySensitive()
    }
  }
}

struct PnReveal: View {
  @Binding var revealed: Bool
  var body: some View {
    Button { revealed.toggle() } label: {
      Image(systemName: revealed ? "eye.slash" : "eye").frame(minWidth: 36, minHeight: 44)
    }.buttonStyle(.borderless)
      .accessibilityLabel(revealed ? AutofillStrings.text("hidePassword", fallback: "Hide password")
                          : AutofillStrings.text("showPassword", fallback: "Show password"))
  }
}

struct PnChips<Option: Hashable>: View {
  let options: [Option]
  @Binding var selection: Option
  let label: (Option) -> String
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    ScrollViewReader { reader in
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 6) {
          ForEach(options, id: \.self) { option in
            Button { selection = option } label: {
              Text(label(option)).font(.footnote.weight(.semibold))
                .padding(.horizontal, 11).frame(minHeight: 36)
                .foregroundStyle(selection == option ? .white : Color(scheme.vault.textSoft))
                .background(Color(selection == option ? scheme.vault.accentFill : scheme.vault.track), in: Capsule())
            }.buttonStyle(.plain).id(option).accessibilityAddTraits(selection == option ? .isSelected : [])
          }
        }
      }.onAppear { reader.scrollTo(selection, anchor: .center) }
    }
  }
}
