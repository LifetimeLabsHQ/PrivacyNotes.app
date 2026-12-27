import AppIntents

@available(iOS 18.0, *)
enum BlindDropDestination: String, AppEnum {
    case blindDrop
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "blindDropTitle"
    static var caseDisplayRepresentations: [Self: DisplayRepresentation] = [.blindDrop: "blindDropTitle"]
}

@available(iOS 18.0, *)
struct OpenBlindDropControlIntent: OpenIntent {
    static var title: LocalizedStringResource = "blindDropTitle"
    static var isDiscoverable = false

    @Parameter(title: "blindDropTitle", default: .blindDrop) var target: BlindDropDestination

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        try await BlindDropWindowController.shared.present()
        #endif
        return .result()
    }
}
