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
            MatchingLoginRows(
              matchingLogins: matchingLogins, fallbackTitle: rpId, target: rpId, selectedItemId: $selectedItemId
            )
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

/// Native iOS 26.2+ sheet for confirming, editing, or updating a password
/// credential before sealing it into the local `VaultInbox/` outbox.
struct SaveLoginView: View {
  let initialName: String
  let initialUrl: String
  let initialUsername: String
  let initialPassword: String
  let isAppService: Bool
  let serviceIdentifier: String
  let matchingLogins: [FillLoginEntry]
  let onSaveNew: (String, String, String, String, FillSpace?) -> Void
  let onUpdateExisting: (FillLoginEntry, String, String, String, String, FillSpace?) -> Void
  let onCancel: () -> Void

  @State private var name: String
  @State private var url: String
  @State private var username: String
  @State private var password: String
  @State private var revealPassword: Bool = false
  @State private var selectedItemId: String?
  @State private var destination: FillSpace?

  init(
    initialName: String,
    initialUrl: String,
    initialUsername: String,
    initialPassword: String,
    isAppService: Bool = false,
    serviceIdentifier: String = "",
    matchingLogins: [FillLoginEntry] = [],
    onSaveNew: @escaping (String, String, String, String, FillSpace?) -> Void,
    onUpdateExisting: @escaping (FillLoginEntry, String, String, String, String, FillSpace?) -> Void,
    onCancel: @escaping () -> Void
  ) {
    self.initialName = initialName
    self.initialUrl = initialUrl
    self.initialUsername = initialUsername
    self.initialPassword = initialPassword
    self.isAppService = isAppService
    self.serviceIdentifier = serviceIdentifier
    self.matchingLogins = matchingLogins
    self.onSaveNew = onSaveNew
    self.onUpdateExisting = onUpdateExisting
    self.onCancel = onCancel
    _name = State(initialValue: initialName)
    _url = State(initialValue: initialUrl)
    _username = State(initialValue: initialUsername)
    _password = State(initialValue: initialPassword)
    _selectedItemId = State(initialValue: FillLoginEntry.defaultUpdateTarget(matchingLogins, username: initialUsername))
  }

  private var passwordTooLong: Bool {
    password.utf16.count > 1000
  }

  private var selectedTarget: FillLoginEntry? {
    selectedItemId.flatMap { id in matchingLogins.first { $0.item == id } }
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField(AutofillStrings.text("fieldName", fallback: "Name"), text: $name)
          if isAppService {
            if !serviceIdentifier.isEmpty {
              HStack {
                Text(AutofillStrings.text("websiteLabel", fallback: "Website"))
                  .foregroundStyle(.secondary)
                Spacer()
                Text(serviceIdentifier)
                  .foregroundStyle(.secondary)
                  .lineLimit(1)
                  .truncationMode(.middle)
              }
            }
          } else {
            TextField(AutofillStrings.text("websiteLabel", fallback: "Website"), text: $url)
              .keyboardType(.URL)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
          }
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

        if !matchingLogins.isEmpty {
          Section(
            header: Text(
              AutofillStrings.text("updateExistingLogin", fallback: "Update an existing login")
            )
          ) {
            MatchingLoginRows(
              matchingLogins: matchingLogins,
              fallbackTitle: initialName,
              target: isAppService ? nil : (initialUrl.isEmpty ? serviceIdentifier : initialUrl),
              selectedItemId: Binding(get: { selectedItemId }, set: { id in
                if selectedItemId != id { destination = nil }
                selectedItemId = id
              })
            )
          }
        }

        Section {
          LoginSpacePicker(selection: $destination, target: selectedTarget)
          LoginSaveButton(target: selectedTarget, destination: destination) {
            let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
            let cleanUrl = isAppService ? "" : url.trimmingCharacters(in: .whitespacesAndNewlines)
            if let target = selectedTarget {
              onUpdateExisting(target, cleanName, cleanUrl, username, password, destination)
            } else {
              onSaveNew(cleanName, cleanUrl, username, password, destination)
            }
          } label: {
            Text(
              selectedTarget != nil
                ? AutofillStrings.text("updateButton", fallback: "Update password")
                : AutofillStrings.text("saveButton", fallback: "Save login")
            )
            .frame(maxWidth: .infinity)
            .fontWeight(.semibold)
          }
          .disabled((selectedTarget != nil ? password.isEmpty : (username.isEmpty && password.isEmpty)) || passwordTooLong)
        }
      }
      .navigationTitle(
        selectedTarget != nil
          ? AutofillStrings.text("updateTitle", fallback: "Update saved password?")
          : AutofillStrings.text("saveTitle", fallback: "Save to PrivacyNotes?")
      )
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(AutofillStrings.text("cancel", fallback: "Cancel"), action: onCancel)
        }
      }
    }
  }
}

private struct MatchingLoginRows: View {
  let matchingLogins: [FillLoginEntry]
  let fallbackTitle: String
  let target: String?
  @Binding var selectedItemId: String?

  var body: some View {
    ForEach(matchingLogins, id: \.item) { entry in
      let title = entry.name.isEmpty ? fallbackTitle : entry.name
      let hostHint = SiteMatcher.nonExactSavedHost(for: entry, target: target).flatMap { host in
        host.caseInsensitiveCompare(title) == .orderedSame ||
          host.caseInsensitiveCompare(entry.username) == .orderedSame ? nil : host
      }
      Button {
        selectedItemId = entry.item
      } label: {
        HStack {
          VStack(alignment: .leading, spacing: 2) {
            Text(title)
              .foregroundStyle(.primary)
              .lineLimit(1)
            if !entry.username.isEmpty {
              Text(entry.username)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
            }
            if let hostHint {
              Text(hostHint)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
            }
            LoginSpaceLabel(entry: entry)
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
