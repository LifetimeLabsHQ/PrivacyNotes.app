import Foundation
import XCTest
@testable import PhoneAutofillCore

final class FillUnlockSessionTests: XCTestCase {
  @MainActor
  func testUnlockOwnsTheKeyAcrossImmediateCompletionAndDropsStaleResults() async {
    let session = FillUnlockSession()
    let done = expectation(description: "current result only")
    let first = session.reset(ready: true)
    let stale = FillKeyBuffer(Data(repeating: 1, count: 32))
    let running = expectation(description: "first worker started")
    let release = DispatchSemaphore(value: 0)
    session.run(first, secret: false, work: {
      running.fulfill()
      _ = release.wait(timeout: .now() + 2)
      return .init(key: stale, logins: [], canAddLogin: true)
    },
      cleanup: {}) { _ in XCTFail("superseded result") }
    await fulfillment(of: [running], timeout: 2)
    let current = session.reset(ready: true)
    release.signal()
    let key = FillKeyBuffer(Data(repeating: 2, count: 32))
    session.run(current, secret: false, work: { .init(key: key, logins: [], canAddLogin: true) },
      cleanup: {}) { result in
      guard case .success(let unlocked) = result else { return XCTFail() }
      XCTAssertTrue(stale.bytes.allSatisfy { $0 == 0 })
      XCTAssertEqual(unlocked.key?.bytes.first, 2)
      unlocked.key?.clear()
      XCTAssertTrue(key.bytes.allSatisfy { $0 == 0 })
      done.fulfill()
    }
    await fulfillment(of: [done], timeout: 2)
  }

  @MainActor
  func testLockoutWaitsForIdentityRemovalEvenWhenCanceled() async {
    for action in ["wait", "cancel", "resetThenCancel"] {
      let cancel = action != "wait"
      let session = FillUnlockSession()
      let ticket = session.reset(ready: true)
      let started = expectation(description: "removal started")
      let done = expectation(description: "after removal")
      let gate = AsyncStream<Void>.makeStream()
      var removed = false
      session.run(ticket, secret: true, work: { throw FillCryptoError.lockedOut }, cleanup: {
        started.fulfill()
        for await _ in gate.stream { break }
        removed = true
      }) { result in
        guard case .failure(FillCryptoError.lockedOut) = result else { return XCTFail() }
        XCTAssertTrue(removed && !cancel)
        done.fulfill()
      }
      session.run(ticket, secret: false, work: { XCTFail("overlapping unlock"); throw FillKeychainError.cancelled },
        cleanup: {}) { _ in XCTFail("second outcome") }
      await fulfillment(of: [started], timeout: 2)
      if action == "resetThenCancel" { session.reset(ready: true) }
      if cancel { session.cancel { XCTAssertTrue(removed); done.fulfill() } }
      gate.continuation.finish()
      await fulfillment(of: [done], timeout: 2)
    }
  }

  @MainActor
  func testScreenResetWaitsForLockoutCleanup() async {
    let session = FillUnlockSession()
    let gate = AsyncStream<Void>.makeStream()
    let started = expectation(description: "removing identities")
    let done = expectation(description: "next screen")
    let removed = DispatchSemaphore(value: 0)
    session.run(session.reset(ready: true), secret: true, work: { throw FillCryptoError.lockedOut }, cleanup: {
      started.fulfill()
      for await _ in gate.stream { break }
      removed.signal()
    }) { _ in XCTFail("stale screen") }
    await fulfillment(of: [started], timeout: 2)
    let superseded = session.reset(ready: true)
    session.run(superseded, secret: true, work: {
      XCTFail("superseded PIN worker started")
      throw FillKeychainError.cancelled
    }, cleanup: {}) { _ in XCTFail("superseded outcome") }
    let next = session.reset(ready: true)
    let early = expectation(description: "unlock during removal")
    early.isInverted = true
    session.run(next, secret: false, work: {
      if removed.wait(timeout: .now()) != .success { early.fulfill() }
      return .init(key: nil, logins: [], canAddLogin: false)
    }, cleanup: {}) { _ in
      done.fulfill()
    }
    await fulfillment(of: [early], timeout: 0.1)
    gate.continuation.finish()
    await fulfillment(of: [done], timeout: 2)
  }

  @MainActor
  func testResetLockoutPresentationAndDismissalWaitForRemoval() async {
    for cancel in [false, true] {
      let session = FillUnlockSession()
      let gate = AsyncStream<Void>.makeStream()
      let started = expectation(description: "removing identities")
      let done = expectation(description: "lockout or dismissal")
      var removed = false
      session.run(session.reset(ready: true), secret: true, work: { throw FillCryptoError.lockedOut }, cleanup: {
        started.fulfill()
        for await _ in gate.stream { break }
        removed = true
      }) { _ in XCTFail("stale lockout") }
      await fulfillment(of: [started], timeout: 2)
      let queued = session.reset(ready: true)
      session.run(queued, secret: false, work: {
        XCTFail("stale biometric worker started")
        throw FillKeychainError.cancelled
      }, cleanup: {}) { _ in XCTFail("stale biometric result") }
      session.reset()
      session.afterCleanup {
        XCTAssertTrue(removed)
        XCTAssertFalse(cancel)
        if !cancel { done.fulfill() }
      }
      if cancel { session.cancel { XCTAssertTrue(removed); done.fulfill() } }
      gate.continuation.finish()
      await fulfillment(of: [done], timeout: 2)
    }
  }
}
