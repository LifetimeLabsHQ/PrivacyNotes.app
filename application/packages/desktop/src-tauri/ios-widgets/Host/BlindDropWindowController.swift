import SwiftUI
import WebKit

// The shield must leave focus and keyboard input to the actual editor.
private final class CaptureShield: UITextField {
    override var canBecomeFirstResponder: Bool { false }
    override func textRect(forBounds bounds: CGRect) -> CGRect { bounds }
}

@MainActor
final class BlindDropWindowController: NSObject {
    static let shared = BlindDropWindowController()
    private var window: UIWindow?
    private weak var primary: UIWindow?
    private var closing = false
    private var sessionEpoch: String?
    private var dismissTask: Task<Void, Never>?
    private let cover = UIView()

    private override init() {
        super.init()
        cover.backgroundColor = .systemBackground
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(resigning), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(active), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(enteredBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(protectedDataUnavailable), name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil)
        center.addObserver(self, selector: #selector(sessionCleared(_:)), name: .init("PNWidgetSessionCleared"), object: nil)
    }

    @objc private func resigning() {
        window?.bringSubviewToFront(cover)
        cover.isHidden = false
    }
    @objc private func active() { cover.isHidden = closing }
    @objc private func enteredBackground() { discardImmediate() }
    @objc private func protectedDataUnavailable() { discardImmediate() }
    @objc private func sessionCleared(_ notification: Notification) {
        if let epoch = notification.userInfo?["accountEpoch"] as? String, epoch == sessionEpoch { return }
        discardImmediate()
    }

    // Drop the SwiftUI sheet immediately on background, lock, sign-out, or account switch
    // so unsubmitted Blind Drop drafts never survive across session boundaries.
    func discardImmediate() {
        dismissTask?.cancel()
        dismissTask = nil
        closing = false
        sessionEpoch = nil
        guard let window else { return }
        window.endEditing(true)
        let empty = UIViewController()
        empty.view.backgroundColor = .systemBackground
        window.rootViewController = empty
        if UIApplication.shared.applicationState == .active {
            primary?.makeKey()
        }
        window.isHidden = true
        cover.removeFromSuperview()
        self.window = nil
    }

    func present() async throws {
        let app = UIApplication.shared
        // On cold launch AppIntents can run before tao attaches its window.
        for _ in 0..<200 {
            if window != nil { return }
            let scenes = app.connectedScenes.compactMap { $0 as? UIWindowScene }
                .filter { $0.session.role == .windowApplication }
            if let main = scenes.flatMap(\.windows).first(where: { $0.windowLevel == .normal && !$0.isHidden }),
               let scene = main.windowScene {
                primary = main
                try show(in: scene)
                if app.supportsMultipleScenes {
                    await Task.yield()
                    for empty in scenes where empty !== scene && empty.windows.isEmpty {
                        app.requestSceneSessionActivation(scene.session, userActivity: nil, options: nil)
                        app.requestSceneSessionDestruction(empty.session, options: nil)
                    }
                }
                return
            }
            try await Task.sleep(for: .milliseconds(25))
        }
        throw WidgetError.saveFailed
    }

    private func show(in scene: UIWindowScene) throws {
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .normal + 1
        window.isOpaque = true
        window.backgroundColor = .systemBackground
        let root = UIViewController()
        root.view.backgroundColor = .systemBackground
        window.rootViewController = root

        // Keep the draft inside the secure text canvas for its entire lifetime.
        // If UIKit provides no canvas, do not mount an unshielded editor.
        let field = CaptureShield(frame: root.view.bounds)
        field.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        field.isSecureTextEntry = true
        field.isAccessibilityElement = false
        root.view.addSubview(field)
        field.layoutIfNeeded()
        guard let canvas = field.subviews.first(where: { String(describing: type(of: $0)).contains("Canvas") })
        else { throw WidgetError.saveFailed }
        canvas.isUserInteractionEnabled = true
        let sheet = UIHostingController(rootView: BlindDropSheet { [weak self] in self?.dismiss() })
        root.addChild(sheet)
        sheet.view.translatesAutoresizingMaskIntoConstraints = false
        canvas.addSubview(sheet.view)
        NSLayoutConstraint.activate([
            sheet.view.topAnchor.constraint(equalTo: root.view.topAnchor),
            sheet.view.bottomAnchor.constraint(equalTo: root.view.bottomAnchor),
            sheet.view.leadingAnchor.constraint(equalTo: root.view.leadingAnchor),
            sheet.view.trailingAnchor.constraint(equalTo: root.view.trailingAnchor),
        ])
        sheet.didMove(toParent: root)

        cover.frame = window.bounds
        window.addSubview(cover)
        cover.isHidden = UIApplication.shared.applicationState == .active
        sessionEpoch = try? WidgetStore().session().accountEpoch
        self.window = window
        window.makeKeyAndVisible()
    }

    private func webView(in view: UIView) -> WKWebView? {
        if let web = view as? WKWebView { return web }
        for child in view.subviews {
            if let web = webView(in: child) { return web }
        }
        return nil
    }

    private func dismiss() {
        guard let window, !closing else { return }
        closing = true
        cover.isHidden = false
        window.endEditing(true)
        let handoff = UIViewController()
        handoff.view.backgroundColor = .systemBackground
        window.rootViewController = handoff
        primary?.makeKey()
        // appReLock checks focus synchronously. Wait through React's paint and
        // retry across a lock reload while the higher opaque window remains up.
        dismissTask = Task {
            while !Task.isCancelled, let primary, primary.windowScene != nil {
                if UIApplication.shared.applicationState == .active, let web = webView(in: primary),
                   !web.isLoading, let ready = try? await web.callAsyncJavaScript("""
                    if (document.hidden) return false;
                    window.dispatchEvent(new Event('focus'));
                    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    return !document.hidden && !!document.getElementById('root')?.firstElementChild;
                    """, arguments: [:], in: nil, contentWorld: .page) as? Bool, ready, !web.isLoading,
                   UIApplication.shared.applicationState == .active { break }
                try? await Task.sleep(for: .milliseconds(100))
            }
            guard !Task.isCancelled, self.window === window else { return }
            window.isHidden = true
            cover.removeFromSuperview()
            self.window = nil
            self.sessionEpoch = nil
            closing = false
            dismissTask = nil
        }
    }
}
