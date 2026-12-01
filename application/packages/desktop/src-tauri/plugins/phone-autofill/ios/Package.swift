// swift-tools-version:5.9
import PackageDescription

// Links PhoneAutofillCore directly so FillCrypto has one single source of truth
// across the main app plugin and the privacynotes_AutoFill extension.
let package = Package(
  name: "tauri-plugin-phone-autofill",
  platforms: [.iOS("17.4")],
  products: [
    .library(
      name: "tauri-plugin-phone-autofill",
      type: .static,
      targets: ["tauri-plugin-phone-autofill"]
    )
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api"),
    .package(name: "PhoneAutofillCore", path: "../../../ios-autofill/Core"),
  ],
  targets: [
    .target(
      name: "tauri-plugin-phone-autofill",
      dependencies: [
        .byName(name: "Tauri"),
        .product(name: "PhoneAutofillCore", package: "PhoneAutofillCore"),
      ],
      path: "Sources"
    )
  ]
)
