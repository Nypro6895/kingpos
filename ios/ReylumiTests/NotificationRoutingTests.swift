import XCTest
@testable import Reylumi

@MainActor
final class NotificationRoutingTests: XCTestCase {
    func testBridgeRequiresOwnedMainFrameVersionAndNonce() {
        let origin = URL(string: "https://reylumi.com")!
        func allowed(_ url: String, frame: Bool = true, nonce: String = "fixture", version: Int = 1) -> Bool {
            ReylumiNotificationBridge.permits(isMainFrame: frame, url: URL(string: url), origin: origin, version: version, nonce: nonce, expectedNonce: "fixture")
        }
        XCTAssertTrue(allowed("https://reylumi.com/settings"))
        XCTAssertFalse(allowed("https://untrusted.invalid/settings"))
        XCTAssertFalse(allowed("https://reylumi.com/settings", frame: false))
        XCTAssertFalse(allowed("https://reylumi.com/settings", nonce: "old-document"))
        XCTAssertFalse(allowed("https://reylumi.com/settings", version: 0))
        XCTAssertFalse(allowed("https://reylumi.com/admin"))
        XCTAssertFalse(allowed("file:///settings"))
    }
    func testPayloadConstructsOnlyAuthenticatedEventOrSummaryPaths() {
        let id = "10000000-0000-4000-8000-000000000001"
        XCTAssertEqual(ReylumiNotifications.destination(["notificationId": id, "url": "https://untrusted.invalid"]), "/notifications/open/" + id)
        XCTAssertEqual(ReylumiNotifications.destination(["summaryId": id]), "/notifications?digest=" + id)
        XCTAssertNil(ReylumiNotifications.destination(["notificationId": id, "summaryId": id]))
        XCTAssertNil(ReylumiNotifications.destination(["notificationId": "../admin"]))
        XCTAssertNil(ReylumiNotifications.destination(["url": "https://reylumi.com/admin"]))
    }
    func testNoPermissionPromptFromStatusAndTokenClearedAtLogout() async throws {
        let service = NotificationFixtureService()
        let subject = ReylumiNotifications(service: service, installationID: UUID().uuidString, environment: "production")
        let initial = await subject.status()
        XCTAssertEqual(initial["authorization"] as? String, "notDetermined")
        XCTAssertEqual(service.permissionRequests, 0)
        subject.acceptViewer("10000000-0000-4000-8000-000000000001")
        subject.registered(Data(repeating: 1, count: 32))
        service.permission = "authorized"
        let registered = await subject.status()
        XCTAssertEqual(registered["registered"] as? Bool, true)
        subject.logout()
        let loggedOut = await subject.status()
        XCTAssertEqual(loggedOut["registered"] as? Bool, false)
        XCTAssertEqual(subject.epoch, 1)
        XCTAssertEqual(service.permissionRequests, 0)
    }
    func testBadgeUsesCurrentActiveAccountAndBoundedInteger() async throws {
        let service = NotificationFixtureService()
        let subject = ReylumiNotifications(service: service, installationID: UUID().uuidString, environment: "production")
        subject.acceptViewer("10000000-0000-4000-8000-000000000001")
        try await subject.updateBadge(12)
        XCTAssertEqual(service.badge, 12)
        do { try await subject.updateBadge(10000); XCTFail("Unbounded badge accepted") } catch {}
        subject.logout()
        do { try await subject.updateBadge(3); XCTFail("Old-account badge accepted") } catch {}
    }
}
@MainActor
private final class NotificationFixtureService: ReylumiNotificationService {
    var permission = "notDetermined", permissionRequests = 0
    var badge: Int?
    func authorization() async -> String { permission }
    func requestPermission() async throws { permissionRequests += 1 }
    func register() {}
    func unregister() {}
    func clear() {}
    func setBadge(_ count: Int) async throws { badge = count }
}
