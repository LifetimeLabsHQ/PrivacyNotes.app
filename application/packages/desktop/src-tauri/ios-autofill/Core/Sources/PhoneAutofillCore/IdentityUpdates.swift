import AuthenticationServices
import Foundation

/// The plugin submits on its store queue. Chaining tasks keeps Apple writes ordered
/// even across suspension points. PhoneAutofillCoreTests covers a clear during a write.
public final class IdentityUpdates {
  public typealias Current = (() -> Bool) -> Bool
  private let queue: DispatchQueue
  private var generation: UInt64 = 0
  private var tail: Task<Void, Never>?

  public init(queue: DispatchQueue) { self.queue = queue }

  public static func remove(
    ifCurrent current: () -> Bool = { true }, _ operation: () async throws -> Void
  ) async throws {
    guard current() else { return }
    do {
      try await operation()
    } catch let error as ASCredentialIdentityStoreError where error.code == .storeDisabled {
      // The system cannot offer suggestions while the store is disabled.
      return
    }
  }

  public func enqueue(_ operation: @escaping (Current) async -> Void) {
    dispatchPrecondition(condition: .onQueue(queue))
    generation += 1
    let ticket = generation
    let previous = tail
    tail = Task {
      await previous?.value
      await operation { hasWrap in
        self.queue.sync { ticket == self.generation && hasWrap() }
      }
    }
  }
}
