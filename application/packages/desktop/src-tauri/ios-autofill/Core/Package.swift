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
      path: "Sources/PhoneAutofillCore"
    ),
    .testTarget(
      name: "PhoneAutofillCoreTests",
      dependencies: ["PhoneAutofillCore"],
      path: "Tests/PhoneAutofillCoreTests"
    ),
  ]
)
