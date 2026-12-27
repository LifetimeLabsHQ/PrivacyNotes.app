import ShortcutHook
import Tauri
import WebKit
import WidgetKit

private struct Shortcuts: Decodable {
    struct Item: Decodable { let kind, title: String }
    let shortcuts: [Item]
}

private struct ActionResponse: Encodable {
    let action: [String: String]?
}

private struct SessionHeader: Decodable {
    let v: Int
    let accountEpoch: String
    let contentEnabled: Bool
}

private struct SnapshotHeader: Decodable {
    let v: Int
    let accountEpoch: String
    let contentEpoch: String
}

enum WidgetMetaState: Equatable {
    case absent
    case disabled(accountEpoch: String)
    case locked(accountEpoch: String)
    case ready(accountEpoch: String)
}

@objc public class MobileWidgetsPlugin: Plugin {
    private static let appGroup = "group.app.privacynotes"
    private weak var webview: WKWebView?
    private var pending: (action: [String: String], receivedAt: UInt64)?
    private var lastAccountEpoch: String?
    private var lastReady = false

    private static func readJSON<T: Decodable>(_ url: URL, limit: Int) -> T? {
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? file.close() }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_size <= limit,
              let data = try? file.read(upToCount: limit + 1), data.count <= limit else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    static func readMetaState(in root: URL?) -> WidgetMetaState {
        guard let root,
              let session: SessionHeader = readJSON(root.appendingPathComponent("WidgetMeta/WidgetSession.json"), limit: 1024),
              session.v == 1, UUID(uuidString: session.accountEpoch) != nil else {
            return .absent
        }
        guard session.contentEnabled else {
            return .disabled(accountEpoch: session.accountEpoch)
        }
        guard let snapshot: SnapshotHeader = readJSON(root.appendingPathComponent("WidgetMeta/WidgetSnapshot.json"), limit: 32768),
              snapshot.v == 1, snapshot.accountEpoch == session.accountEpoch,
              UUID(uuidString: snapshot.contentEpoch) != nil else {
            return .locked(accountEpoch: session.accountEpoch)
        }
        return .ready(accountEpoch: session.accountEpoch)
    }

    // Clear pending actions on sign-out, entering lock, or account switch; on disabled or reloading an
    // already-locked vault, drop only openNote so fresh shortcut taps survive reload.
    func applyReloadState(_ state: WidgetMetaState) {
        switch state {
        case .absent:
            pending = nil
            lastAccountEpoch = nil
            lastReady = false
            NotificationCenter.default.post(name: .init("PNWidgetSessionCleared"), object: nil)
        case let .locked(accountEpoch):
            let switched = lastAccountEpoch != nil && lastAccountEpoch != accountEpoch
            if switched || lastReady || pending?.action["kind"] == "openNote" {
                pending = nil
            }
            if lastAccountEpoch != accountEpoch {
                NotificationCenter.default.post(name: .init("PNWidgetSessionCleared"), object: nil,
                                                userInfo: ["accountEpoch": accountEpoch])
            }
            lastAccountEpoch = accountEpoch
            lastReady = false
        case let .disabled(accountEpoch):
            let switched = lastAccountEpoch != nil && lastAccountEpoch != accountEpoch
            if switched || pending?.action["kind"] == "openNote" {
                pending = nil
            }
            if lastAccountEpoch != accountEpoch {
                NotificationCenter.default.post(name: .init("PNWidgetSessionCleared"), object: nil,
                                                userInfo: ["accountEpoch": accountEpoch])
            }
            lastAccountEpoch = accountEpoch
            lastReady = false
        case let .ready(accountEpoch):
            if let prev = lastAccountEpoch, prev != accountEpoch {
                pending = nil
            }
            if lastAccountEpoch != accountEpoch {
                NotificationCenter.default.post(name: .init("PNWidgetSessionCleared"), object: nil,
                                                userInfo: ["accountEpoch": accountEpoch])
            }
            lastAccountEpoch = accountEpoch
            lastReady = true
        }
    }

    public override init() {
        super.init()
        DispatchQueue.main.async { [self] in
            let center = NotificationCenter.default
            for event in ["OpenPrivacyNotesIntent", "PNWidgetShortcutHook"] {
                center.addObserver(self, selector: #selector(receive(_:)), name: .init(event), object: nil)
            }
            center.addObserver(self, selector: #selector(outbox), name: .init("pn-widget-outbox"), object: nil)
            center.addObserver(self, selector: #selector(unlocked),
                               name: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil)
            if let cold = PNWidgetShortcutHook.takeColdAction() { receive(cold) }
        }
    }

    public override func load(webview: WKWebView) {
        DispatchQueue.main.async { [weak self, weak webview] in
            if self?.webview == nil { self?.webview = webview }
        }
    }

    @objc private func unlocked() { WidgetCenter.shared.reloadAllTimelines() }

    @objc private func outbox() {
        DispatchQueue.main.async { [weak self] in
            self?.webview?.evaluateJavaScript("window.dispatchEvent(new Event('pn-widget-outbox'))")
        }
    }

    @objc private func receive(_ notification: Notification) {
        guard let info = notification.userInfo, let kind = info["kind"] as? String else { return }
        var action = ["kind": kind]
        switch kind {
        case "note", "task", "journal", "voice", "search", "checkIn": break
        case "openNote":
            guard let note = info["noteId"] as? String, UUID(uuidString: note) != nil else { return }
            action["noteId"] = note
        default: return
        }
        pending = (action, info["receivedAt"] as? UInt64 ?? clock_gettime_nsec_np(CLOCK_MONOTONIC))
        webview?.evaluateJavaScript("window.dispatchEvent(new Event('pn-widget-action'))")
    }

    @objc public func reloadWidgets(_ invoke: Invoke) {
        let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroup)
        let state = Self.readMetaState(in: root)
        DispatchQueue.main.async { [self] in
            applyReloadState(state)
            WidgetCenter.shared.reloadAllTimelines()
            invoke.resolve([String: String]())
        }
    }

    @objc public func takeAction(_ invoke: Invoke) {
        DispatchQueue.main.async { [self] in
            let slot = pending
            pending = nil
            let live = slot.flatMap { clock_gettime_nsec_np(CLOCK_MONOTONIC) - $0.receivedAt < 60 * NSEC_PER_SEC ? $0.action : nil }
            invoke.resolve(ActionResponse(action: live))
        }
    }

    @objc public func setShortcuts(_ invoke: Invoke) throws {
        let items = try invoke.parseArgs(Shortcuts.self).shortcuts
        DispatchQueue.main.async {
            let icons = ["note": "square.and.pencil", "task": "checkmark.circle", "journal": "book", "voice": "mic"]
            UIApplication.shared.shortcutItems = items.compactMap { item in
                guard let icon = icons[item.kind] else { return nil }
                return UIApplicationShortcutItem(type: item.kind, localizedTitle: item.title, localizedSubtitle: nil,
                                                 icon: UIApplicationShortcutIcon(systemImageName: icon))
            }
            invoke.resolve([String: String]())
        }
    }
}

@_cdecl("init_plugin_mobile_widgets")
public func initPlugin() -> Plugin { MobileWidgetsPlugin() }
