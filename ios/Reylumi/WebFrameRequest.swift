import WebKit

/// iPadOS 17 can return nil for WKFrameInfo.request before a document
/// commits. Calling the Swift nonoptional getter traps in Foundation before
/// any check on URLRequest.url can run. Read the same public Objective-C
/// property as an optional object. Never infer a source from the destination.
@MainActor
enum WebFrameRequest {
    static func url(of frame: NSObject) -> URL? {
        guard frame.responds(to: #selector(getter: WKFrameInfo.request)) else { return nil }
        let request = frame.value(forKey: #keyPath(WKFrameInfo.request)) as? NSURLRequest
        return request?.url
    }
}

extension WKFrameInfo {
    @MainActor var reylumiRequestURL: URL? { WebFrameRequest.url(of: self) }
}
