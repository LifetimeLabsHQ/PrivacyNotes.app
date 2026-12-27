import Foundation

struct WidgetStore {
    enum State: Equatable {
        case signIn, disabled, locked
        case ready(WidgetSnapshot, queueFull: Bool)

        var content: WidgetSnapshot? {
            if case let .ready(snapshot, _) = self { return snapshot }
            return nil
        }
    }

    private static let limit = 64
    private let root: URL
    private var outbox: URL { root.appendingPathComponent("WidgetOutbox", isDirectory: true) }
    private let fm = FileManager.default

    init(root: URL) { self.root = root }

    #if os(iOS)
    init() throws {
        guard let root = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: "group.app.privacynotes"
        ) else { throw WidgetError.locked }
        self.init(root: root)
    }
    #endif

    static func day(_ date: Date) -> String {
        let c = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }

    // fileExists collapses protected data and absence into the same false result.
    static func missing(_ error: Error) -> Bool {
        let e = error as NSError
        return (e.domain == NSPOSIXErrorDomain && e.code == Int(ENOENT)) ||
            (e.domain == NSCocoaErrorDomain && [NSFileNoSuchFileError, NSFileReadNoSuchFileError].contains(e.code))
    }

    private func read<T: Decodable>(_ url: URL, limit: Int) throws -> T {
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno)) }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? file.close() }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_size <= limit,
              let data = try file.read(upToCount: limit + 1), data.count <= limit else { throw WidgetError.locked }
        return try JSONDecoder().decode(T.self, from: data)
    }

    func session() throws -> WidgetSession {
        do {
            let session: WidgetSession = try read(root.appendingPathComponent("WidgetMeta/WidgetSession.json"), limit: 1024)
            guard session.v == 1, UUID(uuidString: session.accountEpoch) != nil else { throw WidgetError.locked }
            return session
        } catch {
            throw Self.missing(error) ? WidgetError.signIn : WidgetError.locked
        }
    }

    private func snapshot() throws -> WidgetSnapshot {
        let snapshot: WidgetSnapshot = try read(root.appendingPathComponent("WidgetMeta/WidgetSnapshot.json"), limit: 32768)
        guard snapshot.v == 1, UUID(uuidString: snapshot.contentEpoch) != nil,
              (snapshot.tasks?.count ?? 0) <= 8, (snapshot.streak?.week.count ?? 7) == 7,
              (snapshot.streak?.weekMoods?.count ?? 7) == 7
        else { throw WidgetError.locked }
        return snapshot
    }

    private func files(includingPending: Bool = false) throws -> [URL] {
        do {
            return try fm.contentsOfDirectory(at: outbox, includingPropertiesForKeys: nil).filter {
                if includingPending && $0.lastPathComponent.hasPrefix(".widget-tmp-") { return true }
                return $0.pathExtension == "json" && UUID(uuidString: $0.deletingPathExtension().lastPathComponent) != nil
            }
        } catch {
            if Self.missing(error) { return [] }
            throw error
        }
    }

    func readState(now: Date = Date()) -> State {
        do {
            var current: WidgetSnapshot?
            do { current = try snapshot() } catch where Self.missing(error) { current = nil }
            let session = try session()
            guard session.contentEnabled else { return .disabled }
            guard var view = current, view.accountEpoch == session.accountEpoch else { return .locked }
            let day = Self.day(now)
            if view.day < day, var streak = view.streak {
                streak.todayMood = nil
                var calendar = Calendar(identifier: .gregorian)
                calendar.timeZone = .current
                let days = (0..<7).first { offset in
                    guard let date = calendar.date(byAdding: .day, value: -offset, to: now) else { return false }
                    return Self.day(date) == view.day
                } ?? 7
                streak.week = Array(streak.week.dropFirst(days)) + Array(repeating: false, count: days)
                if let moods = streak.weekMoods {
                    streak.weekMoods = Array(moods.dropFirst(days)) + Array(repeating: nil, count: days)
                }
                view.streak = streak
            }
            let urls = try files()
            let entries = urls.prefix(Self.limit).compactMap { url -> WidgetOutboxEntry? in
                guard let entry: WidgetOutboxEntry = try? read(url, limit: 16384),
                      entry.id + ".json" == url.lastPathComponent,
                      entry.accountEpoch == view.accountEpoch, entry.contentEpoch == view.contentEpoch else { return nil }
                return entry
            }.sorted { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }
            for entry in entries {
                let id: String
                switch entry.payload {
                case let .mood(entryDay, value) where entryDay == day:
                    view.streak?.todayMood = value
                    view.streak?.week[6] = true
                    if view.streak?.weekMoods != nil {
                        view.streak?.weekMoods?[6] = value
                    } else if view.streak != nil {
                        view.streak?.weekMoods = [nil, nil, nil, nil, nil, nil, value]
                    }
                    continue
                case let .standalone(taskId, _, _): id = taskId
                case let .noteTask(noteId, hash): id = noteId + ":" + hash
                default: continue
                }
                if let index = view.tasks?.firstIndex(where: { $0.id == id }) {
                    view.tasks?[index].done = true
                }
            }
            return .ready(view, queueFull: urls.count >= Self.limit)
        } catch WidgetError.signIn { return .signIn }
        catch { return .locked }
    }

    func allowsLaunch(_ action: WidgetLaunchAction, contentEpoch: String?) -> Bool {
        guard action.kind == .openNote else { return true }
        guard let epoch = contentEpoch, let current = readState().content?.contentEpoch else { return false }
        return epoch == current
    }

    func drop(accountEpoch: String, target: DropTarget, title: String?, text: String, now: Date = Date()) throws {
        guard WidgetOutboxEntry.validDrop(title: title, text: text) else { throw WidgetError.invalidDrop }
        try enqueue(WidgetOutboxEntry(accountEpoch: accountEpoch, payload: .blindDrop(
            target: target, title: title, text: text, journalDay: Self.day(now)), now: now))
    }

    func enqueue(_ entry: WidgetOutboxEntry) throws {
        let data = try JSONEncoder().encode(entry)
        guard data.count <= 16384 else { throw WidgetError.invalidDrop }
        _ = try JSONDecoder().decode(WidgetOutboxEntry.self, from: data)
        let session = try session()
        guard session.accountEpoch == entry.accountEpoch else { throw WidgetError.signIn }
        if let epoch = entry.contentEpoch {
            let view = try snapshot()
            guard session.contentEnabled, view.accountEpoch == session.accountEpoch,
                  view.contentEpoch == epoch else { throw WidgetError.locked }
            switch entry.payload {
            case .mood where view.streak != nil: break
            case .standalone, .noteTask:
                guard view.tasks?.contains(where: { $0.completion == entry.payload }) == true else { throw WidgetError.locked }
            default: throw WidgetError.locked
            }
        }
        var folder = outbox
        #if os(iOS)
        let protection: [FileAttributeKey: Any] = [.protectionKey: FileProtectionType.complete]
        #else
        let protection: [FileAttributeKey: Any] = [:]
        #endif
        try fm.createDirectory(at: folder, withIntermediateDirectories: true, attributes: protection)
        guard try folder.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true else {
            throw WidgetError.saveFailed
        }
        #if os(iOS)
        try fm.setAttributes(protection, ofItemAtPath: folder.path)
        #endif
        var attributes = URLResourceValues()
        attributes.isExcludedFromBackup = true
        try folder.setResourceValues(attributes)
        guard try files().count < Self.limit else { throw WidgetError.queueFull }
        var tmp = folder.appendingPathComponent(".widget-tmp-" + entry.id)
        try data.write(to: tmp, options: [.withoutOverwriting, .completeFileProtection])
        defer { try? fm.removeItem(at: tmp) }
        try tmp.setResourceValues(attributes)
        // Include concurrent reservations from the host and extension before committing.
        guard try files(includingPending: true).count <= Self.limit else { throw WidgetError.queueFull }
        guard try self.session() == session else { throw WidgetError.signIn }
        try fm.moveItem(at: tmp, to: folder.appendingPathComponent(entry.id + ".json"))
    }
}
