import SwiftUI

/// Shown from iOS Settings > AutoFill & Passwords configuration UI.
struct ConfigView: View {
  let itemCount: Int
  let isEnabled: Bool
  let onDone: () -> Void
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    NavigationStack {
      VStack(spacing: 16) {
        Spacer()
        PnBrandHeader().font(.title2)
        Text(AutofillStrings.text("configTitle", fallback: "PrivacyNotes AutoFill"))
          .font(.title3.weight(.semibold))
          .multilineTextAlignment(.center)
        Text(
          isEnabled
            ? AutofillStrings.text(
              "configBody",
              fallback: "Manage Phone autofill, biometrics, and keyboard suggestions inside PrivacyNotes > Settings > This device > Phone autofill."
            )
            : AutofillStrings.notSetUpBody
        )
        .font(.subheadline)
        .foregroundStyle(Color(scheme.vault.textSoft))
        .multilineTextAlignment(.center)
        if isEnabled {
          Text(AutofillStrings.activeOffline(count: itemCount))
            .font(.footnote.monospacedDigit())
            .foregroundStyle(Color(scheme.vault.textMuted))
            .multilineTextAlignment(.center)
        }
        Spacer()
      }
      .padding(24)
      .pnSurface(scheme.vault)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button(AutofillStrings.text("done", fallback: "Done"), action: onDone)
        }
      }
    }
  }
}
