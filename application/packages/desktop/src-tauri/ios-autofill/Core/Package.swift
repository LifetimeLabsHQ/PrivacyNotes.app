// swift-tools-version: 5.9
import PackageDescription

let package = Package(
  name: "PhoneAutofillCore",
  platforms: [
    .macOS(.v14),
    .iOS("17.4"),
  ],
  products: [
    .library(
      name: "PhoneAutofillCore",
      targets: ["PhoneAutofillCore"]
    )
  ],
  targets: [
    .target(
      name: "PhoneAutofillCore",
      path: "Sources/PhoneAutofillCore",
      resources: [
        .copy("Resources/phone-suffixes.txt"),
        .copy("Resources/bip39-en.txt"),
      ]
    ),
    .testTarget(
      name: "PhoneAutofillCoreTests",
      dependencies: ["PhoneAutofillCore"],
      path: "Tests/PhoneAutofillCoreTests"
    ),
  ]
)
