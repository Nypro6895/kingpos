import UIKit
import UserNotifications
import Security
import WebKit

@MainActor
protocol ReylumiNotificationService {
    func authorization() async -> String
    func requestPermission() async throws
    func register()
    func unregister()
    func clear()
    func setBadge(_ count: Int) async throws
}

@MainActor
final class ReylumiSystemNotificationService: ReylumiNotificationService {
    func authorization() async -> String {
        switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
        case .authorized: return "authorized"
        case .provisional, .ephemeral: return "provisional"
        case .denied: return "denied"
        default: return "notDetermined"
        }
    }
    func requestPermission() async throws { _ = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) }
    func register() { UIApplication.shared.registerForRemoteNotifications() }
    func unregister() { UIApplication.shared.unregisterForRemoteNotifications() }
    func clear() { UNUserNotificationCenter.current().removeAllDeliveredNotifications(); UIApplication.shared.applicationIconBadgeNumber = 0 }
    func setBadge(_ count: Int) async throws { try await UNUserNotificationCenter.current().setBadgeCount(count) }
}

@MainActor
final class ReylumiNotifications: NSObject, UNUserNotificationCenterDelegate {
    static let changed = Notification.Name("ReylumiNotificationsChanged")
    static let destinationReady = Notification.Name("ReylumiNotificationDestination")
    static let shared = ReylumiNotifications()
    private let service: ReylumiNotificationService
    let installationID: String
    private let environment: String
    private var token: String?
    private var pendingPath: String?
    private var accountActive = false
    private var viewerID: String?
    private(set) var epoch = 0
    init(service: ReylumiNotificationService? = nil, installationID: String? = nil, environment: String? = nil) {
        self.service = service ?? ReylumiSystemNotificationService()
        self.installationID = installationID ?? (ReylumiExecutionEnvironment.isXCTestHost ? UUID().uuidString.lowercased() : Self.installationIdentifier())
        self.environment = environment ?? (Bundle.main.object(forInfoDictionaryKey: "ReylumiAPNSEnvironment") as? String ?? "")
        super.init()
    }
    func start() {
        guard !ReylumiExecutionEnvironment.isXCTestHost else { return }
        UNUserNotificationCenter.current().delegate = self
        Task { _ = await status() }
    }
    func status() async -> [String: Any] {
        let authorization = await service.authorization()
        let supported = ["development", "production"].contains(environment)
        if supported && accountActive && ["authorized", "provisional"].contains(authorization) && token == nil && !ReylumiExecutionEnvironment.isXCTestHost { service.register() }
        var result: [String: Any] = ["supported": supported, "authorization": authorization, "registered": accountActive && token != nil && ["authorized", "provisional"].contains(authorization), "installationId": installationID]
        if supported, accountActive, let token, ["authorized", "provisional"].contains(authorization) {
            result["device"] = ["installationId": installationID, "token": token, "environment": environment, "authorization": authorization, "appVersion": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""]
        }
        return result
    }
    func requestPermission(userInitiated: Bool) async throws -> [String: Any] {
        guard userInitiated, !ReylumiExecutionEnvironment.isXCTestHost, ["development", "production"].contains(environment) else { throw NSError(domain: "ReylumiNotifications", code: 403) }
        try await service.requestPermission()
        accountActive = true
        return await status()
    }
    func acceptViewer(_ viewer: String?) {
        guard let viewer, UUID(uuidString: viewer) != nil else { logout(); return }
        if let previous = viewerID, previous != viewer { logout() }
        viewerID = viewer; accountActive = true
    }
    func registered(_ bytes: Data) {
        guard accountActive else { if !ReylumiExecutionEnvironment.isXCTestHost { service.unregister() }; return }
        token = bytes.map { String(format: "%02x", $0) }.joined()
        NotificationCenter.default.post(name: Self.changed, object: nil)
    }
    func registrationFailed() { token = nil; NotificationCenter.default.post(name: Self.changed, object: nil) }
    func logout() {
        epoch += 1; token = nil; pendingPath = nil; accountActive = false; viewerID = nil
        if !ReylumiExecutionEnvironment.isXCTestHost { service.unregister(); service.clear() }
        NotificationCenter.default.post(name: Self.changed, object: nil)
    }
    func updateBadge(_ count: Int) async throws {
        guard accountActive, (0...9999).contains(count) else { throw NSError(domain: "ReylumiNotifications", code: 403) }
        let requestedEpoch = epoch
        try await service.setBadge(count)
        if requestedEpoch != epoch { try? await service.setBadge(0) }
    }
    static func destination(_ info: [AnyHashable: Any]) -> String? {
        // Never accept an href, URL or mutation command from a provider payload.
        if let text = info["notificationId"] as? String, let id = UUID(uuidString: text), info["summaryId"] == nil { return "/notifications/open/" + id.uuidString.lowercased() }
        if let text = info["summaryId"] as? String, let id = UUID(uuidString: text), info["notificationId"] == nil { return "/notifications?digest=" + id.uuidString.lowercased() }
        return nil
    }
    func consumeDestination() -> String? { let path = pendingPath; pendingPath = nil; return path }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        pendingPath = Self.destination(response.notification.request.content.userInfo)
        if pendingPath != nil { NotificationCenter.default.post(name: Self.destinationReady, object: nil) }
        completionHandler()
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        // The live inbox owns foreground presentation; avoid a duplicate sound.
        NotificationCenter.default.post(name: Self.changed, object: nil)
        completionHandler([.badge])
    }
    private static func installationIdentifier() -> String {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "com.reylumi.notification-installation.v1", kSecAttrAccount as String: "installation"]
        var lookup = query; lookup[kSecReturnData as String] = true; lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var value: CFTypeRef?
        if SecItemCopyMatching(lookup as CFDictionary, &value) == errSecSuccess, let bytes = value as? Data, let id = String(data: bytes, encoding: .utf8), UUID(uuidString: id) != nil { return id }
        let id = UUID().uuidString.lowercased()
        var item = query; item[kSecValueData as String] = Data(id.utf8); item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        _ = SecItemAdd(item as CFDictionary, nil)
        return id
    }
}

@MainActor
final class ReylumiNotificationBridge: NSObject, WKScriptMessageHandlerWithReply {
    private let origin: URL
    private let bundle: ReylumiLocalBundle?
    private let coordinator: ReylumiNotifications
    private let nonce = UUID().uuidString
    weak var webView: WKWebView?
    private var observer: NSObjectProtocol?
    init(origin: URL, bundle: ReylumiLocalBundle? = nil, coordinator: ReylumiNotifications? = nil) { self.origin = origin; self.bundle = bundle; self.coordinator = coordinator ?? .shared; super.init() }
    func install(in configuration: WKWebViewConfiguration) {
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "reylumiNotifications")
        guard let file = Bundle.main.url(forResource: "NativeNotifications", withExtension: "js"), let code = try? String(contentsOf: file, encoding: .utf8),
              let bytes = try? JSONSerialization.data(withJSONObject: ["version": 1, "nonce": nonce]), let json = String(data: bytes, encoding: .utf8) else { return }
        configuration.userContentController.addUserScript(WKUserScript(source: "window.__reylumiNotificationHost=\(json);\n" + code, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        observer = NotificationCenter.default.addObserver(forName: ReylumiNotifications.changed, object: nil, queue: .main) { [weak self] _ in
            self?.webView?.evaluateJavaScript("window.dispatchEvent(new Event('reylumi:native-notifications-changed'))", completionHandler: nil)
        }
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any],
              Self.permits(isMainFrame: message.frameInfo.isMainFrame, url: message.frameInfo.reylumiRequestURL, origin: origin, bundle: bundle, version: body["version"] as? Int, nonce: body["nonce"] as? String, expectedNonce: nonce),
              let action = body["action"] as? String, ["status", "requestPermission", "setBadge", "activate", "logout"].contains(action) else { replyHandler(nil, "Notification settings are unavailable."); return }
        let epoch = coordinator.epoch
        Task { @MainActor in
            do {
                if action == "logout" { coordinator.logout(); replyHandler(["ok": true], nil); return }
                if action == "activate" {
                    guard let viewer = body["viewerId"] as? String, UUID(uuidString: viewer) != nil else { throw NSError(domain: "ReylumiNotifications", code: 400) }
                    coordinator.acceptViewer(viewer); replyHandler(["ok": true], nil); return
                }
                let result: [String: Any]
                if action == "setBadge" {
                    guard let value = body["count"] as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID(), value.doubleValue.isFinite, value.doubleValue == Double(value.intValue), (0...9999).contains(value.intValue) else { throw NSError(domain: "ReylumiNotifications", code: 400) }
                    try await coordinator.updateBadge(value.intValue); result = ["ok": true]
                }
                else if action == "requestPermission" { result = try await coordinator.requestPermission(userInitiated: body["userInitiated"] as? Bool == true) }
                else { result = await coordinator.status() }
                guard epoch == coordinator.epoch else { replyHandler(nil, "Your account changed."); return }
                replyHandler(result, nil)
            } catch { replyHandler(nil, "Could not update notification permission.") }
        }
    }
    static func permits(isMainFrame: Bool, url: URL?, origin: URL, bundle: ReylumiLocalBundle? = nil, version: Int?, nonce: String?, expectedNonce: String) -> Bool {
        guard isMainFrame, let url, version == 1, nonce == expectedNonce else { return false }
        let policy = NavigationPolicy(origin: origin)
        guard !policy.isExcluded(origin.appendingPathComponent(url.path)) else { return false }
        return policy.isInternal(url) || (bundle?.owns(url) == true && bundle?.routeExists(url.path) == true)
    }
    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }
}
