// swift-tools-version:5.9
import PackageDescription

// Phone Health Sync (Apple Health / HealthKit). Only linked when the app is
// compiled with `--features health-sync` (PN_ENABLE_HEALTH_SYNC=1), so
// unlaunched builds never link HealthKit.framework.
// Spec: docs/internal/plans/health-sync.md (section 5.1)
let package = Package(
  name: "tauri-plugin-health-sync",
  platforms: [.iOS("17.4")],
  products: [
    .library(
      name: "tauri-plugin-health-sync",
      type: .static,
      targets: ["tauri-plugin-health-sync"]
    )
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "tauri-plugin-health-sync",
      dependencies: [
        .byName(name: "Tauri")
      ],
      path: "Sources",
      linkerSettings: [
        .linkedFramework("HealthKit")
      ]
    )
  ]
)
