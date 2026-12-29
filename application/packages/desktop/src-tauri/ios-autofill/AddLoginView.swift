import SwiftUI

private extension FillSpace {
  var title: String {
    guard shared else { return name }
    return AutofillStrings.text("sharedSpaceLabel", fallback: "Shared · {{space}}")
      .replacingOccurrences(of: "{{space}}", with: name)
  }
}

struct LoginSpaceLabel: View {
  let entry: FillLoginEntry
  @Environment(FillVaultSession.self) private var vault

  var body: some View {
    if vault.spaces.count > 1, let space = vault.spaces.first(where: { $0.id == entry.effectiveSpaceId }) {
      Label(space.title, systemImage: space.shared ? "person.2.fill" : "folder")
        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
    }
  }
}

struct LoginSpacePicker: View {
  @Binding var selection: FillSpace?
  var target: FillLoginEntry?
  var filtering = false
  @Environment(FillVaultSession.self) private var vault

  var body: some View {
    let spaces = target.map { vault.spaces.filter($0.allowsDestination) } ?? vault.spaces
    if spaces.count > 1 {
      HStack {
        let label = AutofillStrings.text("spaceLabel", fallback: "Space")
        Text(label).foregroundStyle(.secondary)
        Spacer()
        Picker(label, selection: $selection) {
          if filtering {
            Text(AutofillStrings.text("allMatches", fallback: "All matches")).tag(nil as FillSpace?)
          }
          ForEach(spaces) { space in
            let current = !filtering && space.id == (target?.effectiveSpaceId ?? "personal")
            Text(space.title).tag(current ? nil : space)
          }
        }.labelsHidden().pickerStyle(.menu)
      }
    }
  }
}

struct LoginSaveButton<Content: View>: View {
  let target: FillLoginEntry?
  let destination: FillSpace?
  let save: () -> Void
  @ViewBuilder let label: () -> Content
  @Environment(FillVaultSession.self) private var vault
  @State private var confirming = false

  var body: some View {
    let selected = destination ?? vault.spaces.first { $0.id == target?.effectiveSpaceId }
    Button {
      if selected?.shared == true { confirming = true }
      else { save() }
    } label: { label() }
    .alert(AutofillStrings.text("confirmSharedSave", fallback: "Save to a Shared Space?"), isPresented: $confirming) {
      Button(AutofillStrings.text("cancel", fallback: "Cancel"), role: .cancel) {}
      Button(AutofillStrings.text("save", fallback: "Save"), action: save)
    } message: {
      Text(AutofillStrings.text("confirmSharedLogin", fallback: "Everyone in {{space}} can use this login.")
        .replacingOccurrences(of: "{{space}}", with: selected?.name ?? ""))
    }
  }
}

struct AddLoginView: View {
  let targetHost: String?
  let onSave: (FillLoginDraft) -> Bool
  let onCancel: () -> Void
  @Environment(FillVaultSession.self) private var vault
  @State private var saving = false

  var body: some View {
    NavigationStack {
      LoginEditor(original: nil, targetHost: targetHost, isPro: vault.isPro,
                  aliasConfig: vault.aliasConfig, suggested: vault.suggested, onSave: { draft in
        guard !saving else { return true }
        saving = onSave(draft)
        return saving
      }, onCancel: onCancel)
      .disabled(saving)
    }
  }
}

struct LoginEditor: View {
  let original: FillLoginEntry?
  let isPro: Bool
  let aliasConfig: FillAliasConfig?
  let onSave: (FillLoginDraft) -> Bool
  let onCancel: () -> Void
  @Environment(\.colorScheme) private var scheme
  @State private var draft: FillLoginDraft
  @State private var reveal = false
  @State private var generator: GeneratorMode?
  @State private var fieldIDs: [UUID]
  @State private var extrasOpen: Bool
  @State private var message: String?
  @State private var generatedBits: Double?

  init(original: FillLoginEntry?, targetHost: String? = nil, isPro: Bool, aliasConfig: FillAliasConfig?,
       suggested: (value: String, mode: GeneratorMode, bits: Double?)? = nil,
       onSave: @escaping (FillLoginDraft) -> Bool, onCancel: @escaping () -> Void) {
    self.original = original
    self.isPro = isPro
    self.aliasConfig = aliasConfig
    self.onSave = onSave
    self.onCancel = onCancel
    var initial = FillLoginDraft(original)
    if let host = targetHost, !host.isEmpty {
      initial.name = host
      initial.url = "https://\(host)"
    }
    if let suggested {
      if suggested.mode.isSecret { initial.password = suggested.value }
      else { initial.username = suggested.value }
    }
    _generatedBits = State(initialValue: suggested?.bits)
    _draft = State(initialValue: initial)
    _fieldIDs = State(initialValue: initial.fields.map { _ in UUID() })
    _extrasOpen = State(initialValue: original != nil)
  }

  private var palette: VaultPalette { scheme.vault }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        PnBrandHeader().font(.headline)
        VStack(alignment: .leading, spacing: 14) {
          LoginSpacePicker(selection: $draft.destination, target: original)
          TextField(AutofillStrings.text("fieldName", fallback: "Name"), text: $draft.name)
          Divider()
          if !SiteMatcher.isAppBoundLogin(urls: original?.urls ?? []) {
            TextField(AutofillStrings.text("websiteLabel", fallback: "Website"), text: $draft.url)
              .keyboardType(.URL).textInputAutocapitalization(.never)
            Divider()
          }
          HStack {
            TextField(AutofillStrings.text("usernameLabel", fallback: "Username / email"), text: $draft.username)
              .textInputAutocapitalization(.never)
            Button(GeneratorMode.alias.title) { generator = .alias }
              .buttonStyle(.bordered).buttonBorderShape(.capsule)
          }
          Divider()
          passwordField
        }.pnCard(palette)
        if draft.canEditNotes || draft.canEditFields {
          DisclosureGroup(isExpanded: $extrasOpen) {
            extras.padding(.top, 10)
          } label: {
            Label(AutofillStrings.text("optionalSection", fallback: "Notes & custom fields"), systemImage: "text.badge.plus")
              .font(.subheadline.weight(.semibold))
          }.pnCard(palette)
        }
        if draft.password.utf16.count > 1000 {
          Text(AutofillStrings.text("passwordTooLong", fallback: "Passwords can be at most 1,000 characters."))
            .foregroundStyle(Color(palette.danger)).font(.footnote)
        } else if original == nil {
          Text(AutofillStrings.text("saveSubtitle", fallback: "Encrypted on this device and added to your Vault next time you open PrivacyNotes."))
            .foregroundStyle(Color(palette.textMuted)).font(.footnote)
        }
      }.padding()
    }
    .autocorrectionDisabled().scrollDismissesKeyboard(.interactively)
    .safeAreaInset(edge: .bottom) {
      LoginSaveButton(target: original, destination: draft.destination) {
        if !onSave(draft) {
          message = AutofillStrings.text("saveFailed", fallback: "Could not save. Check the website and try again.")
        }
      } label: {
        Label(original == nil ? AutofillStrings.text("saveAndFill", fallback: "Save & fill")
              : AutofillStrings.text("save", fallback: "Save"), systemImage: "checkmark")
          .foregroundStyle(.white)
          .frame(maxWidth: .infinity)
      }.buttonStyle(.borderedProminent).controlSize(.large).tint(Color(palette.accentFill))
        .disabled(!draft.valid || (original != nil && draft == FillLoginDraft(original) &&
                                   draft.password.utf8.elementsEqual(original?.password.utf8 ?? "".utf8)))
        .padding().background(Color(palette.surface1))
    }
    .pnSurface(palette).pnFeedback($message)
    .navigationTitle(original == nil ? AutofillStrings.text("addLogin", fallback: "Add login")
                     : AutofillStrings.text("editLoginTitle", fallback: "Edit login"))
    .navigationBarTitleDisplayMode(.inline)
    .navigationBarBackButtonHidden(true)
    .toolbar {
      ToolbarItem(placement: .cancellationAction) {
        Button(AutofillStrings.text("cancel", fallback: "Cancel"), action: onCancel)
      }
    }
    .sheet(item: $generator) { mode in
      GeneratePasswordView(serviceLabel: draft.url, isPro: isPro, aliasConfig: aliasConfig, mode: mode,
                           onUse: { value, kind, bits in
        if kind.isSecret {
          draft.password = value
          generatedBits = bits
          reveal = true
        } else {
          draft.username = value
        }
        generator = nil
      }, onCancel: { generator = nil })
    }
  }

  @ViewBuilder private var passwordField: some View {
    let label = AutofillStrings.text("passwordPlaceholder", fallback: "Enter password")
    let binding = Binding(get: { draft.password }, set: { draft.password = $0; generatedBits = nil })
    HStack(spacing: 6) {
      Group {
        if reveal { TextField(label, text: binding) }
        else { SecureField(label, text: binding) }
      }.font(.body.monospaced()).textInputAutocapitalization(.never)
      PnReveal(revealed: $reveal)
      Button(AutofillStrings.text("generatorTitle", fallback: "Generator")) { generator = .password }
        .buttonStyle(.bordered).buttonBorderShape(.capsule)
        .accessibilityLabel(AutofillStrings.text("generatePassword", fallback: "Generate password"))
    }
    if !draft.password.isEmpty {
      if reveal { PnPasswordText(value: draft.password) }
      PnStrengthBar(bits: generatedBits ?? FillVaultGenerator.estimatedBits(draft.password), estimated: generatedBits == nil)
    }
  }

  // A removed row must not transfer its reveal state or a late keystroke to its neighbor.
  private func binding(for id: UUID) -> Binding<FillCustomField> {
    Binding(get: {
      guard let index = fieldIDs.firstIndex(of: id) else { return .init(type: "text", label: "", value: "") }
      return draft.fields[index]
    }, set: { value in
      if let index = fieldIDs.firstIndex(of: id) { draft.fields[index] = value }
    })
  }

  private var extras: some View {
    VStack(alignment: .leading, spacing: 12) {
      if draft.canEditNotes {
        TextField(AutofillStrings.text("notesPlaceholder", fallback: "Add notes..."), text: $draft.notes, axis: .vertical)
          .lineLimit(3...10).textFieldStyle(.roundedBorder)
      }
      if draft.canEditFields {
        ForEach(fieldIDs, id: \.self) { id in
          Divider()
          CustomFieldEditor(field: binding(for: id)) {
            if let index = fieldIDs.firstIndex(of: id) {
              fieldIDs.remove(at: index)
              draft.fields.remove(at: index)
            }
          }
        }
        Button {
          draft.fields.append(.init(type: "text", label: "", value: ""))
          fieldIDs.append(UUID())
        } label: {
          Label(AutofillStrings.text("addCustomField", fallback: "Add field"), systemImage: "plus")
        }.disabled(draft.fields.count >= FillLoginDraft.maxFields)
      }
    }
  }
}

private struct CustomFieldEditor: View {
  @Binding var field: FillCustomField
  let remove: () -> Void
  @State private var revealed = false

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Picker(AutofillStrings.text("customFieldsLabel", fallback: "Custom fields"), selection: $field.type) {
          Text(AutofillStrings.text("fieldTypeText", fallback: "Text")).tag("text")
          Text(AutofillStrings.text("fieldTypeHidden", fallback: "Hidden")).tag("hidden")
          Text(AutofillStrings.text("fieldTypeQuestion", fallback: "Security question")).tag("question")
        }.labelsHidden()
        Spacer()
        Button(role: .destructive, action: remove) {
          Label(AutofillStrings.text("remove", fallback: "Remove"), systemImage: "trash").labelStyle(.iconOnly)
        }
      }
      TextField(field.type == "question" ? AutofillStrings.text("fieldTypeQuestion", fallback: "Security question")
                : AutofillStrings.text("fieldLabelPlaceholder", fallback: "Label"), text: $field.label)
      HStack {
        let title = AutofillStrings.text("fieldValuePlaceholder", fallback: "Value")
        if field.type == "text" || revealed { TextField(title, text: $field.value, axis: .vertical) }
        else { SecureField(title, text: $field.value) }
        if field.type != "text" { PnReveal(revealed: $revealed) }
      }.textInputAutocapitalization(.never)
    }.textFieldStyle(.roundedBorder)
  }
}
