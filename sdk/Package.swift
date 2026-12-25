// swift-tools-version: 6.0
import PackageDescription

// React Native resolves local packages through build/generated/autolinking/libs/NowPush.
// Both paths point at artifacts selected by the host, including its Hermes version.
let package = Package(
    name: "NowPush",
    platforms: [.iOS("15.1")],
    products: [.library(name: "NowPush", targets: ["NowPush"])],
    dependencies: [
        .package(name: "ReactNative", path: "../../../../xcframeworks"),
        .package(name: "React-GeneratedCode", path: "../../../ios"),
    ],
    targets: [
        .target(
            name: "NowPush",
            dependencies: [
                .product(name: "ReactHeaders", package: "ReactNative"),
                .product(name: "ReactNativeHeaders", package: "ReactNative"),
                .product(name: "ReactNativeDependenciesHeaders", package: "ReactNative"),
                .product(name: "ReactAppHeaders", package: "React-GeneratedCode"),
            ],
            path: "ios",
            publicHeadersPath: ".",
            linkerSettings: [
                .linkedFramework("Security"),
                .linkedLibrary("bz2"),
            ]
        )
    ]
)
