// swift-tools-version: 6.0
// Agentic Notch – native macOS companion of Agentic Platform (menu bar + strip under the notch). Built by build.sh into build/Agentic Notch.app.
import PackageDescription

let package = Package(
    name: "AgenticNotch",
    platforms: [.macOS("15.0")],
    targets: [
        .executableTarget(
            name: "AgenticNotch",
            path: "Sources/AgenticNotch",
            swiftSettings: [.swiftLanguageMode(.v5)]
        )
    ]
)
