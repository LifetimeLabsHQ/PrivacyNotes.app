import SwiftUI

enum CredentialPickerMode {
  case password
  case oneTimeCode
  case passkey
  case passkeyAndPassword
}

struct PasskeyChoice: Identifiable {
  let entry: FillLoginEntry
  let passkey: FillSitePasskey
  var id: String { "\(entry.item):\(passkey.credentialId)" }
}

struct CredentialListView: View {
  let mode: CredentialPickerMode
  let targetHost: String?
  private let matchingHost: String?
  private var matches: [FillLoginEntry]
  private var otherLogins: [FillLoginEntry]
  let passkeyChoices: [PasskeyChoice]
  let isPro: Bool
  let unencrypted: Bool
  let canAddLogin: Bool
  let onSelectLogin: (FillLoginEntry) -> Void
  let onSelectPasskey: ((FillSitePasskey) -> Void)?
  let onAddLogin: (() -> Void)?
  let onCancel: () -> Void

  init(
    mode: CredentialPickerMode,
    targetHost: String?,
    matchingHost: String?,
    allLogins: [FillLoginEntry],
    passkeyChoices: [PasskeyChoice] = [],
    isPro: Bool,
    unencrypted: Bool = false,
    canAddLogin: Bool = false,
    onSelectLogin: @escaping (FillLoginEntry) -> Void,
    onSelectPasskey: ((FillSitePasskey) -> Void)? = nil,
    onAddLogin: (() -> Void)? = nil,
    onCancel: @escaping () -> Void
  ) {
    self.mode = mode
    self.targetHost = targetHost
    self.matchingHost = matchingHost
    let sections = SiteMatcher.pickerPartition(allLogins, matching: unencrypted ? nil : matchingHost) { entry in
      switch mode {
      case .password, .passkeyAndPassword: return !entry.password.isEmpty || entry.signIn != nil
      case .oneTimeCode: return TotpGenerator.parse(entry.totp) != nil
      case .passkey: return false
      }
    }
    self.matches = sections.matches
    self.otherLogins = sections.other
    self.passkeyChoices = passkeyChoices
    self.isPro = isPro
    self.unencrypted = unencrypted
    self.canAddLogin = canAddLogin
    self.onSelectLogin = onSelectLogin
    self.onSelectPasskey = onSelectPasskey
    self.onAddLogin = onAddLogin
    self.onCancel = onCancel
  }

  @State private var query: String = ""
  @State private var space: FillSpace?
  @State private var filter = VaultFilter.all
  @State private var inspect: String?
  @State private var generator = false
  @State private var addGenerated = false
  @State private var message: String?
  @Environment(FillVaultSession.self) private var vault: FillVaultSession?
  @Environment(\.colorScheme) private var scheme

  private var filteredPasskeys: [PasskeyChoice] {
    guard mode == .passkey || mode == .passkeyAndPassword else { return [] }
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let choices = passkeyChoices.compactMap { choice -> PasskeyChoice? in
      let entry = vault?.edits[choice.entry.item] ?? choice.entry
      guard !entry.involvesSharedSpace, space == nil || entry.effectiveSpaceId == space?.id else { return nil }
      return PasskeyChoice(entry: entry, passkey: choice.passkey)
    }
    let base = trimmed.isEmpty
      ? choices
      : choices.filter { choice in
          choice.entry.name.lowercased().contains(trimmed) ||
            choice.entry.username.lowercased().contains(trimmed) ||
            choice.passkey.userName.lowercased().contains(trimmed) ||
            choice.passkey.displayName.lowercased().contains(trimmed) ||
            choice.passkey.rpId.lowercased().contains(trimmed)
        }
    return base.sorted { lhs, rhs in
      if lhs.entry.pinned != rhs.entry.pinned { return lhs.entry.pinned }
      return lhs.entry.name.localizedCaseInsensitiveCompare(rhs.entry.name) == .orderedAscending
    }
  }

  private var filteredMatches: [FillLoginEntry] {
    if mode == .passkey || unencrypted { return [] }
    return query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      ? SiteMatcher.sortedForDisplay(matches)
      : SiteMatcher.sortedForDisplay(SiteMatcher.searchLogins(matches, query: query))
  }

  private var filteredOther: [FillLoginEntry] {
    // Pure passkey assertions must stay strictly scoped to the requesting RP ID.
    if mode == .passkey { return [] }
    if unencrypted && query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return [] }
    return query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      ? SiteMatcher.sortedForDisplay(otherLogins)
      : SiteMatcher.sortedForDisplay(SiteMatcher.searchLogins(otherLogins, query: query))
  }

  var body: some View {
    NavigationStack {
      List {
        if filter == .all || filter == .logins { loginSections }
        if let vault, space == nil || filter == .cards || filter == .identities,
           !unencrypted || !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
          VaultSections(vault: vault, filter: filter, query: query)
        }
      }
      .safeAreaInset(edge: .top, spacing: 0) {
        VStack(spacing: 8) {
          if unencrypted {
            Label(AutofillStrings.text("unencryptedPage", fallback: "Unencrypted HTTP page. Search to fill a login or code."),
                  systemImage: "exclamationmark.triangle.fill")
              .font(.subheadline.bold()).foregroundStyle(Color(scheme.vault.warning))
          }
          if let vault, !vault.cards.isEmpty || !vault.identities.isEmpty {
            PnChips(options: VaultFilter.allCases, selection: $filter) { $0.title }
          }
          if mode != .passkey, filter == .all || filter == .logins {
            LoginSpacePicker(selection: $space, filtering: true)
          }
        }.padding(.horizontal).padding(.vertical, 6).background(Color(scheme.vault.surface0))
      }
      .pnSurface(scheme.vault).pnFeedback($message)
      .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(action: onCancel) { Image(systemName: "xmark") }
            .accessibilityLabel(AutofillStrings.text("cancel", fallback: "Cancel"))
        }
        ToolbarItem(placement: .principal) { PnBrandHeader().font(.headline) }
        if mode == .password || mode == .passkeyAndPassword {
          ToolbarItemGroup(placement: .primaryAction) {
            Button { generator = true } label: { PnGeneratorIcon() }
              .accessibilityLabel(AutofillStrings.text("generatorTitle", fallback: "Generator"))
            if canAddLogin, let onAddLogin {
              Button { vault?.suggested = nil; onAddLogin() } label: { Image(systemName: "plus") }
                .accessibilityLabel(AutofillStrings.text("addLogin", fallback: "Add login"))
            }
          }
        }
      }
      .navigationDestination(item: $inspect) { id in
        if let entry = (matches + otherLogins).first(where: { $0.item == id }) {
          ItemDetailView(original: entry, isPro: isPro, codeOnly: mode == .oneTimeCode, fill: onSelectLogin)
        }
      }
      .sheet(isPresented: $generator, onDismiss: {
        if addGenerated { addGenerated = false; onAddLogin?() }
      }) {
        GeneratePasswordView(serviceLabel: targetHost ?? "", isPro: isPro, aliasConfig: vault?.aliasConfig,
                             onUse: { value, kind, bits in
          if let vault, canAddLogin, onAddLogin != nil {
            vault.suggested = (value, kind, bits)
            addGenerated = true
          } else { message = pnCopy(value) }
          generator = false
        }, onCancel: { generator = false })
      }
    }
  }

  private var loginSections: some View {
    let rows = refreshed()
    let preferred = rows.filteredMatches
    let others = rows.filteredOther
    let passkeys = filteredPasskeys
    return Group {
      if !passkeys.isEmpty {
        Section(sectionTitle(AutofillStrings.text("badgePasskey", fallback: "Passkey"))) {
          ForEach(passkeys) { choice in
            PasskeyChoiceRow(choice: choice) {
              onSelectPasskey?(choice.passkey)
            }
          }
        }
      }
      if !preferred.isEmpty {
        Section(sectionTitle(AutofillStrings.text("forThisSite", fallback: "For this site"))) {
          loginRows(preferred, matched: true)
        }
      }
      if !others.isEmpty {
        Section(AutofillStrings.text("allLogins", fallback: "All logins")) {
          loginRows(others, matched: false)
        }
      }
      if passkeys.isEmpty && preferred.isEmpty && others.isEmpty &&
          (space != nil || filter == .logins || (vault?.cards.isEmpty != false && vault?.identities.isEmpty != false)) {
        ContentUnavailableView(AutofillStrings.text("noMatches", fallback: "No matching logins"), systemImage: "magnifyingglass")
      }
    }.listRowBackground(Color(scheme.vault.surface2))
  }

  private func refreshed() -> Self {
    let edits = vault?.edits ?? [:]
    guard space != nil || !edits.isEmpty else { return self }
    var copy = self
    let entries = (matches + otherLogins).map { edits[$0.item] ?? $0 }
    let sections = SiteMatcher.pickerPartition(entries, matching: unencrypted ? nil : matchingHost, spaceId: space?.id)
    copy.matches = sections.matches
    copy.otherLogins = sections.other
    return copy
  }

  private func sectionTitle(_ title: String) -> String {
    targetHost.map { title + " - " + $0 } ?? title
  }

  private func loginRows(_ entries: [FillLoginEntry], matched: Bool) -> some View {
    ForEach(entries, id: \.item) { entry in
      HStack(spacing: 10) {
        if matched { Capsule().fill(Color(scheme.vault.accent)).frame(width: 3) }
        CredentialRow(entry: entry, targetHost: targetHost) {
          if entry.password.isEmpty && mode != .oneTimeCode { inspect = entry.item }
          else { onSelectLogin(entry) }
        }
        Button { inspect = entry.item } label: {
          Image(systemName: "info.circle").frame(minWidth: 32, minHeight: 44)
        }.buttonStyle(.borderless).accessibilityLabel(AutofillStrings.text("itemDetails", fallback: "Details"))
      }
    }
  }
}

private struct PasskeyChoiceRow: View {
  let choice: PasskeyChoice
  let onTap: () -> Void

  var body: some View {
    Button(action: onTap) {
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 3) {
          HStack(spacing: 6) {
            Text(
              choice.entry.name.isEmpty
                ? (choice.passkey.displayName.isEmpty ? choice.passkey.rpId : choice.passkey.displayName)
                : choice.entry.name
            )
            .font(.body.weight(.medium))
            .foregroundStyle(.primary)
            .lineLimit(1)
            .truncationMode(.tail)

            Text(AutofillStrings.text("badgePasskey", fallback: "Passkey"))
              .font(.caption2.weight(.semibold))
              .foregroundStyle(Color.accentColor)
              .padding(.horizontal, 6)
              .padding(.vertical, 2)
              .background(Color.accentColor.opacity(0.14), in: Capsule())
          }

          let subtitle = !choice.passkey.userName.isEmpty
            ? choice.passkey.userName
            : (!choice.entry.username.isEmpty ? choice.entry.username : choice.passkey.rpId)
          if !subtitle.isEmpty {
            Text(subtitle)
              .font(.subheadline)
              .foregroundStyle(.secondary)
              .lineLimit(1)
              .truncationMode(.middle)
          }
          LoginSpaceLabel(entry: choice.entry)
        }

        Spacer(minLength: 8)
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

private struct CredentialRow: View {
  let entry: FillLoginEntry
  let targetHost: String?
  let onTap: () -> Void
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    let title = entry.name.isEmpty ? (entry.urls.first ?? entry.username) : entry.name
    let hostHint = SiteMatcher.nonExactSavedHost(for: entry, target: targetHost).flatMap { host in
      host.caseInsensitiveCompare(title) == .orderedSame ||
        host.caseInsensitiveCompare(entry.username) == .orderedSame ? nil : host
    }
    Button(action: onTap) {
      HStack(spacing: 10) {
        VStack(alignment: .leading, spacing: 4) {
          Text(title).font(.body.weight(.semibold)).lineLimit(1)
          if !entry.username.isEmpty {
            Text(entry.username).font(.subheadline).foregroundStyle(Color(scheme.vault.textSoft))
              .lineLimit(1).truncationMode(.middle)
          }
          if let hostHint {
            Text(hostHint).font(.caption).foregroundStyle(Color(scheme.vault.textMuted))
              .lineLimit(1).truncationMode(.middle)
          }
          LoginBadges(entry: entry)
        }
        Spacer(minLength: 0)
        if let params = TotpGenerator.parse(entry.totp) { PnTotpBar(params: params) }
      }.contentShape(Rectangle())
    }.buttonStyle(.plain)
  }
}
