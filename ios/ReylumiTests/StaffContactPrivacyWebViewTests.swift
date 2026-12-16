import XCTest
import UIKit
import WebKit
import CryptoKit
@testable import Reylumi

/// Real packaged Staff UI, policy HTTP adapter and native cache; synthetic
/// authority/contacts only. Every unspecified request or command is denied.
private actor StaffContactPrivacyHTTP: ReylumiLocalHTTPClient {
    static let salon = "00000000-0000-4000-8000-000000000002"
    static let staff = "00000000-0000-4000-8000-000000000003"
    private var visible = true
    private var revision = 1
    private var offline = false
    private var holdPolicy = false
    private var heldPolicy: ((Data, HTTPURLResponse), CheckedContinuation<(Data, HTTPURLResponse), Error>)?
    private(set) var policyReads = 0
    private(set) var scheduleReads = 0
    private(set) var commands = 0
    func ownerOff() { visible = false; revision = 2 }
    func ownerOn() { visible = true; revision = 3 }
    func disconnect() { offline = true }
    func reconnect() { offline = false }
    func holdNextPolicy() { holdPolicy = true }
    func policyIsHeld() -> Bool { heldPolicy != nil }
    func releasePolicy() { if let (response, continuation) = heldPolicy { heldPolicy = nil; continuation.resume(returning: response) } }
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let url = try XCTUnwrap(request.url)
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if url.path == "/api/app-local/command" { commands += 1; throw URLError(.unsupportedURL) }
        if offline { throw URLError(.notConnectedToInternet) }
        let object: [String: Any]
        var isPolicy = false
        if url.path == "/api/app-local/context" {
            let generation = try XCTUnwrap(query.first { $0.name == "generation" }?.value)
            var context = AppLocalTestFixture.context(generation: generation, kind: "staff", workspace: Self.salon)
            var grant = try XCTUnwrap(context["grant"] as? [String: Any])
            grant["workspaceId"] = Self.salon; grant["path"] = "/staff/appointments?date=2026-12-15&view=list"; context["grant"] = grant
            context["access"] = ["ownerWorkspace": false, "staffWorkspace": true]
            context["display"] = ["name": "Fixture Staff", "language": "en", "role": "staff"]
            context["home"] = "/staff/appointments"; object = context
        } else if url.path == "/api/app-local/read" {
            let name = query.first { $0.name == "name" }?.value ?? ""
            var data: [String: Any]
            if name == "http.staff.customer-contact-policy" {
                isPolicy = true
                policyReads += 1
                let body: [String: Any] = ["salonId": Self.salon, "scope": AppLocalTestFixture.scope, "visible": visible, "revision": revision]
                data = ["status": 200, "headers": ["content-type": "application/json", "cache-control": "no-store"], "body": String(decoding: try JSONSerialization.data(withJSONObject: body), as: UTF8.self)]
            } else if name == "staff.schedule" {
                scheduleReads += 1
                data = Self.schedule(visible: visible)
            } else { throw URLError(.unsupportedURL) }
            object = ["schemaVersion": 1, "status": 200, "scope": AppLocalTestFixture.scope, "etag": "fixture-contact-\(revision)", "updatedAt": Date().timeIntervalSince1970 * 1000, "data": data]
        } else { throw URLError(.unsupportedURL) }
        let response = (try JSONSerialization.data(withJSONObject: object), HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!)
        if isPolicy && holdPolicy {
            holdPolicy = false
            return try await withCheckedThrowingContinuation { heldPolicy = (response, $0) }
        }
        return response
    }
    static func schedule(visible: Bool) -> [String: Any] {
        let empty = NSNull(), date = "2026-12-15"
        let visit: [String: Any] = ["id": "00000000-0000-4000-8000-000000000011", "bookingId": "00000000-0000-4000-8000-000000000012", "bookingUpdatedAt": "2026-12-15T18:00:00Z", "customerName": "Privacy Fixture Mai", "customerPhone": visible ? "4145550182" : empty, "customerContactVisible": visible, "price": 45, "noShowCount": 0, "noShowEligible": false, "noShowReason": empty, "startAt": date + "T19:00:00Z", "endAt": date + "T19:45:00Z", "completedAt": empty, "confirmationStatus": "confirmed", "lineStatus": "scheduled", "publicNotes": "Keep this fixture note", "serviceName": "Fixture Manicure", "serviceNote": empty, "status": "confirmed", "ticketId": empty, "inspiration": empty]
        let result: [String: Any] = ["appointments": [visit], "upcomingCount": 1, "assignedServices": [], "availabilityRules": [], "bookingEnabled": false, "bookingReadiness": empty, "canViewTickets": false, "days": [["date": date, "label": "Tue, Dec 15"]], "nextAppointmentDays": ["appointments": [], "hasMore": false], "rangeStart": date, "rangeEnd": date, "selectedAppointment": empty, "salonBookingStatus": ["bookingEnabled": false, "guestBookingEnabled": false, "onlineBookingOpen": false, "onlineBookingVisible": false, "state": "booking_off"], "staff": ["displayName": "Fixture Staff", "id": staff, "jobTitle": empty, "onlineBookingEnabled": false], "timeBlocks": [], "timezone": "America/Chicago", "view": "list"]
        return ["kind": "schedule", "salonId": salon, "staffId": staff, "result": result]
    }
}

final class StaffContactPrivacyWebViewTests: XCTestCase {
    private let origin = URL(string: "https://reylumi.com")!
    private let path = "/staff/appointments?date=2026-12-15&view=list"
    private let args: [String: Any] = ["staffId": StaffContactPrivacyHTTP.staff, "date": "2026-12-15", "view": "list"]
    private var processWindow: UIWindow?
    private var processController: ReylumiLocalAppViewController?
    private var processReceiptDirectory: URL?

    @MainActor
    func testRetainedInstalledStaffDetailsAreCoveredBeforeBackgroundAndWithdrawnBeforeResumeACK() async throws {
        let bundle = try ReylumiLocalBundle.installed(), directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let http = StaffContactPrivacyHTTP(), store = ReylumiLocalReadStore(origin: origin, directory: directory, service: UUID().uuidString)
        let transport = makeTransport(bundle, store: store, http: http)
        let fence = InstalledBundleNetworkFence(); try await fence.prepare()
        let controller = ReylumiLocalAppViewController(bundle: bundle, startPath: path, transport: transport)
        try fence.install(on: controller)
        let window = try makeWindow(controller); defer { window.isHidden = true; window.rootViewController = nil }
        controller.initializeWebContentIfNeeded(); let web = try XCTUnwrap(controller.webView)
        try await openDetails(in: web); try await wait("!!document.querySelector('a[href=\"tel:4145550182\"]')", in: web)
        _ = try await web.evaluateJavaScript("window.retainedPrivacyDraft=document.createElement('input');retainedPrivacyDraft.value='Unsent fixture draft';document.body.append(retainedPrivacyDraft);true")
        await http.holdNextPolicy(); controller.foreground()
        for _ in 0..<200 { if await http.policyIsHeld() { break }; try await Task.sleep(nanoseconds: 20_000_000) }
        let held = await http.policyIsHeld(); XCTAssertTrue(held, "Hold the actual native HTTP policy grant, not a fake DOM event")
        NotificationCenter.default.post(name: UIApplication.willResignActiveNotification, object: nil)
        let panel = try XCTUnwrap(controller.view.subviews.first { $0.accessibilityIdentifier == "reylumi.staff-contact-privacy" })
        XCTAssertFalse(panel.isHidden, "Native must cover synchronously, before a suspended WebKit can process JS")
        XCTAssertTrue(controller.view.subviews.last === panel)
        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        await http.ownerOff()
        await http.releasePolicy()
        try await wait("!document.querySelector('a[href^=\"tel:\"]')", in: web)
        let retainedSnapshot = try await transport.cached(name: "staff.schedule", args: args, requestedScope: AppLocalTestFixture.scope)
        let retainedJSON = String(decoding: try JSONSerialization.data(withJSONObject: XCTUnwrap(retainedSnapshot)), as: UTF8.self)
        XCTAssertTrue(retainedJSON.contains("Privacy Fixture Mai")); XCTAssertFalse(retainedJSON.contains("4145550182"))
        NotificationCenter.default.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        for _ in 0..<200 { if panel.isHidden { break }; try await Task.sleep(nanoseconds: 20_000_000) }
        XCTAssertTrue(panel.isHidden, "ACK is independent of the fresh policy/network grant")
        XCTAssertTrue(controller.webView === web)
        let retained = try await web.evaluateJavaScript("retainedPrivacyDraft.isConnected&&retainedPrivacyDraft.value==='Unsent fixture draft'") as? Bool
        XCTAssertEqual(retained, true)
        try await wait("!document.querySelector('a[href^=\"tel:\"]')&&document.body.innerText.includes('Privacy Fixture Mai')", in: web)
        let commands = await http.commands; XCTAssertEqual(commands, 0)
        await transport.reset()
    }

    @MainActor
    func testNativeCoverRejectsOldWrongBackgroundAndReplacedDocumentACKAndPreservesOwnerRoutes() async throws {
        let bundle = try ReylumiLocalBundle.installed(), directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let http = StaffContactPrivacyHTTP(), store = ReylumiLocalReadStore(origin: origin, directory: directory, service: UUID().uuidString)
        let transport = makeTransport(bundle, store: store, http: http), fence = InstalledBundleNetworkFence()
        try await fence.prepare()
        let controller = ReylumiLocalAppViewController(bundle: bundle, startPath: path, transport: transport); try fence.install(on: controller)
        let window = try makeWindow(controller); defer { window.isHidden = true; window.rootViewController = nil }
        controller.initializeWebContentIfNeeded(); let web = try XCTUnwrap(controller.webView)
        try await wait("!!document.querySelector('.staff-visit')", in: web)
        let cover = ReylumiStaffContactPrivacyCover()
        cover.documentDidCommit(webView: web)
        cover.background(webView: web, in: controller.view)
        XCTAssertTrue(web.accessibilityElementsHidden); XCTAssertFalse(web.isUserInteractionEnabled)
        XCTAssertEqual(cover.panel?.accessibilityViewIsModal, true)
        let old = try XCTUnwrap(cover.foreground(webView: web, in: controller.view))
        cover.acknowledge(UUID().uuidString, from: web); XCTAssertTrue(cover.isCovering)
        cover.background(webView: web, in: controller.view); cover.acknowledge(old, from: web); XCTAssertTrue(cover.isCovering)
        let next = try XCTUnwrap(cover.foreground(webView: web, in: controller.view))
        cover.acknowledge(old, from: web); XCTAssertTrue(cover.isCovering)
        cover.documentWillNavigate(); cover.acknowledge(next, from: web); XCTAssertTrue(cover.isCovering)
        cover.navigationFailed(); XCTAssertFalse(try XCTUnwrap(cover.panel).isLoading)
        // A destination URL can change while old Staff DOM is still present.
        // It is not evidence of a committed public document.
        _ = try await web.evaluateJavaScript("history.pushState({},'','/help');true")
        let fresh = try XCTUnwrap(cover.foreground(webView: web, in: controller.view))
        XCTAssertTrue(cover.isCovering); XCTAssertTrue(web.accessibilityElementsHidden)
        cover.acknowledge(fresh, from: WKWebView()); XCTAssertTrue(cover.isCovering)
        cover.acknowledge(fresh, from: web); XCTAssertFalse(cover.isCovering)
        XCTAssertFalse(web.accessibilityElementsHidden); XCTAssertTrue(web.isUserInteractionEnabled)
        // Restore prior platform flags, including an already-disabled owner.
        web.accessibilityElementsHidden = true; web.isUserInteractionEnabled = false
        cover.background(webView: web, in: controller.view)
        cover.documentDidCommit(webView: web); XCTAssertFalse(cover.isCovering)
        XCTAssertTrue(web.accessibilityElementsHidden); XCTAssertFalse(web.isUserInteractionEnabled)
        for path in ["/pos", "/bookings", "/staff/today", "/market", "/settings"] { XCTAssertFalse(ReylumiStaffContactPrivacyCover.protects(path)) }
        await transport.reset()
    }

    @MainActor
    func testMissingOldHostedACKExposesBoundedRetryWithoutUncoveringOrReloadingDraft() async throws {
        let bundle = try ReylumiLocalBundle.installed(), directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let http = StaffContactPrivacyHTTP(), store = ReylumiLocalReadStore(origin: origin, directory: directory, service: UUID().uuidString)
        let transport = makeTransport(bundle, store: store, http: http), fence = InstalledBundleNetworkFence(); try await fence.prepare()
        let controller = ReylumiLocalAppViewController(bundle: bundle, startPath: path, transport: transport); try fence.install(on: controller)
        let window = try makeWindow(controller); defer { window.isHidden = true; window.rootViewController = nil }
        controller.initializeWebContentIfNeeded(); let web = try XCTUnwrap(controller.webView); try await wait("!!document.querySelector('.staff-visit')", in: web)
        let cover = ReylumiStaffContactPrivacyCover(); var retries = 0
        cover.onRetry = { retries += 1; _ = cover.foreground(webView: web, in: controller.view) }
        cover.background(webView: web, in: controller.view); let token = try XCTUnwrap(cover.foreground(webView: web, in: controller.view))
        try await Task.sleep(nanoseconds: 8_200_000_000)
        let panel = try XCTUnwrap(cover.panel); XCTAssertTrue(cover.isCovering); XCTAssertFalse(panel.isLoading)
        let retry = try XCTUnwrap(descendants(panel).compactMap { $0 as? UIButton }.first)
        XCTAssertFalse(retry.isHidden); XCTAssertGreaterThanOrEqual(retry.bounds.height, 44)
        retry.sendActions(for: .touchUpInside); XCTAssertEqual(retries, 1); XCTAssertNotEqual(cover.token, token); XCTAssertTrue(cover.isCovering)
        cover.acknowledge(token, from: web); XCTAssertTrue(cover.isCovering)
        XCTAssertTrue(controller.webView === web)
        await transport.reset()
    }

    /// These two selectors also support an external terminate/relaunch proof.
    /// Ordinary full-suite runs remain meaningful without depending on order.
    @MainActor
    func testProcessPhase1SeedAllowedStaffContactAndDurableSafeCache() async throws {
        let location = try processLocation()
        let hold = ProcessInfo.processInfo.environment["REYLUMI_PRIVACY_CROSS_PROCESS_HOLD_SEED"] == "1"
        let receipt = try await seedAllowedCache(at: location.directory, suite: location.suite, retainForExternalTermination: hold)
        try JSONSerialization.data(withJSONObject: receipt, options: [.sortedKeys]).write(to: location.directory.appendingPathComponent("process-sentinel.json"), options: .atomic)
        print("STAFF_PRIVACY_PROCESS_SEED \(ProcessInfo.processInfo.processIdentifier) \(location.directory.path)")
        if hold {
            processReceiptDirectory = location.directory
            NotificationCenter.default.addObserver(self, selector: #selector(recordStrictBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
            // External QA must observe this live PID and terminate it. This
            // extra probe is separate from the green canonical full suite.
            for _ in 0..<600 { try await Task.sleep(nanoseconds: 1_000_000_000) }
            XCTFail("External QA did not terminate the seeded host")
        }
    }

    @MainActor @objc private func recordStrictBackground() {
        guard let directory = processReceiptDirectory, let controller = processController else { return }
        let panel = controller.view.subviews.first { $0.accessibilityIdentifier == "reylumi.staff-contact-privacy" }
        let proof: [String: Any] = ["pid": Int(ProcessInfo.processInfo.processIdentifier), "applicationState": UIApplication.shared.applicationState.rawValue, "coverVisible": panel?.isHidden == false, "retainedWebView": controller.webView != nil, "accessibilityHidden": controller.webView?.accessibilityElementsHidden == true, "interactionDisabled": controller.webView?.isUserInteractionEnabled == false]
        if let bytes = try? JSONSerialization.data(withJSONObject: proof, options: [.sortedKeys]) { try? bytes.write(to: directory.appendingPathComponent("process-background.json"), options: .atomic) }
    }

    @MainActor
    func testProcessPhase2ColdOwnerOffAndOfflineReentryNeverExposeCachedContact() async throws {
        let location = try processLocation()
        let strict = ProcessInfo.processInfo.environment["REYLUMI_PRIVACY_CROSS_PROCESS"] == "1"
        let receipt: [String: Any]
        if strict {
            receipt = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: location.directory.appendingPathComponent("process-sentinel.json"))) as? [String: Any])
            XCTAssertNotEqual(receipt["pid"] as? Int, Int(ProcessInfo.processInfo.processIdentifier), "External proof requires an actually different app process")
        } else { receipt = try await seedAllowedCache(at: location.directory, suite: location.suite) }
        let bundle = try ReylumiLocalBundle.installed(), http = StaffContactPrivacyHTTP()
        await http.ownerOff(); await http.disconnect()
        let store = ReylumiLocalReadStore(origin: origin, directory: location.directory, service: location.suite)
        let defaults = try XCTUnwrap(UserDefaults(suiteName: location.suite))
        let transport = makeTransport(bundle, store: store, http: http, defaults: defaults)
        XCTAssertEqual(transport.generation, receipt["generation"] as? String, "The same persisted device generation must survive restart")
        let coldCache = try await transport.cached(name: "staff.schedule", args: args, requestedScope: AppLocalTestFixture.scope)
        let cached = try XCTUnwrap(coldCache); XCTAssertEqual(cached["etag"] as? String, "")
        let raw = String(decoding: try JSONSerialization.data(withJSONObject: cached), as: UTF8.self)
        XCTAssertFalse(raw.contains("4145550182")); XCTAssertTrue(raw.contains("Privacy Fixture Mai")); XCTAssertTrue(raw.contains("45"))
        let controller = ReylumiLocalAppViewController(bundle: bundle, startPath: path, transport: transport)
        let fence = InstalledBundleNetworkFence(); try await fence.prepare(); try fence.install(on: controller)
        // Observe every DOM change before installed app.js creates any UI.
        let configure = controller.configureWebViewForTesting
        controller.configureWebViewForTesting = { configuration in
            configure?(configuration)
            configuration.userContentController.addUserScript(WKUserScript(source: "window.__coldContactLeaks=0;window.__coldContactObserver=new MutationObserver(()=>{if(document.querySelector('a[href^=\\\"tel:\\\"]'))window.__coldContactLeaks++});__coldContactObserver.observe(document,{childList:true,subtree:true,attributes:true});", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        let window = try makeWindow(controller); defer { window.isHidden = true; window.rootViewController = nil }
        controller.initializeWebContentIfNeeded(); let web = try XCTUnwrap(controller.webView)
        try await openDetails(in: web)
        let noLeak = try await web.evaluateJavaScript("__coldContactLeaks===0&&!document.querySelector('a[href^=\"tel:\"]')&&document.body.innerText.includes('Privacy Fixture Mai')") as? Bool
        XCTAssertEqual(noLeak, true, "Cold offline UI must never briefly paint cached contacts")
        await http.reconnect()
        controller.foreground()
        for _ in 0..<200 { if await http.policyReads > 0 { break }; try await Task.sleep(nanoseconds: 20_000_000) }
        let onlineReads = await http.policyReads; XCTAssertGreaterThan(onlineReads, 0, "Policy must use the real uncached native HTTP adapter")
        try await wait("!document.querySelector('a[href^=\"tel:\"]')&&document.body.innerText.includes('Privacy Fixture Mai')", in: web)
        let count = try await web.evaluateJavaScript("window.__coldContactLeaks") as? Int; XCTAssertEqual(count, 0)
        // The OFF interval is complete. Freeze its independent leak count
        // before intentionally restoring an authorized contact projection.
        _ = try await web.evaluateJavaScript("__coldContactObserver.disconnect();window.__coldOffContactLeaks=__coldContactLeaks;true")
        let policyBeforeOn = await http.policyReads, scheduleBeforeOn = await http.scheduleReads
        await http.ownerOn(); controller.foreground()
        // A fresh read may replace the old row and close Details. Reopen the
        // existing UI rather than asserting only against a detached dialog.
        for _ in 0..<300 {
            if (try? await web.evaluateJavaScript("!!document.querySelector('a[href=\"tel:4145550182\"]')")) as? Bool == true { break }
            _ = try? await web.evaluateJavaScript("if(!document.querySelector('.staff-visit-detail-identity'))document.querySelector('.staff-visit-open')?.click();true")
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        try await wait("!!document.querySelector('a[href=\"tel:4145550182\"]')&&document.body.innerText.includes('Privacy Fixture Mai')&&document.body.innerText.includes('$45')", in: web)
        let policyAfterOn = await http.policyReads, scheduleAfterOn = await http.scheduleReads
        XCTAssertGreaterThan(policyAfterOn, policyBeforeOn)
        XCTAssertGreaterThan(scheduleAfterOn, scheduleBeforeOn, "A policy grant alone cannot restore a masked cached DTO; require a fresh native role projection")
        let offLeaks = try await web.evaluateJavaScript("window.__coldOffContactLeaks") as? Int; XCTAssertEqual(offLeaks, 0)
        let commands = await http.commands; XCTAssertEqual(commands, 0)
        print("STAFF_PRIVACY_PROCESS_RESTORE \(ProcessInfo.processInfo.processIdentifier) seeded=\(receipt["pid"] ?? "missing") \(location.directory.path)")
        let proof: [String: Any] = ["seedPID": receipt["pid"] ?? 0, "restorePID": Int(ProcessInfo.processInfo.processIdentifier), "generationPreserved": true, "contactDOMLeaks": offLeaks ?? -1, "policyHTTPReads": onlineReads, "authorizedReallowContactRestored": true, "reallowPolicyHTTPReads": policyAfterOn - policyBeforeOn, "freshScheduleReadsAfterReallow": scheduleAfterOn - scheduleBeforeOn]
        try JSONSerialization.data(withJSONObject: proof, options: [.sortedKeys]).write(to: location.directory.appendingPathComponent("process-restore.json"), options: .atomic)
        await transport.reset()
    }

    private func processLocation() throws -> (directory: URL, suite: String) {
        let env = ProcessInfo.processInfo.environment, strict = env["REYLUMI_PRIVACY_CROSS_PROCESS"] == "1"
        let run = env["REYLUMI_PRIVACY_CROSS_PROCESS_RUN_ID"] ?? (strict ? "" : UUID().uuidString)
        guard run.range(of: "^[A-Za-z0-9-]{1,80}$", options: .regularExpression) != nil else { throw URLError(.badURL) }
        let directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("StaffPrivacyProcess", isDirectory: true).appendingPathComponent(run, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        return (directory, "reylumi.tests.staff-privacy-process." + run)
    }
    @MainActor
    private func seedAllowedCache(at directory: URL, suite: String, retainForExternalTermination: Bool = false) async throws -> [String: Any] {
        let bundle = try ReylumiLocalBundle.installed(), http = StaffContactPrivacyHTTP()
        let store = ReylumiLocalReadStore(origin: origin, directory: directory, service: suite)
        await store.clear()
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        let transport = makeTransport(bundle, store: store, http: http, defaults: defaults)
        let fence = InstalledBundleNetworkFence(); try await fence.prepare()
        var controller: ReylumiLocalAppViewController? = ReylumiLocalAppViewController(bundle: bundle, startPath: path, transport: transport)
        try fence.install(on: controller!)
        let window = try makeWindow(controller!)
        controller!.initializeWebContentIfNeeded(); var web: WKWebView? = try XCTUnwrap(controller?.webView)
        try await openDetails(in: web!); try await wait("!!document.querySelector('a[href=\"tel:4145550182\"]')", in: web!)
        let cached = try await transport.cached(name: "staff.schedule", args: args, requestedScope: AppLocalTestFixture.scope)
        XCTAssertNotNil(cached)
        let raw = String(decoding: try JSONSerialization.data(withJSONObject: XCTUnwrap(cached)), as: UTF8.self)
        XCTAssertFalse(raw.contains("4145550182")); XCTAssertTrue(raw.contains("Privacy Fixture Mai"))
        let result: [String: Any] = ["pid": Int(ProcessInfo.processInfo.processIdentifier), "generation": transport.generation, "scope": AppLocalTestFixture.scope, "visibleContactProved": true, "durableCacheRedacted": true, "retainedForExternalTermination": retainForExternalTermination]
        if retainForExternalTermination {
            // Owner changes the synthetic server after the real phone was
            // loaded. Do not broadcast: actual Simulator background/resume
            // and process termination must exercise the native boundaries.
            await http.ownerOff()
            processWindow = window; processController = controller
            return result
        }
        weak var old = web
        window.isHidden = true; window.rootViewController = nil; web?.stopLoading(); web?.removeFromSuperview(); web = nil; controller = nil
        for _ in 0..<100 { if old == nil { break }; try await Task.sleep(nanoseconds: 20_000_000) }
        XCTAssertNil(old, "The allowed-contact WKWebView must be destroyed before cold restore")
        old = nil // End the weak observation only after proving deallocation.
        return result
    }

    @MainActor
    private func makeTransport(_ bundle: ReylumiLocalBundle, store: ReylumiLocalReadStore, http: StaffContactPrivacyHTTP, defaults: UserDefaults? = nil) -> ReylumiLocalAppTransport {
        ReylumiLocalAppTransport(origin: origin, manifest: bundle.manifest, store: store, client: http, defaults: defaults ?? UserDefaults(suiteName: UUID().uuidString)!, cookies: { [] })
    }
    @MainActor private func makeWindow(_ controller: UIViewController) throws -> UIWindow {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first, "Native acceptance requires the actual test-host scene")
        let window = UIWindow(windowScene: scene)
        window.frame = scene.coordinateSpace.bounds
        window.rootViewController = controller; window.makeKeyAndVisible(); controller.loadViewIfNeeded()
        window.layoutIfNeeded()
        XCTAssertEqual(window.bounds.size, scene.coordinateSpace.bounds.size, "Render at the actual iPhone/iPad scene bounds")
        return window
    }
    @MainActor private func openDetails(in web: WKWebView) async throws {
        try await wait("!!document.querySelector('.staff-visit-open')", in: web)
        _ = try await web.evaluateJavaScript("document.querySelector('.staff-visit-open').click();true")
        try await wait("!!document.querySelector('.staff-visit-detail-identity')", in: web)
    }
    @MainActor private func wait(_ expression: String, in web: WKWebView) async throws {
        for _ in 0..<300 {
            if (try? await web.evaluateJavaScript(expression)) as? Bool == true { return }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        let text = (try? await web.evaluateJavaScript("document.body.innerText")) as? String ?? "No document"
        XCTFail("Staff fixture did not reach \(expression): \(text.prefix(1000))"); throw URLError(.timedOut)
    }
    @MainActor private func descendants(_ view: UIView) -> [UIView] { view.subviews.flatMap { [$0] + descendants($0) } }
}
