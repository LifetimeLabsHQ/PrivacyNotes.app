import SwiftUI

enum UnlockScreenState: Equatable {
  case notSetUp
  case lockedOut
  case phraseSuspended
  case remotePinDroppedNoBio(isPasscode: Bool)
  case ready(isPasscode: Bool, hasBiometric: Bool, hasSecretWrap: Bool, remainingTries: Int?)
}

/// Native iOS unlock screen for the AutoFill Credential Provider extension.
/// Triggers biometric unlock when available and falls back to the app's own
/// 4-digit PIN or passcode (never the iOS device passcode).
struct UnlockView: View {
  let state: UnlockScreenState
  let biometricLabel: String
  var biometricIcon: String = "faceid"
  var unlockAttempt: Int = 0
  var isAutoBiometricInFlight: Bool = false
  let onBiometric: () -> Void
  let onSubmitSecret: (String) -> Void
  let onCancel: () -> Void

  @State private var secret: String = ""
  @State private var busy: Bool = false
  @FocusState private var fieldFocused: Bool

  var body: some View {
    NavigationStack {
      VStack(spacing: 20) {
        Spacer(minLength: 12)

        Image(systemName: iconName)
          .font(.system(size: 38, weight: .semibold))
          .foregroundStyle(iconColor)
          .accessibilityHidden(true)

        switch state {
        case .notSetUp:
          statusCard(
            title: AutofillStrings.text("notSetUpTitle", fallback: "Set up in PrivacyNotes"),
            body: AutofillStrings.text(
              "notSetUpBody",
              fallback: "Open PrivacyNotes > Settings > Phone autofill to turn on Phone autofill."
            )
          )

        case .lockedOut:
          statusCard(
            title: AutofillStrings.text("lockedOutTitle", fallback: "Autofill reset"),
            body: AutofillStrings.text(
              "lockedOutBody",
              fallback: "Open PrivacyNotes to turn autofill back on."
            )
          )

        case .phraseSuspended:
          statusCard(
            title: AutofillStrings.text("phraseSuspendedTitle", fallback: "Autofill paused"),
            body: AutofillStrings.text(
              "phraseSuspendedBody",
              fallback: "Open PrivacyNotes to finish your recovery phrase change and turn autofill back on."
            )
          )

        case .remotePinDroppedNoBio(let isPasscode):
          statusCard(
            title: AutofillStrings.text("remotePinChangedTitle", fallback: "App PIN changed"),
            body: isPasscode
              ? AutofillStrings.text(
                "remotePasscodeChangedBody",
                fallback: "Your app passcode changed on another device. Open PrivacyNotes to restore passcode fallback."
              )
              : AutofillStrings.text(
                "remotePinChangedBody",
                fallback: "Your app PIN changed on another device. Open PrivacyNotes to restore PIN fallback."
              )
          )

        case .ready(let isPasscode, let hasBiometric, let hasSecretWrap, let remainingTries):
          if isAutoBiometricInFlight && hasBiometric {
            VStack(spacing: 14) {
              Text(AutofillStrings.text("unlockTitle", fallback: "Unlock PrivacyNotes"))
                .font(.title3.weight(.semibold))
                .multilineTextAlignment(.center)
              ProgressView()
                .controlSize(.regular)
            }
          } else {
          VStack(spacing: 16) {
            Text(AutofillStrings.text("unlockTitle", fallback: "Unlock PrivacyNotes"))
              .font(.title3.weight(.semibold))
              .multilineTextAlignment(.center)

            if hasBiometric {
              Button(action: onBiometric) {
                Label(biometricLabel, systemImage: biometricIcon)
                  .font(.body.weight(.semibold))
                  .frame(maxWidth: .infinity)
                  .padding(.vertical, 12)
              }
              .buttonStyle(.borderedProminent)
              .tint(Color.accentColor)
              .disabled(busy)
            }

            if hasSecretWrap {
              VStack(spacing: 12) {
                Text(
                  isPasscode
                    ? AutofillStrings.text("enterPasscode", fallback: "Enter your passcode")
                    : AutofillStrings.text("enterPin", fallback: "Enter your PIN")
                )
                .font(.subheadline)
                .foregroundStyle(.secondary)

                if isPasscode {
                  SecureField(
                    AutofillStrings.text("enterPasscode", fallback: "Enter your passcode"),
                    text: $secret
                  )
                  .textFieldStyle(.roundedBorder)
                  .textContentType(.password)
                  .submitLabel(.go)
                  .focused($fieldFocused)
                  .disabled(busy)
                  .onSubmit(submitIfReady)
                } else {
                  HStack(spacing: 12) {
                    ForEach(0..<4, id: \.self) { index in
                      let filled = index < secret.count
                      RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(filled ? Color.accentColor : Color.secondary.opacity(0.35), lineWidth: 1.5)
                        .background(
                          RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .fill(Color(uiColor: .secondarySystemBackground))
                        )
                        .frame(width: 48, height: 54)
                        .overlay {
                          if filled {
                            Circle()
                              .fill(Color.primary)
                              .frame(width: 11, height: 11)
                          }
                        }
                    }
                  }
                  .contentShape(Rectangle())
                  .onTapGesture { fieldFocused = true }
                  .overlay {
                    SecureField("", text: $secret)
                      .keyboardType(.numberPad)
                    .textContentType(.password)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .focused($fieldFocused)
                    .tint(.clear)
                    .foregroundStyle(.clear)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityLabel(AutofillStrings.text("enterPin", fallback: "Enter your PIN"))
                    .onChange(of: secret) { _, newValue in
                      let digits = String(newValue.filter { $0.isASCII && $0.isNumber }.prefix(4))
                      if digits != newValue { secret = digits }
                      if digits.count == 4 && !busy {
                        submitIfReady()
                      }
                    }
                  }
                }

                if let remaining = remainingTries {
                  Text(AutofillStrings.remainingTries(isPasscode: isPasscode, count: remaining))
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
                }

                if isPasscode {
                  Button(action: submitIfReady) {
                    Text(AutofillStrings.text("unlockTitle", fallback: "Unlock PrivacyNotes"))
                      .font(.body.weight(.semibold))
                      .frame(maxWidth: .infinity)
                      .padding(.vertical, 10)
                  }
                  .buttonStyle(.borderedProminent)
                  .disabled(secret.isEmpty || busy)
                }
              }
              .padding(.top, hasBiometric ? 4 : 0)
            } else if hasBiometric {
              Text(
                isPasscode
                  ? AutofillStrings.text(
                    "remotePasscodeChangedBody",
                    fallback: "Your app passcode changed on another device. Open PrivacyNotes to restore passcode fallback."
                  )
                  : AutofillStrings.text(
                    "remotePinChangedBody",
                    fallback: "Your app PIN changed on another device. Open PrivacyNotes to restore PIN fallback."
                  )
              )
              .font(.footnote)
              .foregroundStyle(.secondary)
              .multilineTextAlignment(.center)
            }
          }
          .onAppear {
            if hasSecretWrap && !isAutoBiometricInFlight {
              fieldFocused = true
            }
          }
          .onChange(of: isAutoBiometricInFlight) { _, inFlight in
            if !inFlight && hasSecretWrap {
              fieldFocused = true
            }
          }
          .onChange(of: state) { _, _ in
            busy = false
            secret = ""
          }
          .onChange(of: unlockAttempt) { _, _ in
            busy = false
            secret = ""
          }
          }
        }

        Spacer()
      }
      .padding(.horizontal, 24)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(AutofillStrings.text("cancel", fallback: "Cancel"), action: onCancel)
        }
      }
    }
  }

  private var iconName: String {
    switch state {
    case .lockedOut: return "exclamationmark.shield.fill"
    case .phraseSuspended, .remotePinDroppedNoBio: return "exclamationmark.triangle.fill"
    case .notSetUp, .ready: return "lock.shield.fill"
    }
  }

  private var iconColor: Color {
    switch state {
    case .lockedOut: return .red
    case .phraseSuspended, .remotePinDroppedNoBio: return .orange
    case .notSetUp, .ready: return .accentColor
    }
  }

  private func statusCard(title: String, body: String) -> some View {
    VStack(spacing: 8) {
      Text(title)
        .font(.title3.weight(.semibold))
        .multilineTextAlignment(.center)
      Text(body)
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
    }
    .padding(.horizontal, 8)
  }

  private func submitIfReady() {
    guard !secret.isEmpty, !busy else { return }
    let value = secret
    busy = true
    secret = ""
    onSubmitSecret(value)
  }
}
