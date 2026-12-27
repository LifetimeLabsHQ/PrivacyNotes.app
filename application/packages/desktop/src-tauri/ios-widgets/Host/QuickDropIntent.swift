import AppIntents
import Foundation

extension WidgetError: LocalizedError {
    var errorDescription: String? {
        switch self {
        case .signIn: return String(localized: "blindDropSignIn")
        case .locked: return String(localized: "stateLocked")
        case .queueFull: return String(localized: "blindDropQueueFull")
        case .invalidDrop: return String(localized: "blindDropTooLong")
        case .saveFailed: return String(localized: "blindDropFailed")
        }
    }
}

extension DropTarget: AppEnum {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "blindDropTitle"
    static var caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .note: "actionNote", .task: "actionTask", .journal: "actionJournal"
    ]
}

struct QuickDropIntent: AppIntent {
    static var title: LocalizedStringResource = "blindDropTitle"
    static var openAppWhenRun = false
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "blindDropTitle", default: .note) var target: DropTarget
    @Parameter(title: "blindDropTitlePlaceholder") var dropTitle: String?
    @Parameter(title: "blindDropPlaceholder") var text: String

    func perform() async throws -> some IntentResult {
        do {
            let store = try WidgetStore()
            try store.drop(accountEpoch: store.session().accountEpoch, target: target,
                           title: target == .journal ? nil : dropTitle, text: text)
            NotificationCenter.default.post(name: .init("pn-widget-outbox"), object: nil)
        } catch {
            throw error as? WidgetError ?? .saveFailed
        }
        return .result()
    }
}
