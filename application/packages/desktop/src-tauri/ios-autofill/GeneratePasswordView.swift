import SwiftUI

/// Native iOS 26.2+ password generation sheet honoring site `password-rules`
/// for `ASGeneratePasswordsRequest`.
/// Spec: docs/internal/specs/save-login-parity.md (section 2.3)
struct GeneratePasswordView: View {
  let serviceLabel: String
  let rules: [String?]
  let onUse: (_ password: String, _ isAlphanumeric: Bool) -> Void
  let onCancel: () -> Void

  @State private var length: Int
  @State private var includeUppercase: Bool = true
  @State private var includeLowercase: Bool = true
  @State private var includeDigits: Bool = true
  @State private var includeSymbols: Bool = true
  @State private var generated: String = ""

  private let minLength: Int
  private let maxLength: Int
  private let adjustedByRules: Bool

  init(
    serviceLabel: String,
    rules: [String?],
    onUse: @escaping (_ password: String, _ isAlphanumeric: Bool) -> Void,
    onCancel: @escaping () -> Void
  ) {
    self.serviceLabel = serviceLabel
    self.rules = rules
    self.onUse = onUse
    self.onCancel = onCancel
    let resolved = FillPasswordGenerator.effectiveParameters(rules: rules)
    let lo = max(resolved.spec?.minLength ?? 8, 8)
    let hi = min(resolved.spec?.maxLength ?? 64, 256)
    let safeMin = min(lo, hi)
    let safeMax = max(lo, hi)
    self.minLength = safeMin
    self.maxLength = safeMax
    self.adjustedByRules = resolved.adjustedByRules || resolved.spec != nil
    let initialOpts = FillPasswordOptions(length: resolved.targetLength)
    _length = State(initialValue: min(max(resolved.targetLength, safeMin), safeMax))
    _generated = State(initialValue: FillPasswordGenerator.generate(options: initialOpts, rules: rules))
  }

  private func regenerate() {
    if !includeUppercase && !includeLowercase && !includeDigits && !includeSymbols {
      includeLowercase = true
    }
    let opts = FillPasswordOptions(
      length: length,
      includeUppercase: includeUppercase,
      includeLowercase: includeLowercase,
      includeDigits: includeDigits,
      includeSymbols: includeSymbols,
      avoidAmbiguous: true
    )
    generated = FillPasswordGenerator.generate(options: opts, rules: rules)
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          if !serviceLabel.isEmpty {
            Text(serviceLabel)
              .font(.subheadline.weight(.medium))
              .foregroundStyle(.secondary)
              .lineLimit(1)
              .truncationMode(.middle)
          }

          HStack(alignment: .center, spacing: 12) {
            Text(generated)
              .font(.system(.title3, design: .monospaced).weight(.semibold))
              .foregroundStyle(.primary)
              .textSelection(.enabled)
              .frame(maxWidth: .infinity, alignment: .leading)

            Button(action: regenerate) {
              Image(systemName: "arrow.clockwise")
                .font(.body.weight(.semibold))
            }
            .buttonStyle(.bordered)
            .accessibilityLabel(AutofillStrings.text("regenerate", fallback: "Regenerate"))
          }
          .padding(.vertical, 6)
        } footer: {
          if adjustedByRules {
            Text(
              AutofillStrings.text(
                "passwordRulesNote",
                fallback: "Adjusted to match this site's password rules"
              )
            )
          }
        }

        Section {
          Stepper(
            value: Binding(
              get: { length },
              set: { next in
                length = min(max(next, minLength), maxLength)
                regenerate()
              }
            ),
            in: minLength...maxLength
          ) {
            HStack {
              Text(AutofillStrings.text("lengthLabel", fallback: "Length"))
              Spacer()
              Text("\(length)")
                .foregroundStyle(.secondary)
                .monospacedDigit()
            }
          }

          Toggle(
            AutofillStrings.text("uppercaseLabel", fallback: "Uppercase letters"),
            isOn: Binding(
              get: { includeUppercase },
              set: { val in
                includeUppercase = val
                regenerate()
              }
            )
          )
          Toggle(
            AutofillStrings.text("lowercaseLabel", fallback: "Lowercase letters"),
            isOn: Binding(
              get: { includeLowercase },
              set: { val in
                includeLowercase = val
                regenerate()
              }
            )
          )
          Toggle(
            AutofillStrings.text("digitsLabel", fallback: "Digits"),
            isOn: Binding(
              get: { includeDigits },
              set: { val in
                includeDigits = val
                regenerate()
              }
            )
          )
          Toggle(
            AutofillStrings.text("symbolsLabel", fallback: "Symbols"),
            isOn: Binding(
              get: { includeSymbols },
              set: { val in
                includeSymbols = val
                regenerate()
              }
            )
          )
        }

        Section {
          Button {
            let isAlnum = !generated.isEmpty && generated.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }
            onUse(generated, isAlnum)
          } label: {
            Text(AutofillStrings.text("usePassword", fallback: "Use password"))
              .frame(maxWidth: .infinity)
              .fontWeight(.semibold)
          }
        }
      }
      .navigationTitle(AutofillStrings.text("generatePassword", fallback: "Generate password"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(AutofillStrings.text("cancel", fallback: "Cancel"), action: onCancel)
        }
      }
    }
  }
}
