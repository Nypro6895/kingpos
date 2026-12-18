import XCTest
import WebKit
@testable import Reylumi

private final class OptionalRequestFrame: NSObject {
    @objc dynamic var request: NSURLRequest?
}

@MainActor
private final class FrameProbe: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    let received = XCTestExpectation(description: "Trusted local document posted its URL")
    var sawNavigation = false
    var documentURL: URL?

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        _ = action.sourceFrame.reylumiRequestURL
        sawNavigation = true
        decisionHandler(.allow)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        documentURL = message.frameInfo.reylumiRequestURL
        received.fulfill()
    }
}

@MainActor
final class WebFrameRequestTests: XCTestCase {
    func testMissingObjectiveCRequestHasNoSource() {
        let frame = OptionalRequestFrame()
        XCTAssertNil(WebFrameRequest.url(of: frame))
        XCTAssertNil(WebFrameRequest.url(of: NSObject()))
        let origin = URL(string: "https://reylumi.com")!
        XCTAssertFalse(ReylumiPortableBridgePolicy.trusted(origin: origin, frameURL: WebFrameRequest.url(of: frame),
            currentURL: origin, isMainFrame: true, path: "/"))
    }

    func testRequestIsReadAfreshWithoutFallingBackToTheLastSource() {
        let frame = OptionalRequestFrame()
        let url = URL(string: "reylumi-app://bundle/staff?view=today")!
        frame.request = NSURLRequest(url: url)
        XCTAssertEqual(WebFrameRequest.url(of: frame), url)
        frame.request = nil
        XCTAssertNil(WebFrameRequest.url(of: frame))
    }

    func testWebKitFirstNavigationAndCommittedMessage() async throws {
        let probe = FrameProbe()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(probe, name: "probe")
        defer { config.userContentController.removeScriptMessageHandler(forName: "probe") }
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = probe
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".html")
        let payload = "<script>window.webkit.messageHandlers.probe.postMessage('ready')</script>"
        try payload.write(to: file, atomically: true, encoding: .utf8)
        defer { try? FileManager.default.removeItem(at: file) }
        view.loadFileURL(file, allowingReadAccessTo: file)
        await fulfillment(of: [probe.received], timeout: 10)
        XCTAssertTrue(probe.sawNavigation)
        XCTAssertEqual(probe.documentURL?.resolvingSymlinksInPath(), file.resolvingSymlinksInPath())
        view.stopLoading()
    }
}
