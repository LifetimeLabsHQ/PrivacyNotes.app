import Darwin
import Foundation

enum SharePayloadError: Error {
    case tooLarge
    case unreadable
}

/// NSItemProvider lends the URL only for the callback. Validate the open file
/// and copy exactly its checked length, even if the sender keeps writing.
func copySharePayload(from source: URL, to destination: URL, limit: Int) throws {
    guard source.isFileURL else { throw SharePayloadError.unreadable }
    let fd = open(source.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK)
    guard fd >= 0 else { throw SharePayloadError.unreadable }
    let input = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    var initial = stat()
    guard fstat(fd, &initial) == 0, initial.st_mode & S_IFMT == S_IFREG,
          initial.st_size > 0 else { throw SharePayloadError.unreadable }
    guard initial.st_size <= limit else { throw SharePayloadError.tooLarge }
    try Data().write(to: destination, options: [.withoutOverwriting, .completeFileProtection])
    let output = try FileHandle(forWritingTo: destination)
    var left = Int(initial.st_size)
    while left > 0 {
        try autoreleasepool {
            guard let bytes = try input.read(upToCount: min(left, 64 * 1024)), !bytes.isEmpty
            else { throw SharePayloadError.unreadable }
            try output.write(contentsOf: bytes)
            left -= bytes.count
        }
    }
    try output.close()
    var final = stat()
    guard fstat(input.fileDescriptor, &final) == 0, initial.st_size == final.st_size,
          initial.st_mtimespec.tv_sec == final.st_mtimespec.tv_sec,
          initial.st_mtimespec.tv_nsec == final.st_mtimespec.tv_nsec
    else { throw SharePayloadError.unreadable }
}

enum Outcome: Equatable {
    case saved
    case partial(saved: Int, total: Int)
    case tooLarge(limit: Int)
    case failed
}

func shareCompletion(selected: Int, staged: Int, written: Int, oversizedLimit: Int? = nil) -> Outcome {
    guard written > 0 else { return oversizedLimit.map { .tooLarge(limit: $0) } ?? .failed }
    if staged < selected || written < staged { return .partial(saved: written, total: selected) }
    return .saved
}

struct MissingShares {
    var names: [String] = []
    var limit: Int?

    mutating func add(_ name: String?, index: Int, oversized: Int? = nil) {
        let label = name?.split(separator: "/").last?.prefix(40)
        names.append(label.map(String.init) ?? "#\(index + 1)")
        if let oversized { limit = oversized }
    }
}

struct FileFiling {
    var unfiled = false
    var tagsCleared = false

    func apply(to fields: inout [String: Any], folderId: String?, tags: [String]) {
        if let folderId { fields["folderId"] = folderId }
        else if unfiled { fields["folderId"] = "" }
        if !tags.isEmpty || tagsCleared { fields["tags"] = tags }
    }
}

struct ShareTaskDestination: Decodable {
    let kind: String
    let spaceId: String
    let id: String?

    var valid: Bool {
        guard ["personal", "work", "s1", "s2", "s3", "s4"].contains(spaceId) else { return false }
        if kind == "inbox" { return id == nil }
        return (kind == "list" || kind == "document") && id.flatMap(UUID.init(uuidString:)) != nil
    }

    var createsItem: Bool { kind != "document" }
    var key: String { [kind, spaceId, id ?? ""].joined(separator: "/") }
}

struct CatalogTaskList: Decodable {
    let id: String?
    let title: String
    let taskDestination: ShareTaskDestination?

    var key: String { taskDestination?.key ?? id ?? "" }
    var valid: Bool {
        if let taskDestination { return id == nil && taskDestination.valid }
        return id.flatMap(UUID.init(uuidString:)) != nil
    }

    func attach(to fields: inout [String: Any]) {
        guard valid else { return }
        if let d = taskDestination {
            var destination = ["kind": d.kind, "spaceId": d.spaceId]
            if let id = d.id { destination["id"] = id }
            fields["taskDestination"] = destination
        } else if let id { fields["taskListId"] = id }
    }
}

struct CatalogFolder: Decodable {
    let spaceId: String?
    let id: String
    let name: String
}

struct ShareCatalog: Decodable {
    let v: Int?
    let foldersUnlocked: Bool?
    let taskLists: [CatalogTaskList]?
    let folders: [CatalogFolder]?
    let tags: [String]?
    let clipPictures: Bool?

    var choices: [CatalogTaskList] { (taskLists ?? []).filter { $0.valid } }
    var typed: Bool { choices.contains { $0.taskDestination != nil } }
    func availableFolders(for task: CatalogTaskList?) -> [CatalogFolder] {
        guard foldersUnlocked == true, let folders else { return [] }
        guard let task else { return folders }
        guard task.valid, let destination = task.taskDestination, destination.createsItem else { return [] }
        return folders.filter { $0.spaceId == destination.spaceId }
    }

    func preferred(_ last: String?) -> String? {
        if let last { return choices.contains { $0.key == last } ? last : nil }
        return choices.first { $0.taskDestination?.kind == "inbox" }?.key
    }

    static let empty = ShareCatalog(v: 1, foldersUnlocked: false, taskLists: [], folders: [], tags: [], clipPictures: nil)
}
