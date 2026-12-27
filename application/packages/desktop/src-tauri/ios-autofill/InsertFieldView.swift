import SwiftUI

enum VaultFilter: CaseIterable {
  case all, logins, cards, identities

  var title: String {
    switch self {
    case .all: AutofillStrings.text("filterAll", fallback: "All")
    case .logins: AutofillStrings.text("filterLogins", fallback: "Logins")
    case .cards: AutofillStrings.text("filterCards", fallback: "Cards")
    case .identities: AutofillStrings.text("filterIdentities", fallback: "Identities")
    }
  }
}

struct InsertFieldView: View {
  let logins: [FillLoginEntry]
  let onInsert: (String) -> Void
  let onCancel: () -> Void
  @Environment(FillVaultSession.self) private var vault
  @Environment(\.colorScheme) private var scheme
  @State private var filter = VaultFilter.cards
  @State private var query = ""

  var body: some View {
    NavigationStack {
      List {
        if filter == .logins {
          let results = query.isEmpty ? SiteMatcher.sortedForDisplay(logins) : SiteMatcher.searchLogins(logins, query: query)
          if results.isEmpty {
            ContentUnavailableView(AutofillStrings.text("noMatches", fallback: "No matching logins"), systemImage: "key")
          }
          ForEach(results, id: \.item) { entry in
            NavigationLink {
              ItemDetailView(original: entry, isPro: vault.isPro, insert: onInsert)
            } label: {
              VStack(alignment: .leading) {
                Text(entry.name.isEmpty ? entry.website : entry.name).font(.headline)
                Text(entry.username).font(.subheadline).foregroundStyle(Color(scheme.vault.textSoft))
              }
            }
          }.listRowBackground(Color(scheme.vault.surface2))
        } else {
          VaultSections(vault: vault, filter: filter, query: query, insert: onInsert)
        }
      }
      .safeAreaInset(edge: .top, spacing: 0) {
        VStack(alignment: .leading, spacing: 10) {
          PnChips(options: [.cards, .identities, .logins], selection: $filter) { $0.title }
          Text(AutofillStrings.text("insertTextHint", fallback: "Tap any field to insert it into the active text box."))
            .font(.footnote).foregroundStyle(Color(scheme.vault.textSoft))
        }.padding().background(Color(scheme.vault.surface0))
      }
      .pnSurface(scheme.vault)
      .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always))
      .navigationTitle(AutofillStrings.text("insertTextTitle", fallback: "Insert from PrivacyNotes"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(AutofillStrings.text("cancel", fallback: "Cancel"), action: onCancel)
        }
      }
      .onAppear {
        if vault.cards.isEmpty && filter == .cards { filter = vault.identities.isEmpty ? .logins : .identities }
      }
    }
  }
}

struct VaultSections: View {
  let vault: FillVaultSession
  let filter: VaultFilter
  let query: String
  var insert: ((String) -> Void)?
  @Environment(\.colorScheme) private var scheme

  private func matches(_ values: String...) -> Bool {
    let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return search.isEmpty || values.contains { $0.localizedCaseInsensitiveContains(search) }
  }

  var body: some View {
    if filter == .cards || filter == .all {
      let cards = vault.cards.filter { matches($0.name, $0.holder, $0.network, String($0.number.suffix(4))) }
      if !cards.isEmpty {
        Section(VaultFilter.cards.title) {
          ForEach(cards, id: \.item) { card in
            NavigationLink {
              VaultRecordView(record: .card(card), insert: insert)
            } label: {
              Label {
                VStack(alignment: .leading, spacing: 4) {
                  Text(card.name.isEmpty ? card.network : card.name).font(.headline)
                  Text("\(card.network)  •••• \(card.number.suffix(4))").font(.subheadline.monospacedDigit())
                    .foregroundStyle(Color(scheme.vault.textSoft))
                }
              } icon: { Image(systemName: "creditcard") }
            }
          }
        }.listRowBackground(Color(scheme.vault.surface2))
      } else if filter == .cards {
        ContentUnavailableView(AutofillStrings.text("noCards", fallback: "No cards saved"), systemImage: "creditcard")
      }
    }
    if filter == .identities || filter == .all {
      let identities = vault.identities.filter { matches($0.name, $0.firstName, $0.lastName, $0.email, $0.company, $0.username) }
      if !identities.isEmpty {
        Section(VaultFilter.identities.title) {
          ForEach(identities, id: \.item) { identity in
            NavigationLink {
              VaultRecordView(record: .identity(identity), insert: insert)
            } label: {
              Label {
                VStack(alignment: .leading, spacing: 4) {
                  Text(identity.name.isEmpty ? identity.fullName : identity.name).font(.headline)
                  Text(identity.email).font(.subheadline).foregroundStyle(Color(scheme.vault.textSoft))
                }
              } icon: { Image(systemName: "person.text.rectangle") }
            }
          }
        }.listRowBackground(Color(scheme.vault.surface2))
      } else if filter == .identities {
        ContentUnavailableView(AutofillStrings.text("noIdentities", fallback: "No identities saved"), systemImage: "person.text.rectangle")
      }
    }
  }
}

private extension FillIdentityEntry {
  var fullName: String {
    [title, firstName, middleName, lastName, suffix].filter { !$0.isEmpty }.joined(separator: " ")
  }
}

private struct VaultRecordView: View {
  enum Record {
    case card(FillCardEntry)
    case identity(FillIdentityEntry)
  }
  let record: Record
  let insert: ((String) -> Void)?
  @Environment(\.colorScheme) private var scheme
  @State private var message: String?
  @State private var showNumber = false

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        switch record {
        case .card(let card):
          cardDetail(card)
          VaultExtras(fields: card.fields, notes: card.notes, inserting: insert != nil, select: select)
        case .identity(let identity):
          identityDetail(identity)
          VaultExtras(fields: identity.fields, notes: identity.notes, inserting: insert != nil, select: select)
        }
      }.padding()
    }
    .navigationBarTitleDisplayMode(.inline)
    .pnSurface(scheme.vault).pnFeedback($message)
  }

  private func select(_ value: String) {
    if let insert { insert(value) } else { message = pnCopy(value) }
  }

  private func field(_ key: String, _ fallback: String, _ value: String, hidden: Bool = false) -> some View {
    VaultField(label: AutofillStrings.text(key, fallback: fallback), value: value, hidden: hidden,
               inserting: insert != nil, select: select)
  }

  @ViewBuilder private func cardDetail(_ card: FillCardEntry) -> some View {
    let expiry = [card.expMonth, card.expYear].filter { !$0.isEmpty }.joined(separator: "/")
    VStack(alignment: .leading, spacing: 20) {
      HStack {
        Label(card.name, systemImage: "creditcard.fill").font(.headline)
        Spacer()
        Text(card.network).font(.subheadline.bold())
      }
      HStack {
        Button { select(card.number) } label: {
          Text(showNumber ? card.number : "•••• •••• •••• \(card.number.suffix(4))")
            .font(.title3.monospaced()).lineLimit(1).minimumScaleFactor(0.6)
        }.accessibilityLabel(AutofillStrings.text("cardNumberLabel", fallback: "Card number"))
        Spacer()
        PnReveal(revealed: $showNumber)
      }
      HStack {
        Button(card.holder) { select(card.holder) }
        Spacer()
        Button(expiry) { select(expiry) }
      }.font(.subheadline.weight(.medium))
    }.padding(20).foregroundStyle(.white).tint(.white)
      .background(Color(scheme.vault.accentFill).gradient, in: RoundedRectangle(cornerRadius: 20))
      .privacySensitive()
    VStack(spacing: 12) {
      field("cardHolderLabel", "Cardholder", card.holder)
      field("cardExpiryLabel", "Expiry", expiry)
      field("cardCvvLabel", "Security code", card.cvv, hidden: true)
      field("cardBillingZipLabel", "Billing ZIP", card.billingZip ?? "")
    }.pnCard(scheme.vault)
  }

  @ViewBuilder private func identityDetail(_ person: FillIdentityEntry) -> some View {
    let address = [person.address1, person.address2, person.address3, person.city, person.state,
                   person.postalCode, person.country].filter { !$0.isEmpty }.joined(separator: ", ")
    Label(person.name, systemImage: "person.text.rectangle").font(.title2.bold())
    VStack(spacing: 12) {
      field("fieldName", "Name", person.fullName)
      field("usernameLabel", "Username / email", person.username)
      field("identityEmailLabel", "Email", person.email)
      field("identityPhoneLabel", "Phone", person.phone)
      field("identityAddressLabel", "Address", address)
      field("identityCompanyLabel", "Company", person.company)
      field("identityJobTitleLabel", "Job title", person.jobTitle)
    }.pnCard(scheme.vault)
    VStack(spacing: 12) {
      field("identityBirthDateLabel", "Birth date", person.birthDate)
      field("identitySsnLabel", "SSN", person.ssn, hidden: true)
      field("identityPassportLabel", "Passport", person.passportNumber, hidden: true)
      field("identityLicenseLabel", "License", person.licenseNumber, hidden: true)
      field("cardExpiryLabel", "Expiry", person.expires ?? "")
    }.pnCard(scheme.vault)
  }
}
