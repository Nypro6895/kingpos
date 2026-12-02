import XCTest
import UIKit
import WebKit
@testable import Reylumi

final class AppViewportTests: XCTestCase {
    @MainActor
    func testNativePageZoomAndKeyboardLayout() async throws {
        let fixture = try StartupLoopbackFixture(); defer { fixture.stop() }; try await fixture.start()
        let controller = ReylumiViewController(origin: fixture.origin)
        controller.loadViewIfNeeded()
        controller.initializeWebContentIfNeeded()
        let webView = try XCTUnwrap(controller.view.subviews.compactMap { $0 as? WKWebView }.first)
        webView.stopLoading()
        XCTAssertFalse(webView.configuration.ignoresViewportScaleLimits)
        XCTAssertEqual(webView.pageZoom, 1)
        XCTAssertNotEqual(webView.scrollView.pinchGestureRecognizer?.isEnabled, true)
        XCTAssertFalse(webView.scrollView.bouncesZoom)
        XCTAssertFalse(webView.scrollView.alwaysBounceHorizontal)
        XCTAssertFalse(webView.scrollView.bounces)
        XCTAssertTrue(webView.scrollView.isDirectionalLockEnabled)
        XCTAssertTrue(webView.scrollView.isScrollEnabled)
        controller.view.setNeedsLayout(); controller.view.layoutIfNeeded()
        XCTAssertFalse(webView.scrollView.showsHorizontalScrollIndicator)
        XCTAssertFalse(webView.scrollView.showsVerticalScrollIndicator)
        XCTAssertEqual(webView.scrollView.contentInsetAdjustmentBehavior, .never)
        XCTAssertTrue(controller.view.constraints.contains { constraint in
            (constraint.firstItem as? WKWebView) === webView
                && constraint.firstAttribute == .bottom
                && (constraint.secondItem as? UILayoutGuide) === controller.view.safeAreaLayoutGuide
                && constraint.secondAttribute == .bottom
        })
        let scripts = webView.configuration.userContentController.userScripts
        let expectedScripts = [
            "AppViewport": "styles.dataset.reylumiAppViewport = ''",
            "NativeBridge": "Object.defineProperty(window, '__reylumiNativePayments', {value: 1})",
            "ReceiptPrintBridge": "Object.defineProperty(window, '__reylumiReceiptPrint'",
            "PortableDeviceBridge": "const handler = window.webkit?.messageHandlers?.portableDevice;",
            "NativeNotifications": "Object.defineProperty(window, '__reylumiNativeNotifications', { configurable: false, value: Object.freeze({"
        ]
        XCTAssertEqual(scripts.count, expectedScripts.count)
        for (name, marker) in expectedScripts {
            XCTAssertEqual(scripts.filter { $0.source.contains(marker) }.count, 1, "Expected exactly one bundled \(name) script")
        }
        for script in scripts {
            XCTAssertEqual(script.injectionTime, .atDocumentStart)
            XCTAssertTrue(script.isForMainFrameOnly)
        }
    }

    @MainActor
    func testBundledViewportInWebKit() async throws {
        let fixture = try StartupLoopbackFixture(); defer { fixture.stop() }; try await fixture.start()
        let controller = ReylumiViewController(origin: fixture.origin)
        controller.loadViewIfNeeded()
        controller.initializeWebContentIfNeeded()
        let configuredView = try XCTUnwrap(controller.view.subviews.compactMap { $0 as? WKWebView }.first)
        configuredView.stopLoading()
        // Keep the bundled configuration, but isolate this local HTML fixture
        // from the production controller's navigation watchdog and requests.
        let webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 375, height: 667), configuration: configuredView.configuration)
        let host = UIViewController()
        host.view.addSubview(webView)
        let window = UIWindow(frame: webView.frame)
        if let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene { window.windowScene = scene }
        window.rootViewController = host
        window.makeKeyAndVisible()
        XCTAssertTrue(window.isKeyWindow, "Viewport acceptance requires the foreground WebKit fixture")
        host.view.layoutIfNeeded()
        defer { window.isHidden = true; window.rootViewController = nil; webView.stopLoading() }
        let loaded = expectation(description: "Viewport fixture loaded")
        let navigation = ViewportNavigationDelegate(loaded: loaded)
        webView.navigationDelegate = navigation
        webView.loadHTMLString("""
            <!doctype html><html><head><meta name="viewport" content="width=980">
            <style>body{margin:0}input{font-size:12px}#amount{font-size:36px}</style>
            </head><body><input id="email" type="email"><input id="amount" type="number"></body></html>
            """, baseURL: fixture.origin)
        await fulfillment(of: [loaded], timeout: 30)
        if !navigation.finished {
            print("REYLUMI_VIEWPORT_DIAGNOSTIC key=\(window.isKeyWindow) scene=\(String(describing: window.windowScene?.activationState)) loading=\(webView.isLoading) failure=\(String(describing: navigation.failure)) terminated=\(navigation.terminated)")
        }
        XCTAssertTrue(navigation.finished, "The local HTML must finish loading before viewport acceptance")
        XCTAssertNil(navigation.failure)
        XCTAssertFalse(navigation.terminated)
        let checked = expectation(description: "WebKit viewport checked")
        webView.evaluateJavaScript("""
            ({viewport:document.querySelector('meta[name="viewport"]').content,
              scale:visualViewport.scale, width:innerWidth,
              emailFont:getComputedStyle(document.querySelector('#email')).fontSize,
              amountFont:getComputedStyle(document.querySelector('#amount')).fontSize})
            """) { result, error in
            XCTAssertNil(error)
            let values = result as? [String: Any]
            XCTAssertTrue((values?["viewport"] as? String)?.contains("maximum-scale=1, user-scalable=no") == true)
            XCTAssertEqual(values?["scale"] as? Double, 1)
            XCTAssertEqual(values?["width"] as? Int, 375)
            XCTAssertEqual(values?["emailFont"] as? String, "16px")
            XCTAssertEqual(values?["amountFont"] as? String, "36px")
            checked.fulfill()
        }
        await fulfillment(of: [checked], timeout: 10)
        withExtendedLifetime(navigation) {}
    }
}

private final class ViewportNavigationDelegate: NSObject, WKNavigationDelegate {
    let loaded: XCTestExpectation
    private(set) var finished = false
    private(set) var failure: String?
    private(set) var terminated = false
    init(loaded: XCTestExpectation) { self.loaded = loaded }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished = true; loaded.fulfill() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failure = error.localizedDescription }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failure = error.localizedDescription }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { terminated = true }
}
