// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "tauri-plugin-mobile-widgets",
    platforms: [.iOS("17.4")],
    products: [
        .library(name: "tauri-plugin-mobile-widgets", type: .static, targets: ["tauri-plugin-mobile-widgets"])
    ],
    dependencies: [.package(name: "Tauri", path: "../.tauri/tauri-api")],
    targets: [
        .target(name: "ShortcutHook", path: "ShortcutHook", publicHeadersPath: "include"),
        .target(name: "tauri-plugin-mobile-widgets", dependencies: [.byName(name: "Tauri"), "ShortcutHook"],
                path: "Sources")
    ]
)
