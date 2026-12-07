import Combine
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

/// Unlocked credential picker showing matching entries for the active site
/// first, then searchable all-logins list with Passkey and Pro 2FA pills.
struct CredentialListView: View {
  let mode: CredentialPickerMode
  let targetHost: String?
  let matches: [FillLoginEntry]
  let allLogins: [FillLoginEntry]
  let passkeyChoices: [PasskeyChoice]
  let isPro: Bool
  let canAddLogin: Bool
  let onSelectLogin: (FillLoginEntry) -> Void
  let onSelectPasskey: ((FillSitePasskey) -> Void)?
  let onAddLogin: (() -> Void)?
  let onCancel: () -> Void

  init(
    mode: CredentialPickerMode,
    targetHost: String?,
    matches: [FillLoginEntry],
    allLogins: [FillLoginEntry],
    passkeyChoices: [PasskeyChoice] = [],
    isPro: Bool,
    canAddLogin: Bool = false,
    onSelectLogin: @escaping (FillLoginEntry) -> Void,
    onSelectPasskey: ((FillSitePasskey) -> Void)? = nil,
    onAddLogin: (() -> Void)? = nil,
    onCancel: @escaping () -> Void
  ) {
    self.mode = mode
    self.targetHost = targetHost
    self.matches = matches
    self.allLogins = allLogins
    self.passkeyChoices = passkeyChoices
    self.isPro = isPro
    self.canAddLogin = canAddLogin
    self.onSelectLogin = onSelectLogin
    self.onSelectPasskey = onSelectPasskey
    self.onAddLogin = onAddLogin
    self.onCancel = onCancel
  }

  @State private var query: String = ""
  @State private var nowMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)

  private let timer = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

  private var filteredPasskeys: [PasskeyChoice] {
    guard mode == .passkey || mode == .passkeyAndPassword else { return [] }
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let base = trimmed.isEmpty
      ? passkeyChoices
      : passkeyChoices.filter { choice in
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
    if mode == .passkey { return [] }
    let base = eligible(matches)
    return query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      ? SiteMatcher.sortedForDisplay(base)
      : SiteMatcher.sortedForDisplay(SiteMatcher.searchLogins(base, query: query))
  }

  private var filteredOther: [FillLoginEntry] {
    // Pure passkey assertions must stay strictly scoped to the requesting RP ID.
    if mode == .passkey { return [] }
    let matchIds = Set(matches.map(\.item))
    let rest = eligible(allLogins).filter { !matchIds.contains($0.item) }
    return query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      ? SiteMatcher.sortedForDisplay(rest)
      : SiteMatcher.sortedForDisplay(SiteMatcher.searchLogins(rest, query: query))
  }

  private func eligible(_ items: [FillLoginEntry]) -> [FillLoginEntry] {
    switch mode {
    case .password, .passkeyAndPassword:
      return items.filter { !$0.password.isEmpty }
    case .oneTimeCode:
      return items.filter { TotpGenerator.parse($0.totp) != nil }
    case .passkey:
      return []
    }
  }

  var body: some View {
    NavigationStack {
      List {
        if !filteredPasskeys.isEmpty {
          Section(
            header: Text(
              targetHost.map {
                "\(AutofillStrings.text("badgePasskey", fallback: "Passkey")) - \($0)"
              } ?? AutofillStrings.text("badgePasskey", fallback: "Passkey")
            )
            .lineLimit(1)
            .truncationMode(.middle)
          ) {
            ForEach(filteredPasskeys) { choice in
              PasskeyChoiceRow(choice: choice) {
                onSelectPasskey?(choice.passkey)
              }
            }
          }
        }

        if !filteredMatches.isEmpty {
          Section(
            header: Text(
              targetHost.map {
                "\(AutofillStrings.text("forThisSite", fallback: "For this site")) - \($0)"
              } ?? AutofillStrings.text("forThisSite", fallback: "For this site")
            )
            .lineLimit(1)
            .truncationMode(.middle)
          ) {
            ForEach(filteredMatches, id: \.item) { entry in
              CredentialRow(entry: entry, mode: mode, isPro: isPro, nowMs: nowMs) {
                onSelectLogin(entry)
              }
            }
          }
        }

        if !filteredOther.isEmpty {
          Section(header: Text(AutofillStrings.text("allLogins", fallback: "All logins"))) {
            ForEach(filteredOther, id: \.item) { entry in
              CredentialRow(entry: entry, mode: mode, isPro: isPro, nowMs: nowMs) {
                onSelectLogin(entry)
              }
            }
          }
        }

        if filteredPasskeys.isEmpty && filteredMatches.isEmpty && filteredOther.isEmpty {
          Section {
            ContentUnavailableView(
              AutofillStrings.text("noMatches", fallback: "No matching logins"),
              systemImage: "magnifyingglass"
            )
            if canAddLogin, let onAddLogin, mode == .password || mode == .passkeyAndPassword {
              Button(action: onAddLogin) {
                Label(
                  AutofillStrings.text("addLogin", fallback: "Add login"),
                  systemImage: "plus"
                )
                .frame(maxWidth: .infinity)
              }
            }
          }
        }
      }
      .listStyle(.insetGrouped)
      .searchable(
        text: $query,
        placement: .navigationBarDrawer(displayMode: .always),
        prompt: Text(AutofillStrings.text("searchPlaceholder", fallback: "Search logins..."))
      )
      .navigationTitle(AutofillStrings.text("title", fallback: "PrivacyNotes"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(AutofillStrings.text("cancel", fallback: "Cancel"), action: onCancel)
        }
        if canAddLogin, let onAddLogin, mode == .password || mode == .passkeyAndPassword {
          ToolbarItem(placement: .primaryAction) {
            Button(action: onAddLogin) {
              Image(systemName: "plus")
            }
            .accessibilityLabel(AutofillStrings.text("addLogin", fallback: "Add login"))
          }
        }
      }
      .onReceive(timer) { date in
        nowMs = Int64(date.timeIntervalSince1970 * 1000)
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
  let mode: CredentialPickerMode
  let isPro: Bool
  let nowMs: Int64
  let onTap: () -> Void

  var body: some View {
    Button(action: onTap) {
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 3) {
          HStack(spacing: 6) {
            Text(entry.name.isEmpty ? (entry.urls.first ?? entry.username) : entry.name)
              .font(.body.weight(.medium))
              .foregroundStyle(.primary)
              .lineLimit(1)
              .truncationMode(.tail)

            if !(entry.passkeys ?? []).isEmpty {
              pill(
                AutofillStrings.text("badgePasskey", fallback: "Passkey"),
                color: .accentColor
              )
            }
            if TotpGenerator.parse(entry.totp) != nil {
              pill(
                AutofillStrings.text("badgeTotp", fallback: "2FA"),
                color: .secondary
              )
            }
          }

          if !entry.username.isEmpty {
            Text(entry.username)
              .font(.subheadline)
              .foregroundStyle(.secondary)
              .lineLimit(1)
              .truncationMode(.middle)
          }
        }

        Spacer(minLength: 8)

        if mode == .oneTimeCode, let params = TotpGenerator.parse(entry.totp) {
          let code = TotpGenerator.generateCode(params, nowMs: nowMs)
          let remaining = TotpGenerator.secondsRemaining(period: params.period, nowMs: nowMs)
          VStack(alignment: .trailing, spacing: 2) {
            Text(formatCode(code))
              .font(.body.monospacedDigit().weight(.semibold))
              .foregroundStyle(.primary)
            Text("\(remaining)s")
              .font(.caption2.monospacedDigit())
              .foregroundStyle(.secondary)
          }
        }
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }

  private func pill(_ title: String, color: Color) -> some View {
    Text(title)
      .font(.caption2.weight(.semibold))
      .foregroundStyle(color)
      .padding(.horizontal, 6)
      .padding(.vertical, 2)
      .background(color.opacity(0.14), in: Capsule())
  }

  private func formatCode(_ code: String) -> String {
    guard code.count == 6 else { return code }
    let mid = code.index(code.startIndex, offsetBy: 3)
    return "\(code[..<mid]) \(code[mid...])"
  }
}

/// Calm Pro notice shown when a free-account user taps PrivacyNotes from an iOS
/// one-time-code field (D9).
struct FreeOtpNoticeView: View {
  let onCancel: () -> Void

  var body: some View {
    NavigationStack {
      VStack(spacing: 14) {
        Spacer()
        Image(systemName: "lock.rotation")
          .font(.system(size: 38, weight: .semibold))
          .foregroundStyle(Color.accentColor)
        Text(AutofillStrings.text("freeOtpTitle", fallback: "2FA autofill requires PrivacyNotes Pro"))
          .font(.title3.weight(.semibold))
          .multilineTextAlignment(.center)
        Text(AutofillStrings.text("freeOtpBody", fallback: "Open PrivacyNotes to upgrade and fill 2FA codes automatically."))
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .multilineTextAlignment(.center)
        Spacer()
      }
      .padding(24)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(AutofillStrings.text("done", fallback: "Done"), action: onCancel)
        }
      }
    }
  }
}
