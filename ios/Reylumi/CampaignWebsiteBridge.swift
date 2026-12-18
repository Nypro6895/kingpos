import StoreKit
import UIKit
import WebKit

/// External advertising is available only on the US storefront. Do not infer
/// eligibility from device settings, account country, IP or the website locale.
@MainActor
final class CampaignWebsiteBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "reylumiCampaignWebsite"
    private let trusted: (WKWebView, URL) -> Bool
    private var opening = false

    init(trusted: @escaping (WKWebView, URL) -> Bool) {
        self.trusted = trusted
    }

    static func perform(_ command: String,
                        isCurrent: () -> Bool,
                        storefront: () async -> String?,
                        open: (URL) async -> Bool) async -> Bool {
        guard command == "available" || command == "open", isCurrent(),
              await storefront() == "USA", isCurrent() else { return false }
        if command == "available" { return true }
        // No payment session, caller-supplied destination or authentication token.
        guard let destination = URL(string: "https://reylumi.com/campaigns") else { return false }
        return await open(destination)
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.name == Self.name, message.frameInfo.isMainFrame,
              let source = message.frameInfo.reylumiRequestURL, let view = message.webView,
              let current = view.url, trusted(view, source), trusted(view, current),
              let command = message.body as? String,
              command != "open" || !opening else { replyHandler(false, nil); return }
        if command == "open" { opening = true }
        Task { @MainActor [weak view] in
            defer { if command == "open" { opening = false } }
            let result = await Self.perform(command, isCurrent: {
                guard let view, current == view.url, self.trusted(view, current) else { return false }
                return command != "open" || (view.window != nil && UIApplication.shared.applicationState == .active)
            }, storefront: {
                await Storefront.current?.countryCode
            }, open: { url in
                await UIApplication.shared.open(url, options: [:])
            })
            replyHandler(result, nil)
        }
    }
}
