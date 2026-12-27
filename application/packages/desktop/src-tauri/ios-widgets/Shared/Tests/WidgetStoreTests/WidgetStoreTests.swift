import XCTest
@testable import WidgetStore

final class WidgetStoreTests: XCTestCase {
    private let fm = FileManager.default
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    private var store: WidgetStore { WidgetStore(root: root) }
    private let account = UUID().uuidString.lowercased()
    private let epoch = UUID().uuidString.lowercased()
    private let task = UUID().uuidString.lowercased()
    private let note = UUID().uuidString.lowercased()
    private let lineHash = "abcdef123456"
    private let revision = "2026-12-26T04:00:00.000Z"
    private let now = Calendar(identifier: .gregorian).date(from: DateComponents(year: 2026, month: 12, day: 26, hour: 12))!
    private var meta: URL { root.appendingPathComponent("WidgetMeta") }
    private var outbox: URL { root.appendingPathComponent("WidgetOutbox") }

    override func setUpWithError() throws {
        try fm.createDirectory(at: meta, withIntermediateDirectories: true)
        try fm.createDirectory(at: outbox, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws { try fm.removeItem(at: root) }

    private func signIn(enabled: Bool = true, as id: String? = nil) throws {
        try Data(#"{"v":1,"accountEpoch":"\#(id ?? account)","contentEnabled":\#(enabled)}"#.utf8)
            .write(to: meta.appendingPathComponent("WidgetSession.json"))
    }

    private func publish() throws {
        try signIn()
        try Data("""
        {"v":1,"accountEpoch":"\(account)","contentEpoch":"\(epoch)","updatedAt":1766700000000,"day":"2026-12-26",
         "streak":{"days":14,"week":[true,true,true,true,true,true,true],"weekMoods":[5,6,7,8,6,7,7],"todayMood":7},
         "tasks":[{"id":"\(task)","kind":"standalone","title":"A","dueLabel":"Today","overdue":false,
         "canQuickComplete":true,"done":false,"occurrence":0,"expectedUpdatedAt":"\(revision)"},
         {"id":"\(note):\(lineHash)","kind":"noteTask","noteId":"\(note)","lineHash":"\(lineHash)",
         "title":"B","overdue":true,"canQuickComplete":true,"done":false}],
         "pinnedNote":{"id":"\(note)","title":"Title","excerpt":"Text","updatedAt":"\(revision)"}}
        """.utf8).write(to: meta.appendingPathComponent("WidgetSnapshot.json"))
    }

    private func ready(_ date: Date? = nil, full: Bool = false) throws -> WidgetSnapshot {
        guard case let .ready(view, queueFull) = store.readState(now: date ?? now) else {
            XCTFail("Expected visible snapshot")
            throw WidgetError.locked
        }
        XCTAssertEqual(queueFull, full)
        return view
    }

    func testMissingDisabledProtectedAndSignedOut() throws {
        XCTAssertEqual(store.readState(), .signIn)
        try signIn(enabled: false)
        XCTAssertEqual(store.readState(), .disabled)
        try signIn()
        XCTAssertEqual(store.readState(), .locked)
        try publish()
        try signIn(enabled: false)
        XCTAssertEqual(store.readState(), .disabled)
        let snapshot = meta.appendingPathComponent("WidgetSnapshot.json")
        try fm.setAttributes([.posixPermissions: 0], ofItemAtPath: snapshot.path)
        XCTAssertEqual(store.readState(), .locked)
        XCTAssertFalse(WidgetStore.missing(POSIXError(.EPERM)))
        XCTAssertFalse(WidgetStore.missing(CocoaError(.fileReadNoPermission)))
        XCTAssertTrue(WidgetStore.missing(POSIXError(.ENOENT)))
        try fm.removeItem(at: snapshot)
        XCTAssertEqual(store.readState(), .disabled)
        try fm.removeItem(at: meta.appendingPathComponent("WidgetSession.json"))
        XCTAssertThrowsError(try store.drop(accountEpoch: account, target: .note, title: nil, text: "Test"))
    }

    func testWireFormatAndTaskOverlay() throws {
        try publish()
        let view = try ready()
        let encoder = JSONEncoder(), decoder = JSONDecoder()
        XCTAssertEqual(try decoder.decode(WidgetSnapshot.self, from: encoder.encode(view)), view)
        XCTAssertEqual(try decoder.decode(WidgetSession.self, from: encoder.encode(store.session())), try store.session())
        XCTAssertEqual(view.pinnedNote?.excerpt, "Text")
        for row in try XCTUnwrap(view.tasks) {
            let entry = WidgetOutboxEntry(accountEpoch: account, contentEpoch: epoch, payload: try XCTUnwrap(row.completion))
            try store.enqueue(entry)
            let data = try Data(contentsOf: outbox.appendingPathComponent(entry.id + ".json"))
            XCTAssertEqual(try decoder.decode(WidgetOutboxEntry.self, from: data), entry)
            let json = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
            XCTAssertEqual(json["kind"] as? String, "taskComplete")
            XCTAssertEqual(json["taskKind"] as? String, row.kind.rawValue)
            XCTAssertEqual(json["expectedUpdatedAt"] as? String, row.expectedUpdatedAt)
            XCTAssertEqual(json["taskId"] as? String, row.kind == .standalone ? task : nil)
            XCTAssertEqual(json["lineHash"] as? String, row.lineHash)
        }
        XCTAssertEqual(try ready().tasks?.map(\.done), [true, true])
        try fm.removeItem(at: outbox)
        XCTAssertEqual(try ready().tasks?.map(\.done), [false, false])
        XCTAssertNil(WidgetLaunchAction(kind: .openNote, noteId: "bad"))
        XCTAssertEqual(WidgetLaunchAction(kind: .openNote, noteId: note)?.noteId, note)
    }

    func testMoodOrderEpochIsolationAndMidnight() throws {
        try publish()
        let next = Calendar.current.date(byAdding: .day, value: 1, to: now)!
        let entries = [
            (account, epoch, "2026-12-26", 1, 2), (account, epoch, "2026-12-26", 3, 2),
            (account, epoch, "2026-12-26", 5, 1), (account, UUID().uuidString, "2026-12-26", 7, 3),
            (UUID().uuidString, epoch, "2026-12-26", 10, 4)
        ].map { WidgetOutboxEntry(accountEpoch: $0.0, contentEpoch: $0.1, payload: .mood(day: $0.2, value: $0.3),
                                  now: now.addingTimeInterval(Double($0.4))) }
        for entry in entries {
            try JSONEncoder().encode(entry).write(to: outbox.appendingPathComponent(entry.id + ".json"))
        }
        XCTAssertEqual(try ready().streak?.todayMood, entries[0].id > entries[1].id ? 1 : 3)
        XCTAssertNil(try ready(next).streak?.todayMood)
        XCTAssertEqual(try ready(next).streak?.week, [true, true, true, true, true, true, false])
        XCTAssertEqual(try ready(next).streak?.weekMoods, [6, 7, 8, 6, 7, 7, nil])
        try store.enqueue(.init(accountEpoch: account, contentEpoch: epoch, payload: .mood(day: WidgetStore.day(next), value: 8)))
        XCTAssertEqual(try ready(next).streak?.todayMood, 8)
        XCTAssertEqual(try ready(next).streak?.weekMoods?[6], 8)
        XCTAssertThrowsError(try store.enqueue(.init(accountEpoch: account, contentEpoch: epoch, payload: .mood(day: WidgetStore.day(next), value: 11))))
        XCTAssertThrowsError(try store.enqueue(entries[3]))
        try signIn(as: UUID().uuidString)
        XCTAssertEqual(store.readState(), .locked)
        XCTAssertThrowsError(try store.drop(accountEpoch: account, target: .journal, title: nil, text: "Late draft"))
    }

    func testStaleTaskAndDisabledContentRefusedButDropStillWorks() throws {
        try publish()
        let stale = WidgetOutboxEntry(accountEpoch: account, contentEpoch: epoch,
            payload: .standalone(taskId: task, expectedOccurrence: 1, expectedUpdatedAt: revision))
        XCTAssertThrowsError(try store.enqueue(stale))
        let tap = WidgetOutboxEntry(accountEpoch: account, contentEpoch: epoch,
            payload: .noteTask(noteId: note, lineHash: lineHash))
        try signIn(enabled: false)
        XCTAssertThrowsError(try store.enqueue(tap))
        try store.drop(accountEpoch: account, target: .journal, title: nil, text: "Journal", now: now)
        let files = try fm.contentsOfDirectory(at: outbox, includingPropertiesForKeys: nil)
        XCTAssertEqual(files.count, 1)
        let data = try Data(contentsOf: XCTUnwrap(files.first))
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(json["kind"] as? String, "blindDrop")
        XCTAssertNil(json["contentEpoch"])
        XCTAssertEqual(json["journalDay"] as? String, "2026-12-26")
    }

    func testRejectsOversizedAndLinkedSnapshot() throws {
        try publish()
        let path = meta.appendingPathComponent("WidgetSnapshot.json")
        let valid = try Data(contentsOf: path)
        try (valid + Data(repeating: 32, count: 32768)).write(to: path)
        XCTAssertEqual(store.readState(), .locked)
        let other = root.appendingPathComponent("other.json")
        try valid.write(to: other)
        try fm.removeItem(at: path)
        try fm.createSymbolicLink(at: path, withDestinationURL: other)
        XCTAssertEqual(store.readState(), .locked)
    }

    func testDropLimitsAndAtomicQueueCap() throws {
        try publish()
        let title = String(repeating: "界", count: 100)
        let text = String(repeating: "日", count: 1333) + "x"
        XCTAssertFalse(WidgetOutboxEntry.validDrop(title: title + "x", text: text))
        XCTAssertFalse(WidgetOutboxEntry.validDrop(title: nil, text: text + "x"))
        XCTAssertTrue(WidgetOutboxEntry.validDrop(title: String(repeating: "a", count: 200), text: text))
        XCTAssertFalse(WidgetOutboxEntry.validDrop(title: String(repeating: "a", count: 199) + "\u{20000}", text: text))
        XCTAssertFalse(WidgetOutboxEntry.validDrop(title: nil, text: " \n "))
        XCTAssertThrowsError(try store.drop(accountEpoch: account, target: .note, title: nil, text: "x" + String(repeating: "\u{1}", count: 3999)))
        for _ in 0..<64 { try store.drop(accountEpoch: account, target: .task, title: title, text: text, now: now) }
        XCTAssertThrowsError(try store.drop(accountEpoch: account, target: .note, title: nil, text: "Overflow")) {
            XCTAssertEqual($0 as? WidgetError, .queueFull)
        }
        _ = try ready(full: true)
        let files = try fm.contentsOfDirectory(at: outbox, includingPropertiesForKeys: nil)
        XCTAssertEqual(files.count, 64)
        XCTAssertTrue(files.allSatisfy { $0.pathExtension == "json" })
        let file = try XCTUnwrap(files.first)
        XCTAssertEqual(try file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        let drop = try JSONDecoder().decode(WidgetOutboxEntry.self, from: Data(contentsOf: file))
        XCTAssertEqual(drop.payload, .blindDrop(target: .task, title: title, text: text, journalDay: "2026-12-26"))
    }

    func testOpenNoteRequiresMatchingActiveContentEpoch() throws {
        let openNote = try XCTUnwrap(WidgetLaunchAction(kind: .openNote, noteId: note))
        let newNote = try XCTUnwrap(WidgetLaunchAction(kind: .note))
        let staleEpoch = UUID().uuidString.lowercased()

        // Signed out: openNote rejected, generic capture allowed.
        XCTAssertNil(store.readState().content)
        XCTAssertFalse(store.allowsLaunch(openNote, contentEpoch: epoch))
        XCTAssertTrue(store.allowsLaunch(newNote, contentEpoch: nil))

        // Published and ready: only the matching contentEpoch is allowed.
        try publish()
        XCTAssertEqual(store.readState().content?.contentEpoch, epoch)
        XCTAssertTrue(store.allowsLaunch(openNote, contentEpoch: epoch))
        XCTAssertFalse(store.allowsLaunch(openNote, contentEpoch: nil))
        XCTAssertFalse(store.allowsLaunch(openNote, contentEpoch: staleEpoch))
        XCTAssertTrue(store.allowsLaunch(newNote, contentEpoch: nil))

        // Locked (snapshot removed): openNote rejected even with previous epoch.
        try fm.removeItem(at: meta.appendingPathComponent("WidgetSnapshot.json"))
        XCTAssertNil(store.readState().content)
        XCTAssertFalse(store.allowsLaunch(openNote, contentEpoch: epoch))

        // Disabled content: openNote rejected.
        try publish()
        try signIn(enabled: false)
        XCTAssertNil(store.readState().content)
        XCTAssertFalse(store.allowsLaunch(openNote, contentEpoch: epoch))
    }
}
