import UIKit
import WebKit

/// Covers a retained Staff document before iOS snapshots it. An asynchronous
/// JavaScript event alone cannot prevent the first resumed frame showing it.
@MainActor
final class ReylumiStaffContactPrivacyCover {
    private(set) var panel: ReylumiLaunchView?
    private(set) var token: String?
    private(set) var suspended = false
    private weak var expectedWebView: WKWebView?
    private var expectedURL: URL?
    private var sensitiveDocument = false
    private weak var coveredWebView: WKWebView?
    private var previousAccessibilityHidden = false
    private var previousInteractionEnabled = true
    private var timeout: DispatchWorkItem?
    var onRetry: (() -> Void)?
    var isCovering: Bool { panel?.isHidden == false }

    static func protects(_ path: String) -> Bool {
        ["/staff/appointments", "/staff/my-work", "/staff/workday"].contains(path)
    }
    private func show(in view: UIView) {
        if panel == nil {
            let panel = ReylumiLaunchView()
            panel.accessibilityIdentifier = "reylumi.staff-contact-privacy"
            panel.accessibilityViewIsModal = true
            panel.translatesAutoresizingMaskIntoConstraints = false
            panel.onRetry = { [weak self] in self?.onRetry?() }
            view.addSubview(panel)
            NSLayoutConstraint.activate([
                panel.topAnchor.constraint(equalTo: view.topAnchor), panel.bottomAnchor.constraint(equalTo: view.bottomAnchor),
                panel.leadingAnchor.constraint(equalTo: view.leadingAnchor), panel.trailingAnchor.constraint(equalTo: view.trailingAnchor)
            ])
            self.panel = panel
        }
        guard let panel else { return }
        panel.showLoading(); view.bringSubviewToFront(panel)
        view.layoutIfNeeded()
    }
    func background(webView: WKWebView, in view: UIView) {
        observeDocumentPath(webView.url?.path)
        guard sensitiveDocument || isCovering else { return }
        hideAccessibility(webView)
        suspended = true; invalidateAcknowledgment(); show(in: view)
    }
    func foreground(webView: WKWebView, in view: UIView) -> String? {
        // A provisional destination URL does not prove that the old Staff DOM
        // was replaced. Once covered, require an ACK or a new public commit.
        observeDocumentPath(webView.url?.path)
        guard sensitiveDocument || isCovering else { return nil }
        hideAccessibility(webView)
        suspended = false; invalidateAcknowledgment(); show(in: view)
        let token = UUID().uuidString
        self.token = token; expectedWebView = webView; expectedURL = webView.url
        armTimeout(token: token)
        return token
    }
    private func armTimeout(token: String?) {
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.token == token, self.isCovering, !self.suspended else { return }
            // Older hosted code has no ACK contract. Keep contacts covered but
            // expose the existing localized error/retry instead of a deadlock.
            self.panel?.showError()
        }
        timeout = work; DispatchQueue.main.asyncAfter(deadline: .now() + 8, execute: work)
    }
    func acknowledge(_ token: String, from webView: WKWebView) {
        guard !suspended, UIApplication.shared.applicationState == .active,
              self.token == token, expectedWebView === webView, expectedURL == webView.url else { return }
        invalidateAcknowledgment()
        // The JS broker acknowledges only after withdrawal and two DOM frames;
        // never animate through the retained pre-withdrawal frame.
        hide()
    }
    func documentWillNavigate() {
        invalidateAcknowledgment()
        // A failed/cancelled document has no didFinish callback. Keep a bounded
        // error/retry path above the retained page even in that case.
        if isCovering && !suspended { armTimeout(token: nil) }
    }
    func navigationFailed() {
        invalidateAcknowledgment()
        if isCovering && !suspended { panel?.showError() }
    }
    func documentDidCommit(webView: WKWebView) {
        sensitiveDocument = Self.protects(webView.url?.path ?? "")
        guard isCovering, !sensitiveDocument else { return }
        invalidateAcknowledgment(); hide()
    }
    func observeDocumentPath(_ path: String?) {
        // Seeing Staff in this document stays sensitive through provisional
        // navigation. Only an actual new public/Owner commit replaces it.
        if Self.protects(path ?? "") { sensitiveDocument = true }
    }
    private func hideAccessibility(_ webView: WKWebView) {
        if coveredWebView !== webView {
            coveredWebView?.accessibilityElementsHidden = previousAccessibilityHidden
            coveredWebView?.isUserInteractionEnabled = previousInteractionEnabled
            previousAccessibilityHidden = webView.accessibilityElementsHidden
            previousInteractionEnabled = webView.isUserInteractionEnabled
            coveredWebView = webView
        }
        webView.accessibilityElementsHidden = true
        webView.isUserInteractionEnabled = false
    }
    private func hide() {
        panel?.isHidden = true
        coveredWebView?.accessibilityElementsHidden = previousAccessibilityHidden
        coveredWebView?.isUserInteractionEnabled = previousInteractionEnabled
        coveredWebView = nil
    }
    private func invalidateAcknowledgment() {
        timeout?.cancel(); timeout = nil; token = nil; expectedWebView = nil; expectedURL = nil
    }
    deinit { timeout?.cancel() }
}
