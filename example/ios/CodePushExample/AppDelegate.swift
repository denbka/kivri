import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import NowPush

private let nowPushRuntime: String? = nil // now-codepush

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  var reactNativeDelegate: ReactNativeDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  private func initialProperties() -> [String: Any] {
#if DEBUG
    return [:]
#else
    let defaults = UserDefaults.standard
    let id = defaults.string(forKey: "installationId") ?? UUID().uuidString
    defaults.set(id, forKey: "installationId")
    return ["installationId": id]
#endif
  }

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = RCTReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    window = UIWindow(frame: UIScreen.main.bounds)

    factory.startReactNative(
      withModuleName: "CodePushExample",
      in: window,
      initialProperties: initialProperties(),
      launchOptions: launchOptions
    )

    return true
  }
}

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    nowPushRuntime.flatMap { NowPush.bundleURL($0) } ?? Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
