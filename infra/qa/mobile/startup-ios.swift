// Injected only into a disposable Release copy of the timer.
@MainActor
private final class StartupProbe: NSObject {
  let start = CACurrentMediaTime()
  private var first = 0
  private var screen = 0
  private var peak = 0
  private weak var window: UIWindow?
  private var token = ""

  func observe(_ window: UIWindow?) {
    guard let arg = CommandLine.arguments.first(where: { $0.hasPrefix("kivri-measure-") }) else { return }
    token = String(arg.dropFirst("kivri-measure-".count))
    guard token.count == 16 && token.allSatisfy({ $0.isHexDigit }) else { return }
    self.window = window
    CADisplayLink(target: self, selector: #selector(frame(_:))).add(to: .main, forMode: .common)
  }

  private func timer(in view: UIView) -> String? {
    guard !view.isHidden && view.alpha > 0 else { return nil }
    if let id = view.accessibilityIdentifier, id.hasPrefix("timer-"), !view.bounds.isEmpty { return id }
    for child in view.subviews {
      if let state = timer(in: child) { return state }
    }
    return nil
  }

  @objc private func frame(_ link: CADisplayLink) {
    guard let window, window.isKeyWindow else { return }
    let now = Int(((CACurrentMediaTime() - start) * 1000).rounded())
    if first == 0 { first = now }
    let state = timer(in: window)
    if state != nil && screen == 0 { screen = now }
    guard now >= 1500 else { return }
    if peak == 0 {
      var usage = rusage()
      if getrusage(RUSAGE_SELF, &usage) == 0 { peak = Int(usage.ru_maxrss) / 1024 }
    }
    if now < 8000 && (state == nil || state == "timer-waiting") { return }
    link.invalidate()
    let record = "\(token) \(first) \(screen) \(peak) \(state ?? "absent")"
    let path = FileManager.default.temporaryDirectory.appendingPathComponent("kivri-measure")
    try? record.write(to: path, atomically: true, encoding: .utf8)
  }
}
