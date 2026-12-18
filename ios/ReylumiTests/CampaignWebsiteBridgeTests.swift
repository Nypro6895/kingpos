import XCTest
@testable import Reylumi

@MainActor
final class CampaignWebsiteBridgeTests: XCTestCase {
    func testEligibilityDoesNotNavigateAndOtherStorefrontsStayClosed() async {
        for code: String? in [nil, "US", "CAN", "VNM", "USA"] {
            for command in ["available", "open", "https://example.com", ""] {
                var opened = [URL]()
                let result = await CampaignWebsiteBridge.perform(command, isCurrent: { true },
                    storefront: { code }, open: { url in opened.append(url); return true })
                let shouldOpen = code == "USA" && command == "open"
                XCTAssertEqual(result, shouldOpen || (code == "USA" && command == "available"))
                XCTAssertEqual(opened.map(\.absoluteString), shouldOpen ? ["https://reylumi.com/campaigns"] : [])
            }
        }
    }

    func testTapRechecksStorefrontAndRejectsStaleDocuments() async {
        var checks = 0
        let lookup: () async -> String? = { checks += 1; return checks == 1 ? "USA" : "CAN" }
        let denyOpen: (URL) async -> Bool = { _ in XCTFail("Unexpected handoff"); return false }
        let initial = await CampaignWebsiteBridge.perform("available", isCurrent: { true }, storefront: lookup, open: denyOpen)
        XCTAssertTrue(initial)
        let changed = await CampaignWebsiteBridge.perform("open", isCurrent: { true }, storefront: lookup, open: denyOpen)
        XCTAssertFalse(changed)
        XCTAssertEqual(checks, 2)
        var valid = true
        let stale = await CampaignWebsiteBridge.perform("open", isCurrent: { valid },
            storefront: { valid = false; return "USA" }, open: denyOpen)
        XCTAssertFalse(stale)
    }

    func testFailureToOpenIsReported() async {
        let result = await CampaignWebsiteBridge.perform("open", isCurrent: { true },
            storefront: { "USA" }, open: { _ in false })
        XCTAssertFalse(result)
    }
}
