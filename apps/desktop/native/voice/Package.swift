// swift-tools-version: 6.2
// offivelle-voice: Offivelle's on-device voice for conversations (Apple silicon, macOS 14+).
// FluidAudio comes from .deps/ (scripts/voice-deps.ts), never fetched by SwiftPM itself.
import PackageDescription

let package = Package(
  name: "offivelle-voice",
  platforms: [.macOS(.v14)],
  dependencies: [.package(path: ".deps/FluidAudio", traits: [])],
  targets: [
    .executableTarget(
      name: "offivelle-voice",
      dependencies: [.product(name: "FluidAudio", package: "FluidAudio")],
      swiftSettings: [.swiftLanguageMode(.v5)],
      linkerSettings: [
        // A command-line tool has no bundle: macOS reads the privacy reasons from this section.
        .unsafeFlags([
          "-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist",
          "-Xlinker", Context.packageDirectory + "/Info.plist",
        ])
      ]
    )
  ]
)
