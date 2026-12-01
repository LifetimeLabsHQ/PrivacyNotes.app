import SwiftUI

/// Shown from iOS Settings > AutoFill & Passwords configuration UI.
struct ConfigView: View {
  let itemCount: Int
  let isEnabled: Bool
  let onDone: () -> Void

  var body: some View {
    NavigationStack {
      VStack(spacing: 16) {
        Spacer()
        Image(systemName: isEnabled ? "checkmark.shield.fill" : "lock.shield")
          .font(.system(size: 42, weight: .semibold))
          .foregroundStyle(isEnabled ? Color.green : Color.accentColor)
        Text(AutofillStrings.text("configTitle", fallback: "PrivacyNotes AutoFill"))
          .font(.title3.weight(.semibold))
          .multilineTextAlignment(.center)
        Text(
          AutofillStrings.text(
            "configBody",
            fallback: "Manage Phone autofill, biometrics, and keyboard suggestions inside PrivacyNotes > Settings > Phone autofill."
          )
        )
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
        if isEnabled {
          Text(AutofillStrings.activeOffline(count: itemCount))
            .font(.footnote.monospacedDigit())
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
        }
        Spacer()
      }
      .padding(24)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button(AutofillStrings.text("done", fallback: "Done"), action: onDone)
        }
      }
    }
  }
}
