import Foundation

// The worker and main queue can share this reference, but must never retain
// separate Data values when a synchronous completion wipes the key.
final class FillKeyBuffer {
  private(set) var bytes: Data

  init(_ bytes: Data) { self.bytes = bytes }
  func clear() { FillCrypto.zeroize(&bytes) }
  deinit { clear() }
}

@MainActor
final class FillUnlockSession {
  struct Unlocked {
    let key: FillKeyBuffer?
    let logins: [FillLoginEntry]
    let canAddLogin: Bool
  }

  private let queue = DispatchQueue(label: "app.privacynotes.fill.unlock", qos: .userInitiated)
  private(set) var generation = 0
  private var ready = false
  private var tail: Task<Void, Never>?
  private var secretInFlight = false
  private var pendingAction: (() -> Void)?

  @discardableResult
  func reset(ready: Bool = false) -> Int {
    generation &+= 1
    self.ready = ready
    pendingAction = nil
    return generation
  }

  func cancel(_ dismiss: @escaping () -> Void) {
    reset()
    afterCleanup(dismiss)
  }

  // A new screen can see the lockout on disk before QuickType finishes.
  // Keep both presentation and dismissal behind that removal (PhoneAutofillCoreTests).
  func afterCleanup(_ action: @escaping () -> Void) {
    if secretInFlight { pendingAction = action } else { action() }
  }

  func run(
    _ ticket: Int, secret: Bool, work: @escaping () throws -> Unlocked,
    cleanup: @escaping @MainActor () async -> Void,
    completion: @escaping @MainActor (Result<Unlocked, Error>) -> Void
  ) {
    guard ready, ticket == generation else { return }
    ready = false
    // A new screen can arrive while Apple is still clearing the old identities.
    // Keep that async step in the same order as the worker (PhoneAutofillCoreTests).
    let previous = tail
    tail = Task {
      await previous?.value
      guard ticket == generation else { return }
      secretInFlight = secret
      let result: Result<Unlocked, Error> = await withCheckedContinuation { continuation in
        queue.async { continuation.resume(returning: Result(catching: work)) }
      }
      if case .failure(FillCryptoError.lockedOut) = result { await cleanup() }
      secretInFlight = false
      if ticket != generation || pendingAction != nil {
        if case .success(let unlocked) = result { unlocked.key?.clear() }
        let action = pendingAction
        pendingAction = nil
        action?()
        return
      }
      completion(result)
    }
  }
}
