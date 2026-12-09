import XCTest
import UIKit
import WebKit
import Network
@testable import Reylumi

private actor HostedReturnHTTP: ReylumiLocalHTTPClient {
    private var held: CheckedContinuation<(Data, HTTPURLResponse), Error>?
    private var heldRequest: URLRequest?
    private var shouldHold = true
    private(set) var attempts = 0
    func isHeld() -> Bool { held != nil }
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        attempts += 1
        guard request.url?.path == "/api/app-local/context" else { throw URLError(.badURL) }
        if shouldHold { heldRequest = request; return try await withCheckedThrowingContinuation { held = $0 } }
        return try response(request)
    }
    private func response(_ request: URLRequest) throws -> (Data, HTTPURLResponse) {
        let url = request.url!, generation = URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!.first { $0.name == "generation" }!.value!
        let value = AppLocalTestFixture.context(generation: generation)
        return (try JSONSerialization.data(withJSONObject: value), HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!)
    }
    func releaseFailure() { let value = held; held = nil; heldRequest = nil; value?.resume(throwing: URLError(.notConnectedToInternet)) }
    func releaseSuccess() throws { let value = held, request = heldRequest; held = nil; heldRequest = nil; if let request { value?.resume(returning: try response(request)) } }
    func allow() { shouldHold = false }
}

@MainActor
private final class HostedFixtureMessageRecorder: NSObject, WKScriptMessageHandler {
    weak var controller: ReylumiViewController?
    private var sequence = 0
    private var activeMessage: Int?
    private var callbacks = 0
    private var entries: [[String: Any]] = []
    init(_ controller: ReylumiViewController) { self.controller = controller }
    private func record(_ entry: [String: Any]) {
        entries.append(entry); if entries.count > 64 { entries.removeFirst() }
        if let data = try? JSONSerialization.data(withJSONObject: entry, options: [.sortedKeys]), let json = String(data: data, encoding: .utf8) { print("REYLUMI_HOSTED_NATIVE_TRACE \(json)") }
    }
    func didUseDestination(_ url: URL) {
        callbacks += 1
        record(["kind": "callback", "message": activeMessage.map { $0 as Any } ?? NSNull(), "path": url.path, "callbackCount": callbacks, "native": controller?.hostedNavigationIdentity ?? "nil"])
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let controller else { return }
        let body = message.body as? [String: Any], action = body?["action"] as? String
        let observed = action == "screen-ready" || action == "route-ready"
        sequence += 1; let identifier = sequence, previous = activeMessage
        if observed {
            record(["kind": "before-forward", "message": identifier, "action": action ?? "nil", "nonce": body?["nonce"] ?? NSNull(), "generation": body?["generation"] ?? NSNull(), "path": body?["path"] ?? NSNull(), "mainFrame": message.frameInfo.isMainFrame, "frameURL": message.frameInfo.request.url?.absoluteString ?? "nil", "native": controller.hostedNavigationIdentity, "time": Date().timeIntervalSince1970])
        }
        activeMessage = identifier
        // Forward the original message object exactly once to the actual handler.
        controller.userContentController(userContentController, didReceive: message)
        activeMessage = previous
        if observed { record(["kind": "after-forward", "message": identifier, "native": controller.hostedNavigationIdentity, "callbackCount": callbacks]) }
    }
    func summary() -> [[String: Any]] { entries }
}

final class LocalHostedReturnTests: XCTestCase {
    @MainActor private var fixtureRecorders: [ObjectIdentifier: HostedFixtureMessageRecorder] = [:]
    @MainActor
    func testOrdinaryAndAuthPagesHaveNoTaskChromeAndStandaloneTasksUseTextExit() async throws {
        let (bundle, directory) = try readyBundle(); defer { try? FileManager.default.removeItem(at: directory) }
        let server = try HostedReturnServer(); try await server.start(); defer { server.stop() }
        let container = ReylumiAppContainer(origin: try XCTUnwrap(server.origin), bundle: bundle)
        let window = makeWindow(container); defer { window.isHidden = true; window.rootViewController = nil }
        let local = try XCTUnwrap(container.local)
        for path in ["/staff/scan", "/staff/scan/", "/staff/scan?view=waiting", "/explore/salons/fixture#customer-experiences", "/beauty", "/payroll", "/pos", "/staff/appointments", "/settings", "/help", "/login", "/login?next=%2Fstaff%2Ftoday", "/signup", "/forgot-password", "/reset-password", "/account-recovery", "/contact-support", "/security-check", "/staff/invite/token", "/booking-payment/token", "/support/guest/token"] {
            container.openOnline(path)
            let navigation = try XCTUnwrap(container.presentedViewController as? UINavigationController)
            let hosted = try XCTUnwrap(navigation.viewControllers.first as? ReylumiViewController)
            let ordinary = !["/security-check", "/staff/invite/token", "/booking-payment/token", "/support/guest/token"].contains(path)
            XCTAssertEqual(navigation.isNavigationBarHidden, ordinary, path)
            XCTAssertEqual(hosted.navigationItem.leftBarButtonItem == nil, ordinary, path)
            if ordinary {
                hosted.onUsableDestination?(try XCTUnwrap(URL(string: "/booking-payment/token", relativeTo: server.origin)))
                XCTAssertFalse(navigation.isNavigationBarHidden)
                hosted.onUsableDestination?(try XCTUnwrap(URL(string: path, relativeTo: server.origin)))
                XCTAssertTrue(navigation.isNavigationBarHidden, path)
                XCTAssertNil(hosted.navigationItem.leftBarButtonItem, path)
                hosted.onNavigationFailure?()
                XCTAssertFalse(navigation.isNavigationBarHidden, "A failed hosted load must keep an explicit text exit")
                XCTAssertNotNil(hosted.navigationItem.leftBarButtonItem?.title)
                hosted.onUsableDestination?(try XCTUnwrap(URL(string: path, relativeTo: server.origin)))
                XCTAssertTrue(navigation.isNavigationBarHidden, "Recovery must remove temporary task chrome")
            }
            if !ordinary {
                XCTAssertNotNil(hosted.navigationItem.leftBarButtonItem?.title, "Use an explicit text exit instead of the system Done checkmark")
                hosted.onUsableDestination?(try XCTUnwrap(URL(string: "/login?next=%2Fexplore", relativeTo: server.origin)))
                XCTAssertTrue(navigation.isNavigationBarHidden, "Task chrome cannot follow the user onto an ordinary page")
                XCTAssertNil(hosted.navigationItem.leftBarButtonItem)
            }
            XCTAssertTrue(container.local === local, "Presenting a hosted tab must preserve the installed page and drafts")
            XCTAssertNotNil(hosted.onUsableDestination, "Later installed tabs must keep the verified return callback")
            for _ in 0..<100 { if !navigation.isBeingPresented { break }; try await Task.sleep(nanoseconds: 10_000_000) }
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                container.dismiss(animated: false) { continuation.resume() }
            }
        }
    }

    @MainActor
    func testAutomaticXCTestSceneCannotBootAProductionWebView() {
        XCTAssertTrue(ReylumiExecutionEnvironment.isXCTestHost)
        let roots = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).filter { !$0.isHidden }.compactMap(\.rootViewController)
        XCTAssertFalse(roots.isEmpty, "Verify the actual launched test-host scene, not an empty fixture")
        func hasProductionView(_ controller: UIViewController) -> Bool {
            controller is ReylumiAppContainer || controller is ReylumiLocalAppViewController || controller is ReylumiViewController || controller.children.contains(where: hasProductionView)
        }
        XCTAssertFalse(roots.contains(where: hasProductionView), "Explicit WK tests own their lifecycle; the automatic host must stay idle")
    }
    func testHostedReturnAcceptsOnlyCompleteOrdinaryBareRoutes() throws {
        let (bundle, directory) = try AppLocalTestFixture.bundle(); defer { try? FileManager.default.removeItem(at: directory) }
        let origin = URL(string: "https://reylumi.com")!
        XCTAssertEqual(bundle.hostedReturnPath(URL(string: "https://reylumi.com/help/check-in")!, origin: origin), "/help/check-in")
        for path in ["/help?token=private", "/help?payment=received", "/help?bookingStripe=returned", "/help?q=search", "/help#token", "/help/edit", "/help/setup", "/login", "/booking-payment/id", "/missing"] {
            XCTAssertNil(bundle.hostedReturnPath(URL(string: "https://reylumi.com" + path)!, origin: origin), path)
        }
        XCTAssertNil(bundle.hostedReturnPath(URL(string: "https://external.invalid/help")!, origin: origin))
    }

    @MainActor
    func testHostedSPAWaitsForNewRouteReadinessAndRejectsStaleNonce() async throws {
        let server = try HostedReturnServer(); try await server.start(); defer { server.stop() }
        let origin = try XCTUnwrap(server.origin), controller = ReylumiViewController(origin: origin, initialURL: origin.appendingPathComponent("login"))
        let window = makeWindow(controller); defer { window.isHidden = true; window.rootViewController = nil }
        let recorderKey = ObjectIdentifier(controller)
        var returned: [URL] = []; controller.onUsableDestination = { [weak self] url in returned.append(url); self?.fixtureRecorders[recorderKey]?.didUseDestination(url) }
        let web = try controlledHostedWeb(controller, initialURL: origin.appendingPathComponent("login"))
        try await wait("document.getElementById('route') != null", in: web)
        for _ in 0..<100 { if returned.contains(where: { $0.path == "/login" }) { break }; try await paintFixtureFrame(in: web); try await Task.sleep(nanoseconds: 10_000_000) }
        _ = try await web.evaluateJavaScript("history.pushState({},'', '/help');true")
        try await waitNativeRoute("/help", in: web, controller: controller)
        _ = try await web.evaluateJavaScript("window.webkit.messageHandlers.reylumi.postMessage({action:'route-ready',nonce:'stale',generation:1,path:'/help'});true")
        try await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertFalse(returned.contains { $0.path == "/help" }, "Changing history or an old nonce cannot dismiss authentication")
        _ = try await web.evaluateJavaScript("window.dispatchEvent(new Event('reylumi:screen-ready'));true")
        try await paintFixtureFrame(in: web); try await paintFixtureFrame(in: web)
        for _ in 0..<150 { if returned.contains(where: { $0.path == "/help" }) { break }; try await Task.sleep(nanoseconds: 10_000_000) }
        if returned.filter({ $0.path == "/help" }).count != 1 {
            await diagnoseFixture(in: web, controller: controller, reason: "SPA route was not acknowledged")
        }
        XCTAssertEqual(returned.filter { $0.path == "/help" }.count, 1)
        _ = try await web.evaluateJavaScript("window.dispatchEvent(new Event('reylumi:screen-ready'));true")
        try await paintFixtureFrame(in: web); try await paintFixtureFrame(in: web)
        try await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertEqual(returned.filter { $0.path == "/help" }.count, 1, "A ready route is acknowledged once")
    }

    @MainActor
    func testHostedViewStaysUsableUntilFreshContextAndItsInstalledFrameAreReady() async throws {
        let (bundle, directory) = try readyBundle(); defer { try? FileManager.default.removeItem(at: directory) }
        let server = try HostedReturnServer(); try await server.start(); defer { server.stop() }
        let origin = try XCTUnwrap(server.origin), http = HostedReturnHTTP()
        let transport = ReylumiLocalAppTransport(origin: origin, manifest: bundle.manifest, store: ReylumiLocalReadStore(origin: origin, directory: directory, service: "reylumi.tests.handoff." + UUID().uuidString), client: http, defaults: UserDefaults(suiteName: "reylumi.tests.handoff." + UUID().uuidString)!, cookies: { [] })
        let container = ReylumiAppContainer(origin: origin, bundle: bundle, transport: transport)
        let window = makeWindow(container); defer { window.isHidden = true; window.rootViewController = nil }
        let local = try XCTUnwrap(container.local); local.initializeWebContentIfNeeded()
        let installed = try XCTUnwrap(local.webView)
        try await wait("window.fixtureLocal===true", in: installed)
        _ = try await installed.evaluateJavaScript("window.retainedDraft=document.createElement('input');retainedDraft.value='44.25';document.body.append(retainedDraft);window.addEventListener('reylumi:app-local-context',e=>window.acceptedPath=e.detail.contextPath);window.addEventListener('reylumi:app-local-navigate',e=>{history.pushState({},'',e.detail.path);window.returnedPath=e.detail.path});true")
        container.openOnline("/login")
        let navigation = try XCTUnwrap(container.presentedViewController as? UINavigationController), hosted = try XCTUnwrap(navigation.viewControllers.first as? ReylumiViewController)
        var destinations: [String] = []
        let originalDestination = hosted.onUsableDestination
        let recorderKey = ObjectIdentifier(hosted)
        hosted.onUsableDestination = { [weak self] url in destinations.append(url.path); self?.fixtureRecorders[recorderKey]?.didUseDestination(url); originalDestination?(url) }
        let web = try controlledHostedWeb(hosted, initialURL: origin.appendingPathComponent("login"))
        try await wait("document.getElementById('route') != null", in: web)
        for _ in 0..<250 { if destinations.contains("/login"), !navigation.isBeingPresented { break }; try await paintFixtureFrame(in: web); try await Task.sleep(nanoseconds: 10_000_000) }
        XCTAssertTrue(destinations.contains("/login"), "Wait for the actual hosted native usable callback before simulating user input")
        _ = try await web.evaluateJavaScript("document.getElementById('draft').value='Unsent login';document.getElementById('route').click();true")
        try await waitNativeRoute("/help", in: web, controller: hosted)
        try await paintFixtureFrame(in: web); try await paintFixtureFrame(in: web)
        for _ in 0..<150 { if await http.isHeld() { break }; try await Task.sleep(nanoseconds: 10_000_000) }
        let held = await http.isHeld()
        if !held { await diagnoseFixture(in: web, controller: hosted, reason: "Automatic return did not request fresh context; callbacks=\(destinations)") }
        XCTAssertTrue(held, "Automatic return must validate context; callbacks=\(destinations), current=\(hosted.hostedNavigationIdentity)"); XCTAssertTrue(container.presentedViewController === navigation)
        await http.releaseFailure()
        try await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertTrue(container.presentedViewController === navigation)
        let usable = try await web.evaluateJavaScript("document.getElementById('draft').value==='Unsent login' && !document.getElementById('route').disabled") as? Bool
        XCTAssertEqual(usable, true)
        container.returnToInstalledApp(path: "/help", from: hosted)
        for _ in 0..<150 { if await http.isHeld() { break }; try await Task.sleep(nanoseconds: 10_000_000) }
        _ = try await web.evaluateJavaScript("history.replaceState({},'', '/login');true")
        try await http.releaseSuccess()
        try await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertTrue(container.presentedViewController === navigation, "A late valid result cannot close a different current hosted route")
        container.returnToInstalledApp(path: "/help", from: hosted)
        for _ in 0..<150 { if await http.isHeld() { break }; try await Task.sleep(nanoseconds: 10_000_000) }
        _ = try await web.evaluateJavaScript("document.getElementById('draft').focus();true")
        do { try await wait("document.activeElement===document.getElementById('draft') && document.activeElement.getBoundingClientRect().width>0 && document.activeElement.getBoundingClientRect().height>0", in: web) }
        catch { await diagnoseFixture(in: web, controller: hosted, reason: "Actual editable focus was not established before context release"); throw error }
        await diagnoseFixture(in: web, controller: hosted, reason: "Verified editable focus before context release")
        try await http.releaseSuccess()
        try await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertTrue(container.presentedViewController === navigation, "Typing started during the context check must not be dismissed")
        _ = try await web.evaluateJavaScript("document.getElementById('draft').blur();true")
        await http.allow(); container.returnToInstalledApp(path: "/help", from: hosted)
        for _ in 0..<250 { if container.presentedViewController == nil { break }; try await Task.sleep(nanoseconds: 10_000_000) }
        XCTAssertNil(container.presentedViewController)
        let launch = try XCTUnwrap(local.view.subviews.compactMap { $0 as? ReylumiLaunchView }.first)
        for _ in 0..<150 { if !launch.isLoading { break }; try await Task.sleep(nanoseconds: 10_000_000) }
        XCTAssertFalse(launch.isLoading, "The native public cover yields only after the returned installed view paints")
        let retained = try await installed.evaluateJavaScript("window.acceptedPath==='/help' && window.returnedPath==='/help' && window.retainedDraft.isConnected && window.retainedDraft.value==='44.25'") as? Bool
        XCTAssertEqual(retained, true)
        await transport.reset()
    }

    @MainActor
    func testHiddenHostedFixtureWaitsForVisiblePaintFramesBeforeReturning() async throws {
        let server = try HostedReturnServer(); try await server.start(); defer { server.stop() }
        let origin = try XCTUnwrap(server.origin), controller = ReylumiViewController(origin: origin, initialURL: origin.appendingPathComponent("login"))
        let window = makeWindow(controller); defer { window.isHidden = true; window.rootViewController = nil }
        let recorderKey = ObjectIdentifier(controller)
        var returned: [URL] = []; controller.onUsableDestination = { [weak self] url in returned.append(url); self?.fixtureRecorders[recorderKey]?.didUseDestination(url) }
        let web = try controlledHostedWeb(controller, initialURL: origin.appendingPathComponent("login"))
        try await wait("document.getElementById('route') != null", in: web)
        for _ in 0..<100 { if returned.contains(where: { $0.path == "/login" }) { break }; try await paintFixtureFrame(in: web); try await Task.sleep(nanoseconds: 10_000_000) }
        XCTAssertTrue(returned.contains { $0.path == "/login" }, "The actual bridge must acknowledge the initial fixture")
        _ = try await web.evaluateJavaScript("window.hostedFixtureVisibility='hidden';history.pushState({},'', '/help');true")
        try await waitNativeRoute("/help", in: web, controller: controller)
        _ = try await web.evaluateJavaScript("window.webkit.messageHandlers.reylumi.postMessage({action:'route-ready',nonce:'stale',generation:1,path:'/help'});window.dispatchEvent(new Event('reylumi:screen-ready'));true")
        try await paintFixtureFrame(in: web); try await paintFixtureFrame(in: web)
        try await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertFalse(returned.contains { $0.path == "/help" }, "Hidden pages and stale nonces cannot return to the installed app")
        _ = try await web.evaluateJavaScript("window.hostedFixtureVisibility='visible';window.dispatchEvent(new Event('reylumi:screen-ready'));true")
        XCTAssertFalse(returned.contains { $0.path == "/help" }, "A ready event alone is not a painted route")
        try await paintFixtureFrame(in: web)
        try await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertFalse(returned.contains { $0.path == "/help" }, "The first frame cannot bypass the double-frame readiness gate")
        try await paintFixtureFrame(in: web)
        for _ in 0..<150 { if returned.contains(where: { $0.path == "/help" }) { break }; try await Task.sleep(nanoseconds: 10_000_000) }
        if returned.filter({ $0.path == "/help" }).count != 1 { await diagnoseFixture(in: web, controller: controller, reason: "Visible double-frame route was not acknowledged") }
        XCTAssertEqual(returned.filter { $0.path == "/help" }.count, 1)
        _ = try await web.evaluateJavaScript("window.dispatchEvent(new Event('reylumi:screen-ready'));true")
        try await paintFixtureFrame(in: web); try await paintFixtureFrame(in: web)
        try await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertEqual(returned.filter { $0.path == "/help" }.count, 1, "Repeated painted readiness still acknowledges this route once")
    }

    @MainActor
    func testColdLaunchIgnoresSavedRouteAndDoesNotOpenHostedModal() async throws {
        let (bundle, directory) = try readyBundle(); defer { try? FileManager.default.removeItem(at: directory) }
        let origin = URL(string: "https://reylumi.com")!, routes = ReylumiOfflineRouteStore(origin: origin, service: "reylumi.tests.hint." + UUID().uuidString)
        routes.save(try XCTUnwrap(ReylumiOfflineRoute(path: "/staff/my-work", expiresAt: Date().addingTimeInterval(3600)))); defer { routes.clear() }
        let container = ReylumiAppContainer(origin: origin, bundle: bundle, offlineRoutes: routes)
        let window = makeWindow(container); defer { window.isHidden = true; window.rootViewController = nil }
        let local = try XCTUnwrap(container.local); local.initializeWebContentIfNeeded()
        try await wait("window.fixtureLocal===true", in: XCTUnwrap(local.webView))
        XCTAssertEqual(local.currentPath, "/")
        XCTAssertNil(container.presentedViewController)
        _ = try await local.webView.evaluateJavaScript("history.pushState({}, '', '/help'); true")
        NotificationCenter.default.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        XCTAssertEqual(local.currentPath, "/help", "Foreground must not apply the cold-start destination")
        XCTAssertEqual(routes.restored()?.path, "/staff/my-work", "Changing startup must not delete persisted work or leases")
    }

    @MainActor
    func testColdAndWarmBookingLinksOpenExactHostedSelection() async throws {
        let id = "00000000-0000-4000-8000-000000000200"
        for cold in [true, false] {
            let (bundle, directory) = try readyBundle(); defer { try? FileManager.default.removeItem(at: directory) }
            let server = try HostedReturnServer(); try await server.start(); defer { server.stop() }
            let container = ReylumiAppContainer(origin: try XCTUnwrap(server.origin), bundle: bundle)
            let path = "/book/" + id + "?serviceId=" + id + "&date=2026-12-10"
            XCTAssertFalse(bundle.routeExists("/book/" + id))
            if cold { container.openPublicLink(path: path, sequence: 1); XCTAssertNil(container.presentedViewController) }
            let window = makeWindow(container); defer { window.isHidden = true; window.rootViewController = nil }
            let local = try XCTUnwrap(container.local)
            if !cold { container.openPublicLink(path: path, sequence: 1) }
            var opened: ReylumiViewController?
            for _ in 0..<250 {
                if let hosted = (container.presentedViewController as? UINavigationController)?.viewControllers.first as? ReylumiViewController {
                    hosted.initializeWebContentIfNeeded()
                    let web = try XCTUnwrap(hosted.view.subviews.compactMap { $0 as? WKWebView }.first)
                    try await wait("location.pathname === '/book/" + id + "' && new URLSearchParams(location.search).get('serviceId') === '" + id + "' && new URLSearchParams(location.search).get('date') === '2026-12-10'", in: web, timeout: 45)
                    opened = hosted; break
                }
                try await Task.sleep(nanoseconds: 20_000_000)
            }
            let hosted = try XCTUnwrap(opened)
            XCTAssertTrue(container.local === local)
            XCTAssertFalse(try XCTUnwrap(hosted.navigationController).isNavigationBarHidden)
            container.openPublicLink(path: path, sequence: 1)
            XCTAssertTrue((container.presentedViewController as? UINavigationController)?.viewControllers.first === hosted)
        }
    }

    @MainActor
    func testWarmPersonalCheckinUsesHostedOnlyRouteAndPreservesInstalledController() async throws {
        let (bundle, directory) = try readyBundle(); defer { try? FileManager.default.removeItem(at: directory) }
        XCTAssertFalse(bundle.routeExists("/qr"), "The real QR capability is deliberately hosted, not a local route")
        let server = try HostedReturnServer(); try await server.start(); defer { server.stop() }
        let container = ReylumiAppContainer(origin: try XCTUnwrap(server.origin), bundle: bundle)
        let window = makeWindow(container); defer { window.isHidden = true; window.rootViewController = nil }
        let local = try XCTUnwrap(container.local)
        let entry = "00000000-0000-4000-8000-000000000001"
        container.openPersonalCheckin(path: "/qr?entry=" + entry, sequence: 1)
        let hosted = try await hostedCheckin(container, entry: entry)
        XCTAssertTrue(container.local === local, "Opening check-in must retain installed work behind the hosted task")
        XCTAssertFalse(try XCTUnwrap(hosted.navigationController).isNavigationBarHidden)
        XCTAssertNotNil(hosted.navigationItem.leftBarButtonItem?.title)
        container.openPersonalCheckin(path: "/qr?entry=00000000-0000-4000-8000-000000000002", sequence: 1)
        XCTAssertTrue((container.presentedViewController as? UINavigationController)?.viewControllers.first === hosted,
                      "A repeated delivery sequence must not replace the admitted task")
    }

    @MainActor
    func testColdPersonalCheckinWaitsForWindowThenOpensExactHostedEntry() async throws {
        let (bundle, directory) = try readyBundle(); defer { try? FileManager.default.removeItem(at: directory) }
        let server = try HostedReturnServer(); try await server.start(); defer { server.stop() }
        let container = ReylumiAppContainer(origin: try XCTUnwrap(server.origin), bundle: bundle)
        let entry = "00000000-0000-4000-8000-000000000003"
        container.openPersonalCheckin(path: "/qr?entry=" + entry, sequence: 1)
        XCTAssertNil(container.presentedViewController, "Do not lose the cold URL by presenting before a scene is attached")
        let window = makeWindow(container); defer { window.isHidden = true; window.rootViewController = nil }
        _ = try await hostedCheckin(container, entry: entry)
        XCTAssertNotNil(container.local, "The installed workspace remains available when leaving the task")
    }

    @MainActor
    func testWarmGiftDeliveryOpensHostedFragmentAndPreservesInstalledDrafts() async throws {
        let (bundle, directory) = try readyBundle(); defer { try? FileManager.default.removeItem(at: directory) }
        XCTAssertFalse(bundle.routeExists("/gift-cards"))
        let server = try HostedReturnServer(); try await server.start(); defer { server.stop() }
        let container = ReylumiAppContainer(origin: try XCTUnwrap(server.origin), bundle: bundle)
        let window = makeWindow(container); defer { window.isHidden = true; window.rootViewController = nil }
        let local = try XCTUnwrap(container.local); local.initializeWebContentIfNeeded()
        try await wait("window.fixtureLocal===true", in: XCTUnwrap(local.webView))
        _ = try await local.webView.evaluateJavaScript("window.giftDraft = 'retained'; true")
        let token = String(repeating: "a", count: 64)
        container.openGiftCard(path: "/gift-cards#mobile=" + token, sequence: 1)
        container.openGiftCard(path: "/gift-cards?order=" + token, sequence: 1)
        XCTAssertNil(container.presentedViewController, "Rejecting another token kind must not consume the valid delivery sequence")
        container.openGiftCard(path: "/gift-cards#card=" + token, sequence: 1)
        let hosted = try await hostedGiftCard(container, token: token)
        XCTAssertTrue(container.local === local)
        XCTAssertEqual(local.currentPath, "/", "Do not send a gift capability to the installed router or saved route")
        let retained = try await local.webView.evaluateJavaScript("window.giftDraft === 'retained'") as? Bool
        XCTAssertEqual(retained, true)
        XCTAssertFalse(try XCTUnwrap(hosted.navigationController).isNavigationBarHidden)
        XCTAssertNotNil(hosted.navigationItem.leftBarButtonItem?.title)
        container.openGiftCard(path: "/gift-cards#card=" + String(repeating: "b", count: 64), sequence: 1)
        XCTAssertTrue((container.presentedViewController as? UINavigationController)?.viewControllers.first === hosted)
    }

    @MainActor
    func testColdGiftDeliveryWaitsForWindowAndKeepsTheCapabilityHosted() async throws {
        let (bundle, directory) = try readyBundle(); defer { try? FileManager.default.removeItem(at: directory) }
        let server = try HostedReturnServer(); try await server.start(); defer { server.stop() }
        let container = ReylumiAppContainer(origin: try XCTUnwrap(server.origin), bundle: bundle)
        let token = String(repeating: "c", count: 64)
        container.openPersonalCheckin(path: "/qr?entry=00000000-0000-4000-8000-000000000005", sequence: 1)
        container.openGiftCard(path: "/gift-cards#card=" + token, sequence: 1)
        XCTAssertNil(container.presentedViewController, "Queue delivery in memory until the scene can present it")
        let window = makeWindow(container); defer { window.isHidden = true; window.rootViewController = nil }
        _ = try await hostedGiftCard(container, token: token)
        XCTAssertEqual(try XCTUnwrap(container.local).currentPath, "/")
    }

    @MainActor
    func testLatestIncomingLinkWinsWhenReplacingAnotherHostedTask() async throws {
        let (bundle, directory) = try readyBundle(); defer { try? FileManager.default.removeItem(at: directory) }
        let server = try HostedReturnServer(); try await server.start(); defer { server.stop() }
        let container = ReylumiAppContainer(origin: try XCTUnwrap(server.origin), bundle: bundle)
        let window = makeWindow(container); defer { window.isHidden = true; window.rootViewController = nil }
        let entry = "00000000-0000-4000-8000-000000000004"
        let first = String(repeating: "a", count: 64), latest = String(repeating: "b", count: 64)
        container.openGiftCard(path: "/gift-cards#card=" + first, sequence: 1)
        _ = try await hostedGiftCard(container, token: first)
        container.openPersonalCheckin(path: "/qr?entry=" + entry, sequence: 1)
        container.openGiftCard(path: "/gift-cards#card=" + latest, sequence: 2)
        _ = try await hostedGiftCard(container, token: latest)
        container.openGiftCard(path: "/gift-cards#card=" + first, sequence: 3)
        container.openPersonalCheckin(path: "/qr?entry=" + entry, sequence: 2)
        _ = try await hostedCheckin(container, entry: entry)
        XCTAssertEqual(try XCTUnwrap(container.local).currentPath, "/")
    }

    @MainActor
    func testNewerMarketReturnCancelsColdQueuedGiftDelivery() async throws {
        let (bundle, directory) = try AppLocalTestFixture.bundle(); defer { try? FileManager.default.removeItem(at: directory) }
        let server = try HostedReturnServer(); try await server.start(); defer { server.stop() }
        let container = ReylumiAppContainer(origin: try XCTUnwrap(server.origin), bundle: bundle)
        container.openGiftCard(path: "/gift-cards#card=" + String(repeating: "a", count: 64), sequence: 1)
        container.returnToMarket(sequence: 1)
        let hosted = try XCTUnwrap(container.children.compactMap { $0 as? ReylumiViewController }.first)
        XCTAssertEqual(hosted.queuedStartupURL?.path, "/market")
        XCTAssertNil(hosted.queuedStartupURL?.fragment)
        let window = makeWindow(container); defer { window.isHidden = true; window.rootViewController = nil }
        hosted.initializeWebContentIfNeeded()
        let web = try XCTUnwrap(hosted.view.subviews.compactMap { $0 as? WKWebView }.first)
        try await wait("location.pathname === '/market' && location.hash === '' && document.getElementById('route') != null", in: web, timeout: 45)
        XCTAssertNil(container.presentedViewController, "An older queued gift must not reopen after the market return")
    }

    @MainActor
    func testScopedCancelledMarketReturnSurvivesColdHostedStartup() throws {
        let (bundle, directory) = try AppLocalTestFixture.bundle(); defer { try? FileManager.default.removeItem(at: directory) }
        let origin = URL(string: "https://reylumi.com")!
        let container = ReylumiAppContainer(origin: origin, bundle: bundle)
        let id = "a0000000-b000-4000-8000-000000000200"
        let destination = try XCTUnwrap(NavigationPolicy.marketReturn(URL(string: "reylumi://market?salon=\(id)&cancelled=1")!))
        container.returnToMarket(sequence: 1, destination: destination)
        let hosted = try XCTUnwrap(container.children.compactMap { $0 as? ReylumiViewController }.first)
        let url = try XCTUnwrap(hosted.queuedStartupURL)
        XCTAssertEqual(url.path, "/market")
        let query = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
        XCTAssertEqual(query.first(where: { $0.name == "salon" })?.value, id)
        XCTAssertEqual(query.first(where: { $0.name == "payment" })?.value, "cancelled")
        container.returnToMarket(sequence: 1)
        XCTAssertEqual(hosted.queuedStartupURL, url, "A repeated scene update cannot replace the scoped return with an unscoped one")
    }

    @MainActor
    func testScopedMarketReturnPreservesInstalledPageAndDraft() async throws {
        let (_, directory) = try readyBundle(); defer { try? FileManager.default.removeItem(at: directory) }
        let manifestURL = directory.appendingPathComponent("manifest.json")
        var manifest = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: manifestURL)) as? [String: Any])
        var routes = try XCTUnwrap(manifest["routes"] as? [[String: Any]])
        routes.append(["path": "/market", "adapter": "market", "access": "owner"]); manifest["routes"] = routes
        try JSONSerialization.data(withJSONObject: manifest).write(to: manifestURL)
        let bundle = try ReylumiLocalBundle(directory: directory)
        let server = try HostedReturnServer(); try await server.start(); defer { server.stop() }
        let container = ReylumiAppContainer(origin: try XCTUnwrap(server.origin), bundle: bundle)
        let window = makeWindow(container); defer { window.isHidden = true; window.rootViewController = nil }
        let local = try XCTUnwrap(container.local)
        local.initializeWebContentIfNeeded()
        try await wait("window.fixtureLocal === true", in: local.webView)
        _ = try await local.webView.evaluateJavaScript("window.marketDraft = 'retained';window.addEventListener('reylumi:app-local-navigate',e=>history.pushState({},'',e.detail.path));true")
        let id = "a0000000-b000-4000-8000-000000000200"
        let destination = try XCTUnwrap(NavigationPolicy.marketReturn(URL(string: "reylumi://market?salon=\(id)&cancelled=1")!))
        container.returnToMarket(sequence: 1, destination: destination)
        try await wait("location.pathname === '/market' && new URLSearchParams(location.search).get('salon') === '" + id + "' && new URLSearchParams(location.search).get('payment') === 'cancelled'", in: local.webView)
        XCTAssertTrue(container.local === local)
        XCTAssertEqual(local.currentPath, "/market?payment=cancelled&salon=\(id)&marketReturn=1")
        let retained = try await local.webView.evaluateJavaScript("window.marketDraft === 'retained'") as? Bool
        XCTAssertEqual(retained, true)
        container.returnToMarket(sequence: 1)
        XCTAssertEqual(local.currentPath, "/market?payment=cancelled&salon=\(id)&marketReturn=1")
    }

    @MainActor
    private func hostedGiftCard(_ container: ReylumiAppContainer, token: String) async throws -> ReylumiViewController {
        try await hostedPublicTask(container, condition: "location.pathname === '/gift-cards' && location.search === '' && location.hash === '#card=" + token + "' && document.getElementById('route') != null")
    }

    @MainActor
    private func hostedPublicTask(_ container: ReylumiAppContainer, condition: String) async throws -> ReylumiViewController {
        for _ in 0..<2250 {
            if let navigation = container.presentedViewController as? UINavigationController,
               !navigation.isBeingDismissed, let hosted = navigation.viewControllers.first as? ReylumiViewController {
                hosted.initializeWebContentIfNeeded()
                let web = try XCTUnwrap(hosted.view.subviews.compactMap { $0 as? WKWebView }.first)
                if (try? await web.evaluateJavaScript(condition)) as? Bool == true { return hosted }
            }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTFail("The latest public link did not reach its hosted destination")
        throw URLError(.timedOut)
    }

    @MainActor
    private func hostedCheckin(_ container: ReylumiAppContainer, entry: String) async throws -> ReylumiViewController {
        try await hostedPublicTask(container, condition: "location.pathname === '/qr' && new URLSearchParams(location.search).get('entry') === '" + entry + "' && document.getElementById('route') != null")
    }

    private func readyBundle() throws -> (ReylumiLocalBundle, URL) {
        let (_, directory) = try AppLocalTestFixture.bundle(), url = directory.appendingPathComponent("manifest.json")
        var value = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any]); value["productionReady"] = true
        var routes = value["routes"] as! [[String: Any]]; routes.append(["path": "/", "adapter": "home", "access": "public"]); value["routes"] = routes
        try JSONSerialization.data(withJSONObject: value).write(to: url)
        return (try ReylumiLocalBundle(directory: directory), directory)
    }
    @MainActor private func makeWindow(_ controller: UIViewController) -> UIWindow {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        if let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene { window.windowScene = scene }
        window.rootViewController = controller
        // Frame/visibility assertions require a foreground fixture. A visible
        // non-key window can remain behind a preceding hosted WK test window.
        window.makeKeyAndVisible(); controller.loadViewIfNeeded()
        XCTAssertTrue(window.isKeyWindow, "Hosted frame acceptance requires the actual foreground fixture")
        return window
    }
    @MainActor private func controlledHostedWeb(_ controller: ReylumiViewController, initialURL: URL) throws -> WKWebView {
        controller.initializeWebContentIfNeeded(startNavigation: false)
        let web = try XCTUnwrap(controller.view.subviews.compactMap { $0 as? WKWebView }.first)
        XCTAssertNil(web.url, "Install the fixture clock before any document can commit its native context")
        XCTAssertFalse(web.isLoading)
        guard web.url == nil, !web.isLoading else { throw URLError(.cannotLoadFromNetwork) }
        let content = web.configuration.userContentController
        // Snapshot values rather than re-adding WKUserScript instances owned by
        // this controller. WebKit can retain their live internal script vector.
        let originalScripts = content.userScripts.map { (source: $0.source, injectionTime: $0.injectionTime, mainFrameOnly: $0.isForMainFrameOnly) }
        XCTAssertTrue(originalScripts.contains { $0.source.contains("__reylumiStartup") }, "Keep the actual production bridge installed")
        // Context can arrive at didCommit before inline HTML runs. Install the
        // fixture clock before every original document-start script instead.
        let clock = """
        window.hostedFixtureVisibility='visible';
        Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.hostedFixtureVisibility});
        const hostedFrames=new Map();let hostedFrameID=0,paintedHostedFrames=0;
        const hostedContexts=[];let hostedStartup;
        const recordHostedContext=value=>{hostedContexts.push(value);if(hostedContexts.length>32)hostedContexts.shift()};
        Object.defineProperty(window,'__reylumiStartup',{configurable:true,enumerable:true,get:()=>hostedStartup,set:value=>{
          if(typeof value?.setNavigationContext!=='function'){hostedStartup=value;return}
          const original=value.setNavigationContext,descriptors=Object.getOwnPropertyDescriptors(value);
          descriptors.setNavigationContext={...descriptors.setNavigationContext,value:function(...args){
            const context=args[0];
            const observation={nonce:context?.nonce,generation:context?.generation,origin:context?.origin,debugOrigin:window.__reylumiDebugLocalOrigin,locationOrigin:location.origin,path:location.pathname,visibility:document.visibilityState,time:performance.now(),queued:hostedFrames.size,painted:paintedHostedFrames};
            try{const result=Reflect.apply(original,this===hostedStartup?value:this,args);recordHostedContext({...observation,result});return result}
            catch(error){recordHostedContext({...observation,error:String(error)});throw error}
          }};hostedStartup=Object.freeze(Object.defineProperties({},descriptors));
        }});
        window.requestAnimationFrame=callback=>{const id=++hostedFrameID;hostedFrames.set(id,callback);return id};
        window.cancelAnimationFrame=id=>hostedFrames.delete(id);
        window.paintHostedFixtureFrame=()=>{const batch=Array.from(hostedFrames.values());hostedFrames.clear();paintedHostedFrames++;for(const callback of batch)callback(performance.now());return batch.length};
        window.hostedFixtureFrameState=()=>({installedAt:'document-start',queued:hostedFrames.size,painted:paintedHostedFrames,readyState:document.readyState,contexts:hostedContexts.slice()});
        """
        content.removeAllUserScripts()
        content.addUserScript(WKUserScript(source: clock, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        for script in originalScripts {
            // All scripts installed by ReylumiViewController and its bridges
            // use this same default page content world.
            content.addUserScript(WKUserScript(source: script.source, injectionTime: script.injectionTime, forMainFrameOnly: script.mainFrameOnly))
        }
        XCTAssertEqual(content.userScripts.count, originalScripts.count + 1)
        XCTAssertEqual(content.userScripts.dropFirst().map { $0.source }, originalScripts.map { $0.source })
        let recorder = HostedFixtureMessageRecorder(controller)
        fixtureRecorders[ObjectIdentifier(controller)] = recorder
        content.removeScriptMessageHandler(forName: "reylumi")
        content.add(recorder, name: "reylumi")
        XCTAssertNotNil(web.load(URLRequest(url: initialURL)))
        return web
    }
    @MainActor private func diagnoseFixture(in web: WKWebView, controller: ReylumiViewController, reason: String) async {
        let state = try? await web.evaluateJavaScript("JSON.stringify({visibility:document.visibilityState,readyState:document.readyState,path:location.pathname,focused:document.hasFocus(),activeTag:document.activeElement?.tagName,activeId:document.activeElement?.id,activeRect:document.activeElement?{width:document.activeElement.getBoundingClientRect().width,height:document.activeElement.getBoundingClientRect().height}:null,startupBridge:!!window.__reylumiStartup,clock:window.hostedFixtureFrameState?.()})")
        print("REYLUMI_HOSTED_HANDOFF_DIAGNOSTIC reason=\(reason) native=\(controller.hostedNavigationIdentity) key=\(controller.view.window?.isKeyWindow ?? false) scene=\(String(describing: controller.view.window?.windowScene?.activationState)) application=\(UIApplication.shared.applicationState.rawValue) state=\(String(describing: state)) trace=\(String(describing: fixtureRecorders[ObjectIdentifier(controller)]?.summary()))")
    }
    @MainActor private func waitNativeRoute(_ path: String, in web: WKWebView, controller: ReylumiViewController) async throws {
        for _ in 0..<250 {
            let scriptPath = try? await web.evaluateJavaScript("location.pathname") as? String
            if web.url?.path == path, scriptPath == path { return }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        await diagnoseFixture(in: web, controller: controller, reason: "Native and JavaScript route did not converge to \(path)")
        XCTFail("Native and JavaScript routes must converge before the test delivers paint frames")
        throw URLError(.timedOut)
    }
    @MainActor private func wait(_ expression: String, in web: WKWebView, timeout: TimeInterval = 5) async throws {
        for _ in 0..<Int(timeout * 50) { if (try? await web.evaluateJavaScript(expression)) as? Bool == true { return }; try await Task.sleep(nanoseconds: 20_000_000) }
        XCTFail("Hosted handoff fixture did not become ready: \(expression)"); throw URLError(.timedOut)
    }
    @MainActor private func paintFixtureFrame(in web: WKWebView) async throws {
        _ = try await web.evaluateJavaScript("window.paintHostedFixtureFrame();true")
        // A frame callback may post a native message or enqueue the next frame.
        // Drain one fixture frame only; never synthesize a readiness/nonce ACK.
        try await Task.sleep(nanoseconds: 10_000_000)
    }
}

/// Loopback-only interactive HTML; no accounts, providers or real writes.
private final class HostedReturnServer {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "reylumi.tests.hosted-return")
    var origin: URL? { listener.port.flatMap { URL(string: "http://localhost:\($0.rawValue)") } }
    init() throws { let parameters = NWParameters.tcp; parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(IPv4Address("127.0.0.1")!), port: .any); listener = try NWListener(using: parameters) }
    func start() async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            let completion = HostedReturnStart(continuation)
            listener.stateUpdateHandler = { state in if case .ready = state { completion.finish(nil) }; if case .failed(let error) = state { completion.finish(error) } }
            listener.newConnectionHandler = { [weak self] connection in self?.serve(connection) }; listener.start(queue: queue)
        }
    }
    func stop() { listener.cancel() }
    private func serve(_ connection: NWConnection) {
        connection.start(queue: queue)
        connection.receive(minimumIncompleteLength: 1, maximumLength: 32768) { data, _, _, _ in
            guard data != nil else { connection.cancel(); return }
            let html = "<!doctype html><html><head><meta name='viewport' content='width=device-width'></head><body><h1>Hosted sign in</h1><input id='draft'><button id='route' onclick=\"history.pushState({},'','/help');window.dispatchEvent(new Event('reylumi:screen-ready'))\">Continue</button></body></html>"
            let bytes = Data(html.utf8), headers = Data("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: \(bytes.count)\r\nConnection: close\r\n\r\n".utf8)
            connection.send(content: headers + bytes, completion: .contentProcessed { _ in connection.cancel() })
        }
    }
}
private final class HostedReturnStart {
    private let lock = NSLock(); private var continuation: CheckedContinuation<Void, Error>?
    init(_ continuation: CheckedContinuation<Void, Error>) { self.continuation = continuation }
    func finish(_ error: Error?) { lock.lock(); let value = continuation; continuation = nil; lock.unlock(); if let error { value?.resume(throwing: error) } else { value?.resume() } }
}
