import SwiftUI

/// Native iOS sheet for confirming a new passkey registration and choosing
/// whether to attach it to an existing matching login or create a new login.
struct SavePasskeyView: View {
  let rpId: String
  let userName: String
  let displayName: String
  let matchingLogins: [FillLoginEntry]
  let onConfirm: (_ targetLogin: FillLoginEntry?) -> Void
  let onCancel: () -> Void

  @State private var selectedItemId: String?

  init(
    rpId: String,
    userName: String,
    displayName: String,
    matchingLogins: [FillLoginEntry],
    onConfirm: @escaping (_ targetLogin: FillLoginEntry?) -> Void,
    onCancel: @escaping () -> Void
  ) {
    self.rpId = rpId
    self.userName = userName
    self.displayName = displayName
    self.matchingLogins = matchingLogins
    self.onConfirm = onConfirm
    self.onCancel = onCancel
    let exact = matchingLogins.first {
      !userName.isEmpty && $0.username.caseInsensitiveCompare(userName) == .orderedSame
    }
    _selectedItemId = State(initialValue: exact?.item ?? (userName.isEmpty ? matchingLogins.first?.item : nil))
  }

  var body: some View {
    NavigationStack {
      List {
        Section {
          VStack(alignment: .leading, spacing: 6) {
            Text(rpId)
              .font(.headline)
              .lineLimit(1)
              .truncationMode(.middle)
            if !userName.isEmpty {
              Text(userName)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
            } else if !displayName.isEmpty {
              Text(displayName)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
            }
            Text(
              AutofillStrings.text(
                "saveSubtitle",
                fallback: "Encrypted on this device and added to your Vault next time you open PrivacyNotes."
              )
            )
            .font(.footnote)
            .foregroundStyle(.secondary)
            .padding(.top, 2)
          }
          .padding(.vertical, 4)
        }

        if !matchingLogins.isEmpty {
          Section(header: Text(AutofillStrings.text("forThisSite", fallback: "For this site"))) {
            ForEach(matchingLogins, id: \.item) { entry in
              Button {
                selectedItemId = entry.item
              } label: {
                HStack {
                  VStack(alignment: .leading, spacing: 2) {
                    Text(entry.name.isEmpty ? rpId : entry.name)
                      .foregroundStyle(.primary)
                      .lineLimit(1)
                    if !entry.username.isEmpty {
                      Text(entry.username)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    }
                  }
                  Spacer()
                  if selectedItemId == entry.item {
                    Image(systemName: "checkmark")
                      .foregroundStyle(Color.accentColor)
                      .fontWeight(.semibold)
                  }
                }
              }
            }

            Button {
              selectedItemId = nil
            } label: {
              HStack {
                Text(AutofillStrings.text("createNewLogin", fallback: "Create a new login"))
                  .foregroundStyle(.primary)
                Spacer()
                if selectedItemId == nil {
                  Image(systemName: "checkmark")
                    .foregroundStyle(Color.accentColor)
                    .fontWeight(.semibold)
                }
              }
            }
          }
        }
      }
      .listStyle(.insetGrouped)
      .navigationTitle(
        AutofillStrings.text("createPasskeyTitle", fallback: "Save passkey in PrivacyNotes?")
      )
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(AutofillStrings.text("cancel", fallback: "Cancel"), action: onCancel)
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(AutofillStrings.text("save", fallback: "Save")) {
            let target = selectedItemId.flatMap { id in
              matchingLogins.first { $0.item == id }
            }
            onConfirm(target)
          }
          .fontWeight(.semibold)
        }
      }
    }
  }
}

/// Native iOS 26.2+ sheet for confirming and saving a new password credential
/// into the sealed local `VaultInbox/` outbox.
struct SaveLoginView: View {
  let initialName: String
  let initialUrl: String
  let initialUsername: String
  let password: String
  let onSave: (_ name: String, _ url: String, _ username: String) -> Void
  let onCancel: () -> Void

  @State private var name: String
  @State private var url: String
  @State private var username: String

  init(
    initialName: String,
    initialUrl: String,
    initialUsername: String,
    password: String,
    onSave: @escaping (_ name: String, _ url: String, _ username: String) -> Void,
    onCancel: @escaping () -> Void
  ) {
    self.initialName = initialName
    self.initialUrl = initialUrl
    self.initialUsername = initialUsername
    self.password = password
    self.onSave = onSave
    self.onCancel = onCancel
    _name = State(initialValue: initialName)
    _url = State(initialValue: initialUrl)
    _username = State(initialValue: initialUsername)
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
          HStack {
            Text(AutofillStrings.text("passwordLabel", fallback: "Password"))
              .foregroundStyle(.secondary)
            Spacer()
            Text(String(repeating: "•", count: min(max(password.count, 8), 16)))
              .foregroundStyle(.secondary)
          }
        } footer: {
          Text(
            AutofillStrings.text(
              "saveSubtitle",
              fallback: "Encrypted on this device and added to your Vault next time you open PrivacyNotes."
            )
          )
        }

        Section {
          Button {
            onSave(
              name.trimmingCharacters(in: .whitespacesAndNewlines),
              url.trimmingCharacters(in: .whitespacesAndNewlines),
              username
            )
          } label: {
            Text(AutofillStrings.text("saveButton", fallback: "Save login"))
              .frame(maxWidth: .infinity)
              .fontWeight(.semibold)
          }
          .disabled(username.isEmpty && password.isEmpty)
        }
      }
      .navigationTitle(AutofillStrings.text("saveTitle", fallback: "Save to PrivacyNotes?"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(AutofillStrings.text("cancel", fallback: "Cancel"), action: onCancel)
        }
      }
    }
  }
}
