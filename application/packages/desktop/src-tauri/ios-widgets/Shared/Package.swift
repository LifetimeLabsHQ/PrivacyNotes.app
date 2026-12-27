// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "WidgetStore",
    platforms: [.macOS(.v13)],
    targets: [
        .target(name: "WidgetStore", path: ".",
                exclude: ["Tests", "OpenPrivacyNotesIntent.swift", "OpenBlindDropControlIntent.swift"],
                sources: ["WidgetModels.swift", "WidgetStore.swift"]),
        .testTarget(name: "WidgetStoreTests", dependencies: ["WidgetStore"])
    ]
)
