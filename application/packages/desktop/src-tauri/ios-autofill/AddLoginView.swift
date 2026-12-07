import SwiftUI

/// Native AutoFill sheet for creating and saving a new login into the sealed
/// local outbox + optimistic pending copy, then immediately filling it.
/// Spec: docs/internal/specs/save-login-parity.md (section 2)
struct AddLoginView: View {
  let initialName: String
  let initialUrl: String
  let initialUsername: String
  let passwordRules: [String?]
  let onSave: (_ name: String, _ url: String, _ username: String, _ password: String) -> Void
  let onCancel: () -> Void

  @State private var name: String
  @State private var url: String
  @State private var username: String
  @State private var password: String = ""
  @State private var revealPassword: Bool = false

  init(
    initialName: String,
    initialUrl: String,
    initialUsername: String,
    passwordRules: [String?] = [],
    onSave: @escaping (_ name: String, _ url: String, _ username: String, _ password: String) -> Void,
    onCancel: @escaping () -> Void
  ) {
    self.initialName = initialName
    self.initialUrl = initialUrl
    self.initialUsername = initialUsername
    self.passwordRules = passwordRules
    self.onSave = onSave
    self.onCancel = onCancel
    _name = State(initialValue: initialName)
    _url = State(initialValue: initialUrl)
    _username = State(initialValue: initialUsername)
  }

  private var passwordTooLong: Bool {
    password.utf16.count > 1000
  }

  private var cannotSave: Bool {
    password.isEmpty || passwordTooLong
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField(AutofillStrings.text("fieldName", fallback: "Name"), text: $name)
          TextField(AutofillStrings.text("websiteLabel", fallback: "Website"), text: $url)
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
          TextField(AutofillStrings.text("usernameLabel", fallback: "Username"), text: $username)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()

          HStack(spacing: 8) {
            if revealPassword {
              TextField(
                AutofillStrings.text("passwordPlaceholder", fallback: "Enter password"),
                text: $password
              )
              .font(.system(.body, design: .monospaced))
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
            } else {
              SecureField(
                AutofillStrings.text("passwordPlaceholder", fallback: "Enter password"),
                text: $password
              )
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
            }

            Button {
              revealPassword.toggle()
            } label: {
              Image(systemName: revealPassword ? "eye.slash" : "eye")
                .foregroundStyle(.secondary)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(
              revealPassword
                ? AutofillStrings.text("hidePassword", fallback: "Hide password")
                : AutofillStrings.text("showPassword", fallback: "Show password")
            )
          }

          Button {
            password = FillPasswordGenerator.generate(rules: passwordRules)
            revealPassword = true
          } label: {
            Label(
              password.isEmpty
                ? AutofillStrings.text("generatePassword", fallback: "Generate password")
                : AutofillStrings.text("regenerate", fallback: "Regenerate"),
              systemImage: "key.fill"
            )
          }
        } footer: {
          if passwordTooLong {
            Text(
              AutofillStrings.text(
                "passwordTooLong",
                fallback: "Passwords can be at most 1,000 characters."
              )
            )
            .foregroundStyle(.red)
          } else {
            Text(
              AutofillStrings.text(
                "saveSubtitle",
                fallback: "Encrypted on this device and added to your Vault next time you open PrivacyNotes."
              )
            )
          }
        }

        Section {
          Button {
            onSave(
              name.trimmingCharacters(in: .whitespacesAndNewlines),
              url.trimmingCharacters(in: .whitespacesAndNewlines),
              username,
              password
            )
          } label: {
            Text(AutofillStrings.text("saveAndFill", fallback: "Save & fill"))
              .frame(maxWidth: .infinity)
              .fontWeight(.semibold)
          }
          .disabled(cannotSave)
        }
      }
      .navigationTitle(AutofillStrings.text("addLogin", fallback: "Add login"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(AutofillStrings.text("cancel", fallback: "Cancel"), action: onCancel)
        }
      }
    }
  }
}
