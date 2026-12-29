import Foundation

public enum FillCryptoError: Error, Equatable {
  case invalidAccount
  case invalidKeyLength
  case invalidNonceLength
  case invalidEnvelope
  case payloadTooLarge
  case tooManyItems
  case decryptFailed
  case lockedOut
  case wrongSecret(remaining: Int)
  case secretWrapMissing
  case inboxKeyMissing
  case lowOrderPeerKey
  case invalidEncoding
  case ioError(String)
}

public struct FillSitePasskey: Codable, Equatable, Sendable {
  public let v: Int
  public let credentialId: String
  public let rpId: String
  public let userHandle: String
  public let userName: String
  public let displayName: String
  public let key: String
  public let prfSecret: String
  public let created: String

  public init(
    v: Int = 1,
    credentialId: String,
    rpId: String,
    userHandle: String,
    userName: String,
    displayName: String,
    key: String,
    prfSecret: String,
    created: String
  ) {
    self.v = v
    self.credentialId = credentialId
    self.rpId = rpId
    self.userHandle = userHandle
    self.userName = userName
    self.displayName = displayName
    self.key = key
    self.prfSecret = prfSecret
    self.created = created
  }
}

public struct FillCustomField: Codable, Equatable, Sendable {
  public var type: String
  public var label: String
  public var value: String
}

public struct FillCardEntry: Codable, Equatable, Sendable {
  public let v: Int
  public let kind: String
  public let item: String
  public let name: String
  public let pinned: Bool
  public let holder: String
  public let number: String
  public let expMonth: String
  public let expYear: String
  public let cvv: String
  public let network: String
  public let billingZip: String?
  public let extrasV: Int?
  public let notes: String?
  public let notesOmitted: Bool?
  public let fields: [FillCustomField]?
  public let fieldsOmitted: Bool?
}

public struct FillIdentityEntry: Codable, Equatable, Sendable {
  public let v: Int
  public let kind: String
  public let item: String
  public let name: String
  public let pinned: Bool
  public let title: String
  public let firstName: String
  public let middleName: String
  public let lastName: String
  public let suffix: String
  public let birthDate: String
  public let username: String
  public let company: String
  public let jobTitle: String
  public let ssn: String
  public let passportNumber: String
  public let licenseNumber: String
  public let email: String
  public let phone: String
  public let address1: String
  public let address2: String
  public let address3: String
  public let city: String
  public let state: String
  public let postalCode: String
  public let country: String
  public let expires: String?
  public let extrasV: Int?
  public let notes: String?
  public let notesOmitted: Bool?
  public let fields: [FillCustomField]?
  public let fieldsOmitted: Bool?
}

public struct FillAliasConfig: Codable, Equatable, Sendable {
  public var style: String
  public var email: String
  public var domain: String
  public var useSite: Bool
  public var random: Bool
}

public struct FillSpace: Codable, Hashable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public let shared: Bool

  var valid: Bool {
    guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
    if shared { return id.hasPrefix("shared:") && UUID(uuidString: String(id.dropFirst("shared:".count))) != nil }
    return ["personal", "work", "s1", "s2", "s3", "s4"].contains(id)
  }
}

public struct FillLoginEntry: Codable, Equatable, Sendable {
  public let v: Int
  public let kind: String
  public let item: String
  public let name: String
  public let pinned: Bool
  public let username: String
  public let password: String
  public let totp: String
  public let urls: [String]
  public let passkeys: [FillSitePasskey]?
  public let extrasV: Int?
  public let notes: String?
  public let notesOmitted: Bool?
  public let fields: [FillCustomField]?
  public let fieldsOmitted: Bool?
  public let signIn: String?
  public let expires: String?
  public let spaceId: String?
  public let moveRestricted: Bool?

  public init(
    v: Int = 2,
    kind: String = "login",
    item: String,
    name: String,
    pinned: Bool,
    username: String,
    password: String,
    totp: String,
    urls: [String],
    passkeys: [FillSitePasskey]? = nil,
    extrasV: Int? = nil,
    notes: String? = nil,
    notesOmitted: Bool? = nil,
    fields: [FillCustomField]? = nil,
    fieldsOmitted: Bool? = nil,
    signIn: String? = nil,
    expires: String? = nil,
    spaceId: String? = nil,
    moveRestricted: Bool? = nil
  ) {
    self.v = v
    self.kind = kind
    self.item = item
    self.name = name
    self.pinned = pinned
    self.username = username
    self.password = password
    self.totp = totp
    self.urls = urls
    self.passkeys = passkeys
    self.extrasV = extrasV
    self.notes = notes
    self.notesOmitted = notesOmitted
    self.fields = fields
    self.fieldsOmitted = fieldsOmitted
    self.signIn = signIn
    self.expires = expires
    self.spaceId = spaceId
    self.moveRestricted = moveRestricted
  }
}

public struct FillCopyPayload: Codable, Equatable, Sendable {
  public let v: Int
  public let account: String
  public let updatedAt: Int64
  public let items: [FillLoginEntry]
  public let spaces: [FillSpace]?
  public let cards: [FillCardEntry]?
  public let identities: [FillIdentityEntry]?
  public let aliasConfig: FillAliasConfig?

  public init(
    v: Int = 1, account: String, updatedAt: Int64, items: [FillLoginEntry],
    cards: [FillCardEntry]? = nil,
    identities: [FillIdentityEntry]? = nil,
    aliasConfig: FillAliasConfig? = nil,
    spaces: [FillSpace]? = nil
  ) {
    self.v = v
    self.account = account
    self.updatedAt = updatedAt
    self.items = items
    self.cards = cards
    self.identities = identities
    self.aliasConfig = aliasConfig
    self.spaces = spaces
  }
}

public struct FillMeta: Codable, Equatable, Sendable {
  public let v: Int
  public var account: String?
  public var updatedAt: Int64?
  public var itemCount: Int?
  public var secretKind: String?
  public var biometricEnabled: Bool?
  public var quickTypeEnabled: Bool?
  public var isPro: Bool?
  public var wipedByLockout: Bool?
  public var suspendedByPhraseChange: Bool?

  public init(
    v: Int = 1,
    account: String? = nil,
    updatedAt: Int64? = nil,
    itemCount: Int? = nil,
    secretKind: String? = nil,
    biometricEnabled: Bool? = nil,
    quickTypeEnabled: Bool? = nil,
    isPro: Bool? = nil,
    wipedByLockout: Bool? = nil,
    suspendedByPhraseChange: Bool? = nil
  ) {
    self.v = v
    self.account = account
    self.updatedAt = updatedAt
    self.itemCount = itemCount
    self.secretKind = secretKind
    self.biometricEnabled = biometricEnabled
    self.quickTypeEnabled = quickTypeEnabled
    self.isPro = isPro
    self.wipedByLockout = wipedByLockout
    self.suspendedByPhraseChange = suspendedByPhraseChange
  }
}

public struct AppWrapEnvelope: Codable, Equatable, Sendable {
  public let v: Int
  public let account: String
  public let keyEpoch: Int
  public let hkdfSalt: String
  public let peerPub: String?
  public let nonce: String
  public let ct: String

  public init(
    v: Int = 1,
    account: String,
    keyEpoch: Int,
    hkdfSalt: String,
    peerPub: String? = nil,
    nonce: String,
    ct: String
  ) {
    self.v = v
    self.account = account
    self.keyEpoch = keyEpoch
    self.hkdfSalt = hkdfSalt
    self.peerPub = peerPub
    self.nonce = nonce
    self.ct = ct
  }
}

public struct SecretWrapEnvelope: Codable, Equatable, Sendable {
  public let v: Int
  public let account: String
  public let secretKind: String
  public let iterations: Int
  public let pbkdf2Salt: String
  public let hkdfSalt: String
  public let peerPub: String?
  public let nonce: String
  public let ct: String

  public init(
    v: Int = 1,
    account: String,
    secretKind: String,
    iterations: Int,
    pbkdf2Salt: String,
    hkdfSalt: String,
    peerPub: String? = nil,
    nonce: String,
    ct: String
  ) {
    self.v = v
    self.account = account
    self.secretKind = secretKind
    self.iterations = iterations
    self.pbkdf2Salt = pbkdf2Salt
    self.hkdfSalt = hkdfSalt
    self.peerPub = peerPub
    self.nonce = nonce
    self.ct = ct
  }
}

public struct OutboxFile: Codable, Equatable, Sendable {
  public let v: Int
  public let id: String
  public let kind: String
  public let payload: String

  public init(v: Int = 1, id: String, kind: String, payload: String) {
    self.v = v
    self.id = id
    self.kind = kind
    self.payload = payload
  }
}

extension FillLoginEntry {
  var effectiveSpaceId: String { spaceId ?? "personal" }

  // A queued move retains its source item ID until the app assigns a new one.
  var involvesSharedSpace: Bool { item.hasPrefix("shared:") || effectiveSpaceId.hasPrefix("shared:") }

  var canEditLogin: Bool {
    if !involvesSharedSpace { return UUID(uuidString: item) != nil }
    let prefix = effectiveSpaceId + ":"
    return item.hasPrefix(prefix) && UUID(uuidString: String(item.dropFirst(prefix.count))) != nil
  }

  static func defaultUpdateTarget(_ matches: [FillLoginEntry], username: String) -> String? {
    let candidates = matches.filter { username.isEmpty || $0.username.caseInsensitiveCompare(username) == .orderedSame }
    guard candidates.count == 1, let target = candidates.first, !target.involvesSharedSpace else { return nil }
    return target.item
  }

  func allowsDestination(_ space: FillSpace) -> Bool {
    space.id == effectiveSpaceId || (!space.shared && !involvesSharedSpace) ||
      (moveRestricted != true && passkeys?.isEmpty != false && !(space.shared && involvesSharedSpace))
  }

  func routeEdit(_ payload: inout [String: Any], to destination: FillSpace?) throws {
    if involvesSharedSpace {
      guard canEditLogin else { throw FillCryptoError.invalidEnvelope }
      payload["sourceSpaceId"] = effectiveSpaceId
    }
    if let destination, destination.id != effectiveSpaceId {
      guard destination.valid, allowsDestination(destination) else { throw FillCryptoError.invalidEnvelope }
      payload["spaceId"] = destination.id
    }
  }

  var website: String {
    urls.first { $0.lowercased().hasPrefix("https://") || $0.lowercased().hasPrefix("http://") } ?? ""
  }

  func replacing(name: String? = nil, username: String? = nil, password: String? = nil,
                 urls: [String]? = nil, passkeys: [FillSitePasskey]? = nil,
                 notes: String? = nil, fields: [FillCustomField]? = nil, spaceId: String? = nil) -> FillLoginEntry {
    FillLoginEntry(v: v, kind: kind, item: item, name: name ?? self.name, pinned: pinned,
                   username: username ?? self.username, password: password ?? self.password,
                   totp: totp, urls: urls ?? self.urls, passkeys: passkeys ?? self.passkeys,
                   extrasV: extrasV, notes: notes ?? self.notes, notesOmitted: notesOmitted,
                   fields: fields ?? self.fields, fieldsOmitted: fieldsOmitted, signIn: signIn, expires: expires,
                   spaceId: spaceId ?? self.spaceId, moveRestricted: moveRestricted)
  }
}

struct FillLoginDraft: Equatable {
  var destination: FillSpace?
  var name: String
  var url: String
  var username: String
  var password: String
  var notes: String
  var fields: [FillCustomField]
  let canEditNotes: Bool
  let canEditFields: Bool

  init(_ entry: FillLoginEntry? = nil) {
    name = entry?.name ?? ""
    url = entry?.website ?? ""
    username = entry?.username ?? ""
    password = entry?.password ?? ""
    notes = entry?.notes ?? ""
    fields = entry?.fields ?? []
    canEditNotes = entry == nil || (entry?.extrasV == 1 && entry?.notesOmitted != true)
    canEditFields = entry == nil || (entry?.extrasV == 1 && entry?.fieldsOmitted != true)
  }

  // Match parseInboxLogin and parseInboxLoginEdit before committing to an offline queue.
  static let maxFields = 50
  var valid: Bool {
    name.utf16.count <= 1000 && username.utf16.count <= 1000 && url.utf16.count <= 4096 &&
      !password.isEmpty && password.utf16.count <= 1000 && notes.utf16.count <= 10_000 &&
      fields.count <= Self.maxFields && fields.allSatisfy {
        ["text", "hidden", "question"].contains($0.type) && $0.label.utf16.count <= 200 &&
          $0.value.utf16.count <= 4000 && ($0.value.isEmpty || $0.label.contains { !$0.isWhitespace })
      }
  }

  var fieldObjects: [[String: String]] {
    fields.map { ["type": $0.type, "label": $0.label, "value": $0.value] }
  }

  func edit(_ target: FillLoginEntry, rowId: String, sequence: Int64) throws
    -> (payload: [String: Any], entry: FillLoginEntry) {
    let original = FillLoginDraft(target)
    guard valid else { throw FillCryptoError.invalidEnvelope }
    var set: [String: String] = [:]
    if name != target.name { set["name"] = name }
    if username != target.username { set["username"] = username }
    if !password.utf8.elementsEqual(target.password.utf8) { set["password"] = password }
    var urls = target.urls
    if url != original.url {
      set["url"] = url
      if let i = urls.firstIndex(of: original.url) { urls.remove(at: i) }
      if !url.isEmpty { urls.insert(url, at: 0) }
    }
    if original.canEditNotes && notes != original.notes { set["notes"] = notes }
    let replaceFields = original.canEditFields && fields != original.fields
    var payload: [String: Any] = [
      "v": 1, "id": rowId, "item": target.item, "queuedAt": sequence, "set": set,
      "base": ["name": target.name, "username": target.username, "url": original.url],
      "addPasskeys": [] as [Any],
    ]
    if replaceFields { payload["setFields"] = fieldObjects }
    try target.routeEdit(&payload, to: destination)
    guard !set.isEmpty || replaceFields || payload["spaceId"] != nil else { throw FillCryptoError.invalidEnvelope }
    return (payload, target.replacing(name: name, username: username, password: password, urls: urls,
                                      notes: set["notes"], fields: replaceFields ? fields : nil,
                                      spaceId: destination?.id))
  }
}
