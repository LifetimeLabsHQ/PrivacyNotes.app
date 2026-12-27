import AppIntents
import Foundation

enum WidgetAction: String, AppEnum {
    case note, task, journal, voice, search, checkIn, openNote, blindDrop
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "captureBarName"
    static var caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .note: "actionNote", .task: "actionTask", .journal: "actionJournal", .voice: "actionVoice", .search: "searchPlaceholder",
        .checkIn: "streakMoodName", .openNote: "pinnedNoteName", .blindDrop: "blindDropTitle"
    ]
}

struct OpenPrivacyNotesIntent: AppIntent {
    static var title: LocalizedStringResource = "captureBarName"
    static var openAppWhenRun = true
    static var isDiscoverable = false

    @Parameter(title: "captureBarName") var action: WidgetAction
    @Parameter(title: "actionNote") var noteId: String?
    @Parameter(title: "Content Epoch") var contentEpoch: String?

    init() {}
    init(_ action: WidgetAction, noteId: String? = nil, contentEpoch: String? = nil) {
        self.action = action
        self.noteId = noteId
        self.contentEpoch = contentEpoch
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        if action == .blindDrop {
            try await BlindDropWindowController.shared.present()
        } else if let kind = WidgetLaunchAction.Kind(rawValue: action.rawValue),
                  let launch = WidgetLaunchAction(kind: kind, noteId: noteId) {
            if launch.kind == .openNote {
                // Reject stale cached widget intents after lock, sign-out, or content rotation.
                guard let store = try? WidgetStore(),
                      store.allowsLaunch(launch, contentEpoch: contentEpoch) else {
                    return .result()
                }
            }
            var info = ["kind": launch.kind.rawValue]
            info["noteId"] = launch.noteId
            NotificationCenter.default.post(name: .init("OpenPrivacyNotesIntent"), object: nil, userInfo: info)
        }
        #endif
        return .result()
    }
}
