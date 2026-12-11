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
    passkeys: [FillSitePasskey]? = nil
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
  }
}

public struct FillCopyPayload: Codable, Equatable, Sendable {
  public let v: Int
  public let account: String
  public let updatedAt: Int64
  public let items: [FillLoginEntry]

  public init(v: Int = 1, account: String, updatedAt: Int64, items: [FillLoginEntry]) {
    self.v = v
    self.account = account
    self.updatedAt = updatedAt
    self.items = items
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
