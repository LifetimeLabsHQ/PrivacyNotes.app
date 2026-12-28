import CryptoKit
import Foundation
import Network
import SwiftRs
import Tauri
import UIKit
import UniformTypeIdentifiers
import WebKit

struct PlaceArgs: Decodable {
  let stagingPath: String
  let name: String
}

struct RefArgs: Decodable {
  let ref: String
}

/// A failure with the code the Rust side reads.
struct Failure: Error {
  let code: String
}

/// The backup folder on iOS.
///
/// The person picks a folder with the system picker. The app keeps bookmark
/// data for it and nothing else: it can reach that folder and no other place
/// outside its own container. Each use resolves the bookmark (and stores a
/// fresh one when the system says it went stale), opens the security scope,
/// and goes through NSFileCoordinator, so a provider such as iCloud Drive
/// sees the write. A backup is copied from the staging file in the app's
/// cache directory and then read back, so the Rust side (src/backup_dest.rs)
/// can compare what is stored with what it staged.
///
/// Reached from Rust only; the web view holds no permission for this plugin.
/// Rejections carry one code: `no-destination`, `bad-name`, `gone`,
/// `denied`, `occupied`, `full` or `io`.
class BackupFolderPlugin: Plugin, UIDocumentPickerDelegate {
  private struct Destination: Codable {
    let bookmark: Data
    let label: String
  }

  private static let bookmarkKey = "backup-folder.bookmark"
  private static let labelKey = "backup-folder.label"

  private let queue = DispatchQueue(label: "app.privacynotes.backupfolder")
  private let monitor = NWPathMonitor()
  private let file = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("backup-folder.plist")
  // Only the folder queue reads the generation. UIKit owns pending on main.
  private var generation = 0
  private var pending: (picker: UIDocumentPickerViewController, invoke: Invoke, generation: Int)?

  override init() {
    super.init()
    // `currentPath` is only kept current while the monitor runs.
    monitor.start(queue: DispatchQueue(label: "app.privacynotes.backupfolder.network"))
    // Retire the backed-up keys even if the person never opens backup settings.
    queue.async {
      if UserDefaults.standard.data(forKey: Self.bookmarkKey) != nil {
        _ = try? self.stored()
      } else if UserDefaults.standard.string(forKey: Self.labelKey) != nil {
        self.clearLegacy()
      }
    }
  }

  private func clearLegacy() {
    UserDefaults.standard.removeObject(forKey: Self.bookmarkKey)
    UserDefaults.standard.removeObject(forKey: Self.labelKey)
  }

  private func save(_ destination: Destination) throws {
    var directory = file.deletingLastPathComponent()
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    var excluded = URLResourceValues()
    excluded.isExcludedFromBackup = true
    try directory.setResourceValues(excluded)
    var temp = directory.appendingPathComponent(".backup-folder-\(UUID().uuidString)")
    try PropertyListEncoder().encode(destination).write(to: temp, options: [.withoutOverwriting, .completeFileProtection])
    defer { try? FileManager.default.removeItem(at: temp) }
    try temp.setResourceValues(excluded)
    if rename(temp.path, file.path) != 0 { throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno)) }
    clearLegacy()
  }

  private func stored() throws -> Destination? {
    let legacy = UserDefaults.standard.data(forKey: Self.bookmarkKey)
    let destination: Destination
    do {
      destination = try PropertyListDecoder().decode(Destination.self, from: Data(contentsOf: file))
    } catch CocoaError.fileReadNoSuchFile, CocoaError.fileNoSuchFile {
      guard let legacy else { return nil }
      destination = Destination(bookmark: legacy, label: UserDefaults.standard.string(forKey: Self.labelKey) ?? "")
    }
    // An interrupted migration can leave both copies. The atomic file wins.
    if legacy != nil { try save(destination) }
    return destination
  }

  @objc public func pick(_ invoke: Invoke) {
    queue.async {
      let ticket = self.generation
      DispatchQueue.main.async {
        guard self.pending == nil, let presenter = sheetPresenter(self.manager),
          presenter.viewIfLoaded?.window != nil, !presenter.isBeingDismissed,
          presenter.presentedViewController == nil
        else {
          invoke.reject("No view to present from", code: "io")
          return
        }
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
        picker.delegate = self
        picker.allowsMultipleSelection = false
        self.pending = (picker, invoke, ticket)
        presenter.present(picker, animated: true)
        // UIKit can decline presentation without calling either delegate.
        DispatchQueue.main.async {
          guard self.pending?.picker === picker, picker.presentingViewController == nil else { return }
          self.pending = nil
          picker.delegate = nil
          invoke.reject("No view to present from", code: "io")
        }
      }
    }
  }

  public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    guard let pick = pending, pick.picker === controller else { return }
    guard let url = urls.first else {
      documentPickerWasCancelled(controller)
      return
    }
    pending = nil
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    guard let bookmark = try? url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
    else {
      pick.invoke.reject("The folder cannot be kept", code: "denied")
      return
    }
    let (invoke, ticket) = (pick.invoke, pick.generation)
    queue.async {
      guard ticket == self.generation else {
        invoke.resolve(["picked": false, "label": ""])
        return
      }
      do {
        try self.save(Destination(bookmark: bookmark, label: url.lastPathComponent))
        invoke.resolve(["picked": true, "label": url.lastPathComponent])
      } catch {
        invoke.reject("The folder cannot be kept", code: Self.code(of: error))
      }
    }
  }

  public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    guard let pick = pending, pick.picker === controller else { return }
    pending = nil
    pick.invoke.resolve(["picked": false, "label": ""])
  }

  @objc public func status(_ invoke: Invoke) {
    queue.async {
      do {
        guard let destination = try self.stored() else {
          invoke.resolve(["stored": false])
          return
        }
        let reachable = (try? self.withFolder(destination) { _ in true }) ?? false
        invoke.resolve(["stored": true, "label": destination.label, "reachable": reachable])
      } catch {
        invoke.reject("Not checked", code: Self.code(of: error))
      }
    }
  }

  @objc public func place(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PlaceArgs.self)
    queue.async {
      // A switch to another app must not cut the copy short.
      var task = UIBackgroundTaskIdentifier.invalid
      task = UIApplication.shared.beginBackgroundTask(withName: "backup-folder.place") {
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
      }
      defer {
        if task != .invalid {
          UIApplication.shared.endBackgroundTask(task)
        }
      }
      do {
        guard Self.validName(args.name) else { throw Failure(code: "bad-name") }
        // Only the staging file of src/backup_dest.rs is ever copied out.
        let source = URL(fileURLWithPath: args.stagingPath)
        let staging = source.resolvingSymlinksInPath()
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].resolvingSymlinksInPath()
        guard staging.path.hasPrefix(caches.path + "/"), try Self.isRegularFile(source) == true else { throw Failure(code: "io") }
        let stored: (Int, String) = try self.withFolder { folder in
          let target = folder.appendingPathComponent(args.name, isDirectory: false)
          try self.coordinate(writing: target, options: []) { actual in
            try FileManager.default.copyItem(at: staging, to: actual)
          }
          do {
            // What the folder holds now, not what was sent to it.
            return try self.hash(target)
          } catch {
            try? self.coordinate(writing: target, options: .forDeleting) { actual in
              try Self.unlinkBackup(actual)
            }
            throw error
          }
        }
        invoke.resolve([
          "ref": args.name,
          "name": args.name,
          "bytes": stored.0,
          "sha256": stored.1,
        ])
      } catch {
        invoke.reject("Not placed", code: Self.code(of: error))
      }
    }
  }

  @objc public func exists(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(RefArgs.self)
    queue.async {
      do {
        guard Self.validName(args.ref) else { throw Failure(code: "bad-name") }
        let found = try self.withFolder { folder in
          try Self.isRegularFile(folder.appendingPathComponent(args.ref, isDirectory: false))
        }
        invoke.resolve(["value": found == true])
      } catch {
        invoke.reject("Not checked", code: Self.code(of: error))
      }
    }
  }

  @objc public func delete(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(RefArgs.self)
    queue.async {
      do {
        guard Self.validName(args.ref) else { throw Failure(code: "bad-name") }
        let deleted: Bool = try self.withFolder { folder in
          let target = folder.appendingPathComponent(args.ref, isDirectory: false)
          switch try Self.isRegularFile(target) {
          case nil:
            return false
          case false?:
            // A link or a folder at that name is not a backup of ours.
            throw Failure(code: "denied")
          default:
            try self.coordinate(writing: target, options: .forDeleting) { actual in
              try Self.unlinkBackup(actual)
            }
            return true
          }
        }
        invoke.resolve(["value": deleted])
      } catch {
        invoke.reject("Not deleted", code: Self.code(of: error))
      }
    }
  }

  @objc public func clear(_ invoke: Invoke) {
    queue.async {
      self.generation += 1
      self.clearLegacy()
      let cleared = unlink(self.file.path) == 0 || errno == ENOENT
      DispatchQueue.main.async {
        if let picker = self.pending?.picker {
          picker.delegate = nil
          picker.dismiss(animated: false)
          self.documentPickerWasCancelled(picker)
        }
        if cleared { invoke.resolve() }
        else { invoke.reject("Not cleared", code: "io") }
      }
    }
  }

  @objc public func metered(_ invoke: Invoke) {
    invoke.resolve(["value": monitor.currentPath.isExpensive])
  }

  /// Runs `body` with the stored folder, inside its security scope.
  /// `no-destination` when nothing is stored, `gone` when the bookmark no
  /// longer resolves or the folder cannot be reached now.
  private func withFolder<T>(_ destination: Destination? = nil, _ body: (URL) throws -> T) throws -> T {
    guard let destination = try destination ?? stored() else {
      throw Failure(code: "no-destination")
    }
    let ticket = generation
    var stale = false
    guard
      let folder = try? URL(
        resolvingBookmarkData: destination.bookmark, options: [], relativeTo: nil, bookmarkDataIsStale: &stale)
    else {
      throw Failure(code: "gone")
    }
    // False for a folder that needs no scope; the reach check below decides.
    let scoped = folder.startAccessingSecurityScopedResource()
    defer { if scoped { folder.stopAccessingSecurityScopedResource() } }
    guard try Self.isDirectory(folder) else { throw Failure(code: "gone") }
    if stale,
      let fresh = try? folder.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil),
      ticket == generation
    {
      try? save(Destination(bookmark: fresh, label: destination.label))
    }
    return try body(folder)
  }

  private static func isDirectory(_ folder: URL) throws -> Bool {
    let attributes = try FileManager.default.attributesOfItem(atPath: folder.path)
    return (attributes[.type] as? FileAttributeType) == .typeDirectory
  }

  // A provider can move the item while coordination waits. Check the URL it
  // grants inside the accessor, including cleanup (iosBackupFolder.test.ts).
  private static func check(_ actual: URL, requested: URL, creating: Bool = false) throws {
    let folder = requested.deletingLastPathComponent()
    guard actual.lastPathComponent == requested.lastPathComponent, validName(actual.lastPathComponent),
      try isDirectory(folder),
      actual.deletingLastPathComponent().resolvingSymlinksInPath().path == folder.resolvingSymlinksInPath().path
    else { throw Failure(code: "denied") }
    switch try isRegularFile(actual) {
    case false?: throw Failure(code: "denied")
    case nil where !creating: throw Failure(code: "gone")
    default: break
    }
  }

  // unlink cannot recurse even if the file becomes a directory after the check.
  private static func unlinkBackup(_ url: URL) throws {
    if unlink(url.path) != 0 { throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno)) }
  }

  private func coordinate(
    writing url: URL, options: NSFileCoordinator.WritingOptions, _ body: (URL) throws -> Void
  ) throws {
    var coordination: NSError?
    var failure: Error?
    NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: url, options: options, error: &coordination) {
      actual in
      do {
        try Self.check(actual, requested: url, creating: !options.contains(.forDeleting))
        try body(actual)
      } catch {
        failure = error
      }
    }
    if let coordination = coordination { throw coordination }
    if let failure = failure { throw failure }
  }

  /// The size and SHA-256 (lower-case hex) of a file, read in pieces.
  private func hash(_ url: URL) throws -> (Int, String) {
    var coordination: NSError?
    var failure: Error?
    var result: (Int, String)?
    NSFileCoordinator(filePresenter: nil).coordinate(readingItemAt: url, options: [], error: &coordination) {
      actual in
      do {
        try Self.check(actual, requested: url)
        let handle = try FileHandle(forReadingFrom: actual)
        defer { try? handle.close() }
        var hasher = SHA256()
        var bytes = 0
        while let piece = try handle.read(upToCount: 1 << 20), !piece.isEmpty {
          hasher.update(data: piece)
          bytes += piece.count
        }
        result = (bytes, hasher.finalize().map { String(format: "%02x", $0) }.joined())
      } catch {
        failure = error
      }
    }
    if let coordination = coordination { throw coordination }
    if let failure = failure { throw failure }
    guard let result = result else { throw Failure(code: "io") }
    return result
  }

  /// nil when nothing is at the path; false for a link, a folder or
  /// anything else that is not a regular file. A link is not followed.
  private static func isRegularFile(_ url: URL) throws -> Bool? {
    do {
      let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
      return (attributes[.type] as? FileAttributeType) == .typeRegular
    } catch CocoaError.fileReadNoSuchFile, CocoaError.fileNoSuchFile {
      return nil
    }
  }

  /// The same check as `device_of` in src/backup_dest.rs:
  /// `privacynotes-backup-YYYY-MM-DD-HHmm-<device>.(pnbackupz|pnbackup)`.
  static func validName(_ name: String) -> Bool {
    let bytes = Array(name.utf8)
    let prefix = Array("privacynotes-backup-".utf8)
    guard bytes.starts(with: prefix) else { return false }
    var rest = Array(bytes.dropFirst(prefix.count))
    let endings = [Array(".pnbackupz".utf8), Array(".pnbackup".utf8)]
    guard let ending = endings.first(where: { rest.count >= $0.count && rest.suffix($0.count).elementsEqual($0) })
    else { return false }
    rest.removeLast(ending.count)
    let stamp = Array("0000-00-00-0000-".utf8)
    guard rest.count > stamp.count, rest.count <= stamp.count + 40 else { return false }
    let digits: ClosedRange<UInt8> = 0x30...0x39
    for (have, want) in zip(rest, stamp) {
      if want == 0x30 ? !digits.contains(have) : have != want { return false }
    }
    return rest.dropFirst(stamp.count).allSatisfy { digits.contains($0) || (0x61...0x7a).contains($0) || $0 == 0x2d }
  }

  private static func code(of error: Error) -> String {
    if let failure = error as? Failure { return failure.code }
    var next: NSError? = error as NSError
    while let current = next {
      if current.domain == NSPOSIXErrorDomain {
        switch Int32(current.code) {
        case EEXIST: return "occupied"
        case ENOSPC, EDQUOT: return "full"
        case EACCES, EPERM, EROFS: return "denied"
        case ENOENT, ENOTDIR: return "gone"
        default: break
        }
      }
      if current.domain == NSCocoaErrorDomain {
        switch current.code {
        case NSFileWriteFileExistsError: return "occupied"
        case NSFileWriteOutOfSpaceError: return "full"
        case NSFileReadNoPermissionError, NSFileWriteNoPermissionError, NSFileWriteVolumeReadOnlyError: return "denied"
        case NSFileNoSuchFileError, NSFileReadNoSuchFileError: return "gone"
        default: break
        }
      }
      next = current.userInfo[NSUnderlyingErrorKey] as? NSError
    }
    return "io"
  }
}

/// The view to present a system sheet from. Tauri hands its view controller
/// to the plugin manager when the web view starts, but in the app's build the
/// manager these plugins see stays empty (`manager.viewController` is nil on
/// iPhone, measured 2026-11-18), so the key window's root stands in.
private func sheetPresenter(_ manager: PluginManager) -> UIViewController? {
  manager.viewController
    ?? UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows)
      .first(where: \.isKeyWindow)?.rootViewController
}

@_cdecl("init_plugin_backup_folder")
func initPlugin() -> Plugin {
  return BackupFolderPlugin()
}
