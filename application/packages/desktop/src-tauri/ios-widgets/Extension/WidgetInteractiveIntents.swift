import AppIntents
import Foundation
import WidgetKit

struct LogMoodIntent: AppIntent {
    static var title: LocalizedStringResource = "streakMoodName"
    static var openAppWhenRun = false
    static var isDiscoverable = false

    @Parameter(title: "streakMoodName") var value: Int
    @Parameter(title: "streakMoodName") var accountEpoch: String
    @Parameter(title: "streakMoodName") var contentEpoch: String

    init() {}
    init(_ value: Int, _ snapshot: WidgetSnapshot) {
        self.value = value
        accountEpoch = snapshot.accountEpoch
        contentEpoch = snapshot.contentEpoch
    }

    func perform() async throws -> some IntentResult {
        defer { WidgetCenter.shared.reloadAllTimelines() }
        let now = Date()
        try WidgetStore().enqueue(.init(accountEpoch: accountEpoch, contentEpoch: contentEpoch,
                                       payload: .mood(day: WidgetStore.day(now), value: value), now: now))
        return .result()
    }
}

struct ToggleTaskIntent: AppIntent {
    static var title: LocalizedStringResource = "tasksName"
    static var openAppWhenRun = false
    static var isDiscoverable = false

    @Parameter(title: "tasksName") var accountEpoch: String
    @Parameter(title: "tasksName") var contentEpoch: String
    @Parameter(title: "actionTask") var taskID: String
    @Parameter(title: "actionTask") var occurrence: Int?
    @Parameter(title: "actionTask") var revision: String?

    init() {}
    init(_ task: WidgetSnapshot.TaskRow, _ snapshot: WidgetSnapshot) {
        accountEpoch = snapshot.accountEpoch
        contentEpoch = snapshot.contentEpoch
        taskID = task.id
        occurrence = task.occurrence
        revision = task.expectedUpdatedAt
    }

    func perform() async throws -> some IntentResult {
        defer { WidgetCenter.shared.reloadAllTimelines() }
        let store = try WidgetStore()
        // A tap on a cached row must never advance a newer repeating occurrence.
        if case let .ready(view, _) = store.readState(),
           let task = view.tasks?.first(where: { $0.id == taskID }),
           task.occurrence == occurrence, task.expectedUpdatedAt == revision, let payload = task.completion {
            try store.enqueue(.init(accountEpoch: accountEpoch, contentEpoch: contentEpoch, payload: payload))
        }
        return .result()
    }
}
