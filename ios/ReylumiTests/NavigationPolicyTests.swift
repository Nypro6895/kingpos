import XCTest
@testable import Reylumi

final class NavigationPolicyTests: XCTestCase {
    let policy = NavigationPolicy(origin: URL(string: "https://reylumi.com")!)
    func testBookingLinksPreserveOnlyPublicSelections() {
        let id = "00000000-0000-4000-8000-000000000200"
        for prefix in ["https://reylumi.com/book/", "https://www.reylumi.com/book/", "reylumi://book/", "reylumi-booking://book/"] {
            let path = NavigationPolicy.bookingPath(URL(string: prefix + id + "?date=2026-12-10&serviceId=" + id + "&next=%2Fadmin&token=private")!)
            let query = URLComponents(string: path!)!.queryItems!
            XCTAssertEqual(URLComponents(string: path!)!.path, "/book/" + id)
            XCTAssertEqual(query.count, 2)
            XCTAssertEqual(query.first(where: { $0.name == "date" })?.value, "2026-12-10")
        }
        for value in ["http://reylumi.com/book/", "https://evil.test/book/", "https://user@reylumi.com/book/", "https://reylumi.com:443/book/", "reylumi://admin/"] {
            XCTAssertNil(NavigationPolicy.bookingPath(URL(string: value + id)!))
        }
        for suffix in ["/more", "#fragment", "?date=a&date=b", "?source=%00", "?openIn=browser"] {
            XCTAssertNil(NavigationPolicy.bookingPath(URL(string: "https://reylumi.com/book/" + id + suffix)!))
        }
        XCTAssertNil(NavigationPolicy.bookingPath(URL(string: "reylumi://book/not-a-uuid")!))
    }

    func testCameraCheckinLinksAreStrictAndDoNotCarryIdentity() {
        let id = "00000000-0000-4000-8000-000000000200"
        for value in ["https://reylumi.com/check-in/\(id)", "https://www.reylumi.com/check-in/\(id)/", "reylumi://check-in/\(id)"] {
            XCTAssertEqual(NavigationPolicy.personalCheckinPath(URL(string: value)!), "/qr?entry=\(id)")
        }
        for value in ["http://reylumi.com/check-in/\(id)", "https://evil.test/check-in/\(id)", "https://reylumi.com:443/check-in/\(id)", "https://user@reylumi.com/check-in/\(id)", "https://reylumi.com/check-in/not-a-uuid", "https://reylumi.com/check-in/\(id)?next=/admin", "https://reylumi.com/check-in/\(id)#fragment", "https://reylumi.com/check-in/\(id)/more", "reylumi://check-in/\(id)?user=other", "reylumi://market/\(id)"] {
            XCTAssertNil(NavigationPolicy.personalCheckinPath(URL(string: value)!), value)
        }
    }
    func testGiftCardDeliveryLinksPreserveOnlyTheExactCardFragment() {
        let token = String(repeating: "0123456789abcdef", count: 4)
        for value in ["https://reylumi.com/gift-cards#card=\(token)", "reylumi://gift-cards#card=\(token)"] {
            XCTAssertEqual(NavigationPolicy.giftCardPath(URL(string: value)!), "/gift-cards#card=\(token)")
        }
        for value in [
            "http://reylumi.com/gift-cards#card=\(token)",
            "https://www.reylumi.com/gift-cards#card=\(token)",
            "https://reylumi.com.evil.test/gift-cards#card=\(token)",
            "https://user@reylumi.com/gift-cards#card=\(token)",
            "https://reylumi.com:443/gift-cards#card=\(token)",
            "https://reylumi.com/gift-cards/#card=\(token)",
            "https://reylumi.com/%67ift-cards#card=\(token)",
            "https://reylumi.com/gift-cards/claim#card=\(token)",
            "https://reylumi.com/gift-cards?order=\(token)#card=\(token)",
            "https://reylumi.com/gift-cards?#card=\(token)",
            "https://reylumi.com/gift-cards#mobile=\(token)",
            "https://reylumi.com/gift-cards#card=\(token)&mobile=\(token)",
            "https://reylumi.com/gift-cards#card=\(token)#next",
            "https://reylumi.com/gift-cards#card=\(token)&card=\(token)",
            "https://reylumi.com/gift-cards#%63ard=\(token)",
            "https://reylumi.com/gift-cards#card=%30\(token.dropFirst())",
            "https://reylumi.com/gift-cards#card=\(token.uppercased())",
            "https://reylumi.com/gift-cards#card=\(token.dropLast())",
            "https://reylumi.com/gift-cards#card=\(token)0",
            "https://reylumi.com/gift-cards#card=",
            "https://reylumi.com/gift-cards",
            "reylumi://gift-cards/#card=\(token)",
            "reylumi://gift-cards?order=\(token)#card=\(token)",
            "reylumi://gift-cards#mobile=\(token)",
            "reylumi://user@gift-cards#card=\(token)",
            "reylumi://gift-cards:443#card=\(token)",
            "reylumi://market#card=\(token)",
        ] {
            XCTAssertNil(NavigationPolicy.giftCardPath(URL(string: value)!), value)
        }
    }

    func testGiftCardHostedTaskKeepsAnExitWithoutAdmittingMobileOrPaymentLinks() {
        let token = String(repeating: "a", count: 64)
        XCTAssertTrue(policy.needsHostedTaskControls(URL(string: "https://reylumi.com/gift-cards#card=\(token)")!))
        for suffix in ["", "#mobile=\(token)", "?order=\(token)", "#card=invalid", "?next=/admin#card=\(token)"] {
            XCTAssertFalse(policy.needsHostedTaskControls(URL(string: "https://reylumi.com/gift-cards" + suffix)!))
        }
    }
    func testHostedControlsAreForExplicitTasksAcrossEveryRole() {
        XCTAssertTrue(policy.needsHostedTaskControls(URL(string: "https://reylumi.com/qr?entry=00000000-0000-4000-8000-000000000001")!))
        XCTAssertFalse(policy.needsHostedTaskControls(URL(string: "https://reylumi.com/qr?entry=invalid")!))
        for path in ["/explore", "/explore/salons/id#customer-experiences", "/explore/beauty/id/posts/post#comments", "/beauty", "/activity", "/qr", "/book/id", "/my-bookings", "/staff/scan", "/staff/scan/", "/staff/my-work", "/staff/workday", "/staff/appointments", "/staff/today", "/pos", "/pos/portable", "/reports", "/payroll", "/customers", "/services", "/salon-settings", "/settings", "/market", "/help", "/support", "/more"] {
            XCTAssertFalse(policy.needsHostedTaskControls(URL(string: "https://reylumi.com" + path)!), path)
        }
        for path in ["/security-check", "/staff/invite/token", "/booking/manage/token", "/booking-payment/token", "/check-in/token", "/visit/token", "/market/payment-return", "/support/guest/token"] {
            XCTAssertTrue(policy.needsHostedTaskControls(URL(string: "https://reylumi.com" + path)!), path)
        }
        XCTAssertFalse(policy.needsHostedTaskControls(URL(string: "https://external.invalid/login")!))
        XCTAssertFalse(policy.needsHostedTaskControls(URL(string: "https://reylumi.com/admin")!))
    }
    func testAuthenticationAndPublicSupportNeverAcquireTaskChrome() {
        for path in ["/login", "/signup", "/forgot-password", "/reset-password", "/account-recovery", "/contact-support"] {
            for suffix in ["", "/", "?next=%2Fstaff%2Ftoday", "?next=%2Fbooking-payment%2Ftoken#form", "/step"] {
                XCTAssertFalse(policy.needsHostedTaskControls(URL(string: "https://reylumi.com" + path + suffix)!), path + suffix)
            }
        }
    }

    func testWorkspacesRemainAvailable() {
        for path in ["/explore", "/beauty", "/my-bookings", "/bookings", "/staff/my-work", "/pos", "/settings", "/reports", "/payroll", "/support"] {
            let url = URL(string: "https://reylumi.com" + path)!
            XCTAssertTrue(policy.isInternal(url))
            XCTAssertFalse(policy.isExcluded(url))
        }
    }
    func testAdministrationCannotBeNavigatedTo() {
        for path in ["/admin", "/admin/users", "/ADMIN/users", "/%61dmin/users", "/api/admin/export", "/settings/recovery-back-office", "/api/pos/windows-download"] {
            XCTAssertTrue(policy.isExcluded(URL(string: "https://reylumi.com" + path)!))
        }
        XCTAssertFalse(policy.isExcluded(URL(string: "https://reylumi.com/administrator")!))
    }
    func testUntrustedOriginsAndSchemes() {
        for url in ["http://reylumi.com", "https://reylumi.com.evil.test", "https://reylumi.com:8443", "https://user@reylumi.com"] {
            XCTAssertFalse(policy.isInternal(URL(string: url)!))
        }
        XCTAssertFalse(policy.isExternalAllowed(URL(string: "javascript:alert(1)")!))
        XCTAssertTrue(policy.isExternalAllowed(URL(string: "tel:123456789")!))
    }
    func testPaymentsOpenOnlyTrustedHostedOrigins() {
        for value in ["https://checkout.stripe.com/c/pay/cs_example", "https://billing.stripe.com/p/session/example"] {
            XCTAssertTrue(policy.isSafariPayment(URL(string: value)!))
        }
        for value in ["http://checkout.stripe.com/c/pay/test", "https://checkout.stripe.com.evil.test/c/pay/test", "https://user@checkout.stripe.com", "https://checkout.stripe.com:8443", "https://reylumi.com"] {
            XCTAssertFalse(policy.isSafariPayment(URL(string: value)!))
        }
    }
    func testMarketReturnIsNavigationOnly() {
        XCTAssertTrue(NavigationPolicy.isMarketReturn(URL(string: "reylumi://market")!))
        for value in ["reylumi://market?paid=true", "reylumi://market/admin", "reylumi://admin", "reylumi://user@market", "reylumi://market#token", "https://market"] {
            XCTAssertFalse(NavigationPolicy.isMarketReturn(URL(string: value)!))
        }
    }

    func testMarketReturnRetainsOnlyValidatedSalonAndCancellationIntent() throws {
        let id = "a0000000-b000-4000-8000-000000000200"
        let scoped = try XCTUnwrap(NavigationPolicy.marketReturn(URL(string: "reylumi://market?salon=\(id)")!))
        XCTAssertEqual(scoped.salonID, id)
        XCTAssertFalse(scoped.cancelled)
        XCTAssertEqual(scoped.path, "/market?payment=received&salon=\(id)")
        let cancelled = try XCTUnwrap(NavigationPolicy.marketReturn(URL(string: "reylumi://market?cancelled=1&salon=\(id.uppercased())")!))
        XCTAssertEqual(cancelled.path, "/market?payment=cancelled&salon=\(id)")
        XCTAssertEqual(NavigationPolicy.marketReturn(URL(string: "reylumi://market?cancelled=1")!)?.path, "/market?payment=cancelled")
        XCTAssertEqual(NavigationPolicy.marketReturn(URL(string: "reylumi://market")!)?.path, "/market?payment=received")
    }

    func testMarketReturnRejectsUntrustedQueryValuesAndAmbiguousScopes() {
        let id = "00000000-0000-4000-8000-000000000200"
        for value in [
            "reylumi://market?salon=", "reylumi://market?salon=not-a-uuid",
            "reylumi://market?salon=\(id)&salon=\(id)",
            "reylumi://market?salon=\(id)&%73alon=\(id)",
            "reylumi://market?salon=\(id)&next=/admin",
            "reylumi://market?salon=\(id)&paid=true",
            "reylumi://market?payment=received", "reylumi://market?cancelled=0",
            "reylumi://market?cancelled", "reylumi://market?cancelled=1&cancelled=1",
            "reylumi://market?salon=\(id)#token", "reylumi://market:443?salon=\(id)",
            "reylumi://user@market?salon=\(id)", "https://market?salon=\(id)",
            "reylumi://market/?salon=\(id)", "reylumi://market?",
        ] {
            XCTAssertNil(NavigationPolicy.marketReturn(URL(string: value)!), value)
        }
    }

    private func challengeResponse(_ url: String = "https://reylumi.com/security-check", status: Int = 429, headers: [String: String] = [:]) -> HTTPURLResponse {
        var fields = ["Content-Type": "text/html; charset=utf-8", "x-vercel-mitigated": "challenge"]
        headers.forEach { fields[$0.key] = $0.value }
        return HTTPURLResponse(url: URL(string: url)!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: fields)!
    }

    func testOnlyRecognizedSecurityChallengeDocumentsAreAllowed() {
        for status in [403, 429] {
            XCTAssertTrue(policy.isSecurityChallengeResponse(challengeResponse(status: status), isMainFrame: true, canShowMIMEType: true))
        }
        XCTAssertTrue(policy.isSecurityChallengeResponse(challengeResponse(headers: ["x-vercel-mitigated": " Challenge "]), isMainFrame: true, canShowMIMEType: true))
        XCTAssertFalse(policy.isSecurityChallengeResponse(challengeResponse(), isMainFrame: false, canShowMIMEType: true))
        XCTAssertFalse(policy.isSecurityChallengeResponse(challengeResponse(), isMainFrame: true, canShowMIMEType: false))
        for status in [200, 401, 404, 500, 503] {
            XCTAssertFalse(policy.isSecurityChallengeResponse(challengeResponse(status: status), isMainFrame: true, canShowMIMEType: true), "status \(status)")
        }
        for headers in [
            ["x-vercel-mitigated": ""], ["x-vercel-mitigated": "deny"],
            ["x-vercel-mitigated": "challenge, deny"], ["Content-Type": "application/json"],
            ["Content-Disposition": "attachment; filename=check.html"],
        ] {
            XCTAssertFalse(policy.isSecurityChallengeResponse(challengeResponse(headers: headers), isMainFrame: true, canShowMIMEType: true), "\(headers)")
        }
        let ordinaryError = HTTPURLResponse(url: URL(string: "https://reylumi.com/security-check")!, statusCode: 429, httpVersion: nil, headerFields: ["Content-Type": "text/html"])!
        XCTAssertFalse(policy.isSecurityChallengeResponse(ordinaryError, isMainFrame: true, canShowMIMEType: true))
    }

    func testChallengeExceptionCannotExpandToOtherOriginsOrRoutes() {
        for url in [
            "http://reylumi.com/security-check", "https://reylumi.com.evil.test/security-check",
            "https://reylumi.com:8443/security-check", "https://user@reylumi.com/security-check",
            "https://reylumi.com/admin", "https://reylumi.com/api/auth/signup",
            "https://reylumi.com/signup", "https://reylumi.com/security-check/other",
        ] {
            XCTAssertFalse(policy.isSecurityChallengeResponse(challengeResponse(url), isMainFrame: true, canShowMIMEType: true), url)
        }
    }

    func testMapsDirectionsOnlyRecognizesExpectedDestinations() {
        for value in ["https://maps.apple.com/?daddr=420%206th%20St", "https://www.google.com/maps/dir/?api=1&destination=42,-88"] {
            XCTAssertTrue(policy.isMapsDirections(URL(string: value)!))
        }
        for value in ["http://maps.apple.com/?daddr=Test", "https://maps.apple.com.evil.test/?daddr=Test", "https://user@maps.apple.com/?daddr=Test", "https://maps.apple.com:8443/?daddr=Test", "https://maps.apple.com/?daddr=", "https://www.google.com/maps/dir/?destination=Test", "https://www.google.com/maps/search/?api=1&query=Test", "https://reylumi.com/?daddr=Test"] {
            XCTAssertFalse(policy.isMapsDirections(URL(string: value)!))
        }
    }
}
