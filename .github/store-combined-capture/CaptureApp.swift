import UIKit
import WebKit

private let fixtureSource = "73744c749b66da9b1eb98ff620b7c53eda012ebe"
private let viewportSHA = "664784d98338d016a54da7fce5f0f9949915f64ccea28fe9f426e5275b2bec47"
private let fixtureOrigin = "http://localhost:43871"
private let fixtureRoutes = ["/explore": "capture=booking", "/pos": "capture=pos"]

@main
final class CaptureAppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: "Marketing Fixture", sessionRole: session.role)
        configuration.delegateClass = CaptureSceneDelegate.self
        return configuration
    }
}

final class CaptureSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = CaptureController()
        window.overrideUserInterfaceStyle = .light
        self.window = window
        window.makeKeyAndVisible()
    }
}

final class CaptureController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var web: WKWebView?
    private var target: URL?
    private var started = Date()
    private var nativeMessagesDenied = 0
    private var finished = false
    private var stableSamples = 0
    private var lastGeometry = ""
    private var captureNonce = "invalid"
    private var observedReadyWritten = false
    private var deviceLandscapeMode: Bool { ProcessInfo.processInfo.arguments.contains("--device-landscape") }
    private var requestedLandscape: Bool {
        UIDevice.current.userInterfaceIdiom == .pad && (ProcessInfo.processInfo.arguments.contains("--landscape") || deviceLandscapeMode)
    }
    private var requestedGeometry = false
    private var activeSceneObserver: NSObjectProtocol?
    private let ruleIdentifier = "reylumi.marketing.fixture." + UUID().uuidString
    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { deviceLandscapeMode ? .all : requestedLandscape ? .landscape : .portrait }
    override var preferredInterfaceOrientationForPresentation: UIInterfaceOrientation { requestedLandscape ? .landscapeRight : .portrait }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        prepareOwnedGeometryRequest()
    }
    private func prepareOwnedGeometryRequest() {
        // Explicit XCTest hardware-orientation mode never calls the app API
        // rejected by iPadOS windowing. Outcome is observed, never assumed.
        guard requestedLandscape, !deviceLandscapeMode, !requestedGeometry else { return }
        guard let window = view.window, let scene = window.windowScene else { fail("OWNED_GEOMETRY_WINDOW_NOT_ATTACHED"); return }
        guard scene.activationState == .foregroundActive else {
            if activeSceneObserver == nil {
                activeSceneObserver = NotificationCenter.default.addObserver(forName: UIScene.didActivateNotification, object: scene, queue: .main) { [weak self] _ in
                    guard let self else { return }
                    if let observer = self.activeSceneObserver { NotificationCenter.default.removeObserver(observer); self.activeSceneObserver = nil }
                    self.prepareOwnedGeometryRequest()
                }
            }
            return
        }
        setNeedsUpdateOfSupportedInterfaceOrientations()
        requestedGeometry = true
        if scene.interfaceOrientation.isLandscape && view.bounds.width > view.bounds.height { return }
        // Exactly one request after UIKit can publish its updated mask, and
        // only from a genuinely active attached own scene. No retry/fallback.
        DispatchQueue.main.async { [weak self] in
            guard let self, let window = self.view.window, let scene = window.windowScene,
                  scene.activationState == .foregroundActive else { self?.fail("OWNED_GEOMETRY_SCENE_NOT_ACTIVE"); return }
            let facts: [String: Any] = ["applicationMask": UIApplication.shared.supportedInterfaceOrientations(for: window).rawValue,
                "controllerMask": self.supportedInterfaceOrientations.rawValue, "idiom": UIDevice.current.userInterfaceIdiom.rawValue,
                "sceneActivation": scene.activationState.rawValue, "windowKey": window.isKeyWindow,
                "currentOrientation": scene.interfaceOrientation.rawValue, "requestedLandscape": self.requestedLandscape]
            self.write(facts, name: "geometry-request-\(self.captureNonce).json")
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight)) { [weak self] error in
                var detail = facts
                detail["nativeCode"] = (error as NSError).code
                detail["nativeDomain"] = (error as NSError).domain
                detail["nativeDescription"] = String(error.localizedDescription.prefix(1000))
                self?.fail("OWNED_LANDSCAPE_GEOMETRY_REFUSED", state: detail)
            }
        }
    }

    private func isOwned(_ url: URL) -> Bool {
        url.scheme == "http" && url.host == "localhost" && url.port == 43871
            && url.user == nil && url.password == nil && url.absoluteString.count < 2048
    }
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white
        overrideUserInterfaceStyle = .light
        let arguments = ProcessInfo.processInfo.arguments
        if let nonceIndex = arguments.firstIndex(of: "--capture-nonce"), arguments.indices.contains(nonceIndex + 1),
           let nonce = UUID(uuidString: arguments[nonceIndex + 1]) { captureNonce = nonce.uuidString.lowercased() }
        guard captureNonce != "invalid" else { fail("CAPTURE_NONCE_MISSING"); return }
        guard let index = arguments.firstIndex(of: "--capture-url"), arguments.indices.contains(index + 1),
              let url = URL(string: arguments[index + 1]), isOwned(url), fixtureRoutes[url.path] == url.query,
              url.fragment == nil else { fail("CAPTURE_URL_NOT_OWNED"); return }
        target = url
        started = Date()
        let rules: [[String: Any]] = [
            ["trigger": ["url-filter": "^https?://"], "action": ["type": "block"]],
            ["trigger": ["url-filter": "^http://localhost:43871/"], "action": ["type": "ignore-previous-rules"]],
            ["trigger": ["url-filter": "^wss?://"], "action": ["type": "block"]]
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: rules), let encoded = String(data: data, encoding: .utf8) else { fail("FENCE_ENCODING_FAILED"); return }
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: ruleIdentifier, encodedContentRuleList: encoded) { [weak self] rules, error in
            DispatchQueue.main.async {
                guard let self else { return }
                guard let rules, error == nil else { self.fail("FENCE_COMPILE_FAILED", state: ["nativeDomain": (error as NSError?)?.domain ?? "unknown", "nativeCode": (error as NSError?)?.code ?? 0]); return }
                self.createWebView(rules, url: url)
            }
        }
    }
    private func createWebView(_ rules: WKContentRuleList, url: URL) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.ignoresViewportScaleLimits = false
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        configuration.limitsNavigationsToAppBoundDomains = true
        configuration.userContentController.add(rules)
        // Exact product AppViewport requires this handler. This sidecar has NO
        // provider/financial/native command transport: any message is denied.
        configuration.userContentController.add(self, name: "reylumi")
        configuration.userContentController.addUserScript(WKUserScript(source: Self.networkGuard, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        guard let file = Bundle.main.url(forResource: "AppViewport", withExtension: "js"),
              let viewport = try? String(contentsOf: file, encoding: .utf8) else { fail("PRODUCT_VIEWPORT_RESOURCE_MISSING"); return }
        configuration.userContentController.addUserScript(WKUserScript(source: viewport, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let web = WKWebView(frame: .zero, configuration: configuration)
        self.web = web
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = .white
        web.scrollView.backgroundColor = .white
        web.underPageBackgroundColor = .white
        web.pageZoom = 1
        web.scrollView.pinchGestureRecognizer?.isEnabled = false
        web.scrollView.bouncesZoom = false
        web.scrollView.alwaysBounceHorizontal = false
        web.scrollView.bounces = false
        web.scrollView.isDirectionalLockEnabled = true
        web.scrollView.showsHorizontalScrollIndicator = false
        web.scrollView.showsVerticalScrollIndicator = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            web.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])
        web.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20))
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        nativeMessagesDenied += 1
        // Deliberately do not inspect, persist, relay or execute message bodies.
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, isOwned(url), action.request.httpMethod == nil || ["GET", "HEAD"].contains(action.request.httpMethod!),
              action.targetFrame?.isMainFrame != false, fixtureRoutes[url.path] == url.query, url.path == target?.path else { decisionHandler(.cancel); return }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { pollReadiness() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail("OWNED_NAVIGATION_FAILED") }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { fail("OWNED_PROVISIONAL_NAVIGATION_FAILED") }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail("WEB_CONTENT_TERMINATED") }
    private func pollReadiness() {
        guard !finished, let web else { return }
        guard Date().timeIntervalSince(started) < 75 else { fail("FIXTURE_READY_TIMEOUT"); return }
        let script = """
        ({ready:globalThis.__REYLUMI_MARKETING_READY__===true,
          documentReady:document.readyState==='complete',fonts:document.fonts.status,
          productViewport:!!document.querySelector('style[data-reylumi-app-viewport]'),
          width:innerWidth,height:innerHeight,dpr:devicePixelRatio,
          path:location.pathname+location.search,
          ownerDevice:document.querySelector('[data-owner-device]')?.getAttribute('data-owner-device')||null,
          maxTouchPoints:navigator.maxTouchPoints,userAgent:navigator.userAgent,
          footerRects:[...document.querySelectorAll('footer')].slice(0,12).map(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}}),
          saveProbe:(()=>{
            const selector='.owner-checkout[data-owner-reference] .owner-compact-toolbar [data-pos-saved-save]';
            const matches=document.querySelectorAll(selector),el=matches[0];
            if(!el)return {exists:false,matches:matches.length};
            const box=el.getBoundingClientRect(),css=getComputedStyle(el),toolbar=el.closest('.owner-compact-toolbar');
            const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT),ranges=[];let node,textNodes=0;
            while((node=walker.nextNode())){
              if(!node.textContent.trim()||node.parentElement?.closest('svg'))continue;
              const range=document.createRange();range.selectNodeContents(node);
              const visible=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0);
              if(!visible.length)continue;textNodes++;
              for(const r of visible)ranges.push({top:r.top,left:r.left,width:r.width,height:r.height});
            }
            const lines=[];for(const r of ranges)if(!lines.some(top=>Math.abs(top-r.top)<1))lines.push(r.top);
            return {exists:true,matches:matches.length,rect:{x:box.x,y:box.y,width:box.width,height:box.height},
              whiteSpace:css.whiteSpace,flexBasis:css.flexBasis,nonemptyVisibleTextNodes:textNodes,lineCount:lines.length,textRanges:ranges,
              toolbarClientWidth:toolbar?.clientWidth??null,toolbarScrollWidth:toolbar?.scrollWidth??null};
          })(),
          adapterDenied:globalThis.__marketingDenied?.length||0,blocked:globalThis.__marketingBlocked?.length||0,errors:globalThis.__marketingErrors||0})
        """
        web.evaluateJavaScript(script) { [weak self] value, error in
            guard let self, !self.finished else { return }
            guard error == nil, let state = value as? [String: Any] else { self.fail("FIXTURE_READY_EVALUATION_FAILED"); return }
            guard (state["adapterDenied"] as? Int ?? 0) == 0, (state["blocked"] as? Int ?? 0) == 0, (state["errors"] as? Int ?? 0) == 0, self.nativeMessagesDenied == 0 else { self.fail("FIXTURE_NETWORK_OR_RUNTIME_DENIAL", state: state); return }
            let geometry = "\(state["width"] ?? "")|\(state["height"] ?? "")|\(state["path"] ?? "")"
            let orientationReady = !self.requestedLandscape || (self.view.window?.windowScene?.interfaceOrientation.isLandscape == true && self.view.bounds.width > self.view.bounds.height)
            let layoutReady = state["ready"] as? Bool == true && state["documentReady"] as? Bool == true && state["fonts"] as? String == "loaded" && state["productViewport"] as? Bool == true
            let ready = orientationReady && layoutReady
            if layoutReady && geometry == self.lastGeometry { self.stableSamples += 1 } else { self.stableSamples = 0 }
            self.lastGeometry = geometry
            if layoutReady && self.stableSamples >= 3 && !self.observedReadyWritten {
                self.observedReadyWritten = true
                var observation = state
                observation["captureNonce"] = self.captureNonce
                observation["nativeWindowWidth"] = self.view.window?.bounds.width
                observation["nativeWindowHeight"] = self.view.window?.bounds.height
                observation["windowSceneOrientation"] = self.view.window?.windowScene?.interfaceOrientation.rawValue
                observation["deviceOrientation"] = UIDevice.current.orientation.rawValue
                observation["deviceLandscapeMode"] = self.deviceLandscapeMode
                observation["landscapeAccepted"] = orientationReady
                observation["finalBinaryQA"] = false
                self.write(observation, name: "capture-observed-\(self.captureNonce).json")
                web.accessibilityIdentifier = "marketing.fixture.observed.\(self.captureNonce)"
            }
            if ready && self.stableSamples >= 3 {
                self.finished = true
                var receipt = state
                receipt["status"] = "READY_ACTUAL_COMPONENT_MARKETING_PREVIEW"
                receipt["sourceSha"] = fixtureSource
                receipt["appViewportSha256"] = viewportSHA
                receipt["nativeWindowWidth"] = self.view.window?.bounds.width
                receipt["nativeWindowHeight"] = self.view.window?.bounds.height
                receipt["nativeScale"] = self.view.window?.screen.scale
                receipt["requestedLandscape"] = self.requestedLandscape
                receipt["windowSceneOrientation"] = self.view.window?.windowScene?.interfaceOrientation.rawValue
                receipt["nativeDeniedMessages"] = self.nativeMessagesDenied
                receipt["captureNonce"] = self.captureNonce
                receipt["finalBinaryQA"] = false
                receipt["physicalDevice"] = false
                self.write(receipt, name: "capture-ready-\(self.captureNonce).json")
            } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { self.pollReadiness() } }
        }
    }
    private func write(_ value: [String: Any], name: String) {
        guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
              let data = try? JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted, .sortedKeys]) else { return }
        try? data.write(to: documents.appendingPathComponent(name), options: .atomic)
    }
    private func fail(_ code: String, state: [String: Any] = [:]) {
        guard !finished else { return }; finished = true
        write(["status": "CAPTURE_BLOCKED", "code": code, "state": state, "sourceSha": fixtureSource, "captureNonce": captureNonce, "finalBinaryQA": false], name: "capture-failed-\(captureNonce).json")
    }
    private static let networkGuard = """
    (()=>{
      const own='http://localhost:43871';
      window.__marketingBlocked=[];window.__marketingErrors=0;
      const deny=kind=>{window.__marketingBlocked.push(kind);throw new TypeError('Owned marketing fixture denied network operation')};
      const allowed=(url,method='GET')=>{try{const u=new URL(typeof url==='string'||url instanceof URL?String(url):url.url,location.href);return u.origin===own&&['GET','HEAD'].includes(String(method).toUpperCase())}catch{return false}};
      const fetch=window.fetch.bind(window);window.fetch=(input,init={})=>{const method=init.method||(input instanceof Request?input.method:'GET');if(!allowed(input,method))return Promise.reject(deny('fetch'));return fetch(input,init)};
      const open=XMLHttpRequest.prototype.open,send=XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open=function(method,url,...args){if(!allowed(url,method))return deny('xhr');this.__marketingAllowed=true;return open.call(this,method,url,...args)};
      XMLHttpRequest.prototype.send=function(...args){if(!this.__marketingAllowed)return deny('xhr-send');return send.apply(this,args)};
      window.WebSocket=class{constructor(){deny('websocket')}};window.EventSource=class{constructor(){deny('eventsource')}};
      navigator.sendBeacon=()=>{window.__marketingBlocked.push('beacon');return false};
      window.open=()=>{window.__marketingBlocked.push('window-open');return null};
      addEventListener('error',()=>window.__marketingErrors++);addEventListener('unhandledrejection',()=>window.__marketingErrors++);
    })();
    """
}
