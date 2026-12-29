import SwiftUI

struct ItemDetailView: View {
  let original: FillLoginEntry
  let isPro: Bool
  var codeOnly = false
  var fill: ((FillLoginEntry) -> Void)?
  var insert: ((String) -> Void)?
  @Environment(FillVaultSession.self) private var vault: FillVaultSession?
  @Environment(\.colorScheme) private var scheme
  @State private var editing = false
  @State private var message: String?
  @State private var reveal = false
  private var palette: VaultPalette { scheme.vault }
  private var entry: FillLoginEntry { vault?.edits[original.item] ?? original }

  var body: some View {
    if editing {
      LoginEditor(original: entry, isPro: isPro, aliasConfig: vault?.aliasConfig, onSave: { draft in
        guard let vault, let save = vault.saveEdit else { return false }
        do {
          let saved = try save(draft, entry)
          vault.edits[saved.item] = saved
          editing = false
          reveal = false
          message = AutofillStrings.text("savedChangesQueued", fallback: "Changes saved locally and will sync next time you open PrivacyNotes.")
          return true
        } catch {
          return false
        }
      }, onCancel: { editing = false })
    } else {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          VStack(alignment: .leading, spacing: 8) {
            Label(entry.name.isEmpty ? entry.website : entry.name, systemImage: "key.fill").font(.title2.bold())
            LoginBadges(entry: entry)
          }
          if let fill, !entry.password.isEmpty || codeOnly {
            HStack {
              Button { fill(entry) } label: {
                Label(codeOnly ? AutofillStrings.text("badgeTotp", fallback: "2FA")
                      : AutofillStrings.text("fillLogin", fallback: "Fill login"), systemImage: "arrow.down.to.line")
                  .foregroundStyle(.white)
                  .frame(maxWidth: .infinity)
              }.buttonStyle(.borderedProminent).tint(Color(palette.accentFill))
              if let params = TotpGenerator.parse(entry.totp) {
                Button { select(PnTotpBar.current(params)) } label: {
                  Label(AutofillStrings.text("copyField", fallback: "Copy") + " " +
                        AutofillStrings.text("badgeTotp", fallback: "2FA"), systemImage: "doc.on.doc")
                }.buttonStyle(.bordered)
              }
            }.controlSize(.large)
          }
          VStack(alignment: .leading, spacing: 12) {
            VaultField(label: AutofillStrings.text("usernameLabel", fallback: "Username / email"),
                       value: entry.username, inserting: insert != nil, select: select)
            if !entry.password.isEmpty {
              password
            }
            if let params = TotpGenerator.parse(entry.totp) {
              Divider()
              HStack {
                Label(AutofillStrings.text("badgeTotp", fallback: "2FA"), systemImage: "timer")
                Spacer()
                PnTotpBar(params: params, onSelect: select)
              }
            }
            VaultField(label: AutofillStrings.text("websiteLabel", fallback: "Website"),
                       value: entry.website, inserting: insert != nil, select: select)
            VaultField(label: AutofillStrings.text("cardExpiryLabel", fallback: "Expiry"),
                       value: entry.expires ?? "", inserting: insert != nil, select: select)
          }.pnCard(palette)
          VaultExtras(fields: entry.fields, notes: entry.notes, inserting: insert != nil, select: select)
        }.padding()
      }
      .pnSurface(palette).pnFeedback($message)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if fill != nil, vault?.saveEdit != nil, entry.canEditLogin {
          ToolbarItem(placement: .primaryAction) {
            Button(AutofillStrings.text("edit", fallback: "Edit")) { editing = true }
          }
        }
      }
    }
  }

  private var password: some View {
    VStack(alignment: .leading, spacing: 8) {
      Divider()
      HStack {
        Button { select(entry.password) } label: {
          VStack(alignment: .leading, spacing: 4) {
            Text(AutofillStrings.text("passwordLabel", fallback: "Password")).font(.caption)
              .foregroundStyle(Color(palette.textMuted))
            if reveal { PnPasswordText(value: entry.password) }
            else { Text("••••••••").font(.body.monospaced()) }
          }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain)
        PnReveal(revealed: $reveal)
        Button { select(entry.password) } label: {
          Image(systemName: insert == nil ? "doc.on.doc" : "arrow.down.to.line").frame(minHeight: 44)
        }.accessibilityLabel(insert == nil ? AutofillStrings.text("copyField", fallback: "Copy")
                              : AutofillStrings.text("useValue", fallback: "Use"))
      }
      PnStrengthBar(bits: FillVaultGenerator.estimatedBits(entry.password), estimated: true)
    }
  }

  private func select(_ value: String) {
    if let insert { insert(value) } else { message = pnCopy(value) }
  }
}

struct LoginBadges: View {
  let entry: FillLoginEntry
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    HStack(spacing: 6) {
      LoginSpaceLabel(entry: entry)
      if entry.passkeys?.isEmpty == false {
        badge(AutofillStrings.text("badgePasskey", fallback: "Passkey"), systemImage: "person.badge.key")
      }
      if let provider = entry.signIn, !provider.isEmpty {
        badge(provider.capitalized, systemImage: "link")
          .accessibilityLabel(AutofillStrings.text("signInLabel", fallback: "Signed in with") + " " + provider)
      }
    }
  }

  private func badge(_ title: String, systemImage: String) -> some View {
    Label(title, systemImage: systemImage).font(.caption2.weight(.semibold))
      .padding(.vertical, 3).padding(.horizontal, 7)
      .foregroundStyle(Color(scheme.vault.accent))
      .background(Color(scheme.vault.accent).opacity(0.1), in: Capsule())
  }
}

struct VaultField: View {
  let label: String
  let value: String
  var hidden = false
  let inserting: Bool
  let select: (String) -> Void
  @State private var revealed = false
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    if !value.isEmpty {
      HStack {
        Button { select(value) } label: {
          HStack {
            VStack(alignment: .leading, spacing: 4) {
              Text(label).font(.caption.weight(.medium)).foregroundStyle(Color(scheme.vault.textMuted))
              Text(hidden && !revealed ? "••••••••" : value).privacySensitive()
            }
            Spacer()
            Image(systemName: inserting ? "arrow.down.to.line" : "doc.on.doc")
              .foregroundStyle(Color(scheme.vault.accent))
          }.frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain)
        if hidden { PnReveal(revealed: $revealed) }
      }
    }
  }
}

struct VaultExtras: View {
  let fields: [FillCustomField]?
  let notes: String?
  let inserting: Bool
  let select: (String) -> Void
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    if let fields, !fields.isEmpty {
      VStack(alignment: .leading, spacing: 12) {
        Text(AutofillStrings.text("customFieldsLabel", fallback: "Custom fields")).font(.headline)
        ForEach(fields.indices, id: \.self) { index in
          let field = fields[index]
          VaultField(label: field.label, value: field.value, hidden: field.type != "text",
                     inserting: inserting, select: select)
        }
      }.pnCard(scheme.vault)
    }
    if let notes, !notes.isEmpty {
      VaultField(label: AutofillStrings.text("notesLabel", fallback: "Notes"), value: notes,
                 inserting: inserting, select: select).pnCard(scheme.vault)
    }
  }
}
