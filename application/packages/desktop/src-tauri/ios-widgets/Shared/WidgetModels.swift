import Foundation

struct WidgetSession: Codable, Equatable {
    let v: Int
    let accountEpoch: String
    let contentEnabled: Bool
}

struct WidgetSnapshot: Codable, Equatable {
    let v: Int
    let accountEpoch, contentEpoch: String
    let updatedAt: Int64
    let day: String
    var streak: Streak?
    var tasks: [TaskRow]?
    let pinnedNote: PinnedNote?

    struct Streak: Codable, Equatable {
        let days: Int
        var week: [Bool]
        var weekMoods: [Int?]?
        var todayMood: Int?
    }

    struct TaskRow: Codable, Equatable {
        enum Kind: String, Codable { case standalone, noteTask }
        let id: String
        let kind: Kind
        let title: String
        let dueLabel: String?
        let overdue, canQuickComplete: Bool
        var done: Bool
        let occurrence: Int?
        let expectedUpdatedAt, noteId, lineHash: String?

        var completion: WidgetOutboxEntry.Payload? {
            guard canQuickComplete, !done else { return nil }
            switch kind {
            case .standalone:
                guard let occurrence, let expectedUpdatedAt else { return nil }
                return .standalone(taskId: id, expectedOccurrence: occurrence, expectedUpdatedAt: expectedUpdatedAt)
            case .noteTask:
                guard let noteId, let lineHash else { return nil }
                return .noteTask(noteId: noteId, lineHash: lineHash)
            }
        }
    }

    struct PinnedNote: Codable, Equatable {
        let id, title, excerpt, updatedAt: String
    }
}

enum DropTarget: String, Codable, CaseIterable, Sendable { case note, task, journal }

struct WidgetLaunchAction: Codable, Equatable {
    enum Kind: String, Codable { case note, task, journal, voice, search, checkIn, openNote }
    let kind: Kind
    let noteId: String?

    init?(kind: Kind, noteId: String? = nil) {
        guard kind == .openNote ? noteId.flatMap(UUID.init(uuidString:)) != nil : noteId == nil else { return nil }
        self.kind = kind
        self.noteId = noteId
    }
}

enum WidgetError: Error {
    case signIn, locked, queueFull, invalidDrop, saveFailed
}

struct WidgetOutboxEntry: Codable, Equatable {
    enum Payload: Equatable {
        case blindDrop(target: DropTarget, title: String?, text: String, journalDay: String)
        case mood(day: String, value: Int)
        case standalone(taskId: String, expectedOccurrence: Int, expectedUpdatedAt: String)
        case noteTask(noteId: String, lineHash: String)
    }

    static let moods = Array(1...10)
    static func validTitle(_ title: String?) -> Bool {
        let title = title ?? ""
        return title.utf16.count <= 200 && title.utf8.count <= 300
    }

    static func validDrop(title: String?, text: String) -> Bool {
        validTitle(title) && text.utf8.count <= 4000 &&
            !text.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(.controlCharacters)).isEmpty
    }

    let v: Int
    let id, accountEpoch: String
    let createdAt: Int64
    let contentEpoch: String?
    let payload: Payload

    init(accountEpoch: String, contentEpoch: String? = nil, payload: Payload, now: Date = Date()) {
        v = 1
        id = UUID().uuidString.lowercased()
        createdAt = Int64(now.timeIntervalSince1970 * 1000)
        self.accountEpoch = accountEpoch
        self.contentEpoch = contentEpoch
        self.payload = payload
    }

    private enum Kind: String, Codable { case blindDrop, mood, taskComplete }
    private enum Keys: CodingKey {
        case v, id, accountEpoch, createdAt, contentEpoch, kind, target, title, text, journalDay
        case day, value, taskKind, taskId, expectedOccurrence, expectedUpdatedAt, noteId, lineHash
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        v = try c.decode(Int.self, forKey: .v)
        id = try c.decode(String.self, forKey: .id)
        createdAt = try c.decode(Int64.self, forKey: .createdAt)
        accountEpoch = try c.decode(String.self, forKey: .accountEpoch)
        contentEpoch = try c.decodeIfPresent(String.self, forKey: .contentEpoch)
        guard v == 1, UUID(uuidString: id) != nil, UUID(uuidString: accountEpoch) != nil else {
            throw WidgetError.saveFailed
        }
        let kind = try c.decode(Kind.self, forKey: .kind)
        if kind != .blindDrop, contentEpoch.flatMap(UUID.init(uuidString:)) == nil { throw WidgetError.locked }
        switch kind {
        case .blindDrop:
            let title = try c.decodeIfPresent(String.self, forKey: .title)
            let text = try c.decode(String.self, forKey: .text)
            guard contentEpoch == nil, Self.validDrop(title: title, text: text) else { throw WidgetError.invalidDrop }
            payload = try .blindDrop(target: c.decode(DropTarget.self, forKey: .target), title: title,
                                     text: text, journalDay: c.decode(String.self, forKey: .journalDay))
        case .mood:
            let value = try c.decode(Int.self, forKey: .value)
            guard Self.moods.contains(value) else { throw WidgetError.saveFailed }
            payload = try .mood(day: c.decode(String.self, forKey: .day), value: value)
        case .taskComplete:
            switch try c.decode(WidgetSnapshot.TaskRow.Kind.self, forKey: .taskKind) {
            case .standalone:
                payload = try .standalone(taskId: c.decode(String.self, forKey: .taskId),
                    expectedOccurrence: c.decode(Int.self, forKey: .expectedOccurrence),
                    expectedUpdatedAt: c.decode(String.self, forKey: .expectedUpdatedAt))
            case .noteTask:
                payload = try .noteTask(noteId: c.decode(String.self, forKey: .noteId),
                                        lineHash: c.decode(String.self, forKey: .lineHash))
            }
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(v, forKey: .v)
        try c.encode(id, forKey: .id)
        try c.encode(createdAt, forKey: .createdAt)
        try c.encode(accountEpoch, forKey: .accountEpoch)
        try c.encodeIfPresent(contentEpoch, forKey: .contentEpoch)
        switch payload {
        case let .blindDrop(target, title, text, day):
            try c.encode(Kind.blindDrop, forKey: .kind)
            try c.encode(target, forKey: .target)
            try c.encodeIfPresent(title, forKey: .title)
            try c.encode(text, forKey: .text)
            try c.encode(day, forKey: .journalDay)
        case let .mood(day, value):
            try c.encode(Kind.mood, forKey: .kind)
            try c.encode(day, forKey: .day)
            try c.encode(value, forKey: .value)
        case let .standalone(id, occurrence, updatedAt):
            try c.encode(Kind.taskComplete, forKey: .kind)
            try c.encode(WidgetSnapshot.TaskRow.Kind.standalone, forKey: .taskKind)
            try c.encode(id, forKey: .taskId)
            try c.encode(occurrence, forKey: .expectedOccurrence)
            try c.encode(updatedAt, forKey: .expectedUpdatedAt)
        case let .noteTask(id, hash):
            try c.encode(Kind.taskComplete, forKey: .kind)
            try c.encode(WidgetSnapshot.TaskRow.Kind.noteTask, forKey: .taskKind)
            try c.encode(id, forKey: .noteId)
            try c.encode(hash, forKey: .lineHash)
        }
    }
}
