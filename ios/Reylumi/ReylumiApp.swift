import SwiftUI

enum ReylumiExecutionEnvironment {
    static var isXCTestHost: Bool {
        #if DEBUG
        let environment = ProcessInfo.processInfo.environment
        return environment["XCTestConfigurationFilePath"] != nil || environment["XCTestBundlePath"] != nil
            || NSClassFromString("XCTestCase") != nil || NSClassFromString("XCTest.XCTestCase") != nil
        #else
        return false
        #endif
    }
}

@main
struct ReylumiApp: App {
    @UIApplicationDelegateAdaptor(ReylumiAppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase
    @State private var marketReturnSequence = 0
    @State private var publicLinkPath: String?
    @State private var publicLinkSequence = 0
    var body: some Scene {
        WindowGroup {
            if ReylumiExecutionEnvironment.isXCTestHost {
                // XCTest constructs its explicit real WK fixtures itself. The
                // host scene must not also boot the production app/analytics.
                Color.white.ignoresSafeArea().accessibilityIdentifier("reylumi.xctest-idle")
            } else {
                ReylumiView(marketReturnSequence: marketReturnSequence, publicLinkPath: publicLinkPath, publicLinkSequence: publicLinkSequence)
                    .ignoresSafeArea(.container, edges: .bottom)
                    .ignoresSafeArea(.keyboard)
                    .background(Color.white.ignoresSafeArea())
                    .preferredColorScheme(.light)
                    .onOpenURL { url in
                        if NavigationPolicy.isMarketReturn(url) { marketReturnSequence += 1 }
                        receivePublicLink(url)
                    }
                    .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                        if let url = activity.webpageURL { receivePublicLink(url) }
                    }
            }
        }
        .onChange(of: scenePhase) { phase in
            if phase == .background, !ReylumiExecutionEnvironment.isXCTestHost { ReylumiBackgroundSync.shared.schedule() }
        }
    }
    private func receivePublicLink(_ url: URL) {
        guard let path = (NavigationPolicy.personalCheckinPath(url) ?? NavigationPolicy.bookingPath(url)) else { return }
        publicLinkPath = path; publicLinkSequence += 1
    }
}

struct ReylumiView: UIViewControllerRepresentable {
    var marketReturnSequence: Int
    var publicLinkPath: String? = nil
    var publicLinkSequence: Int = 0
    func makeUIViewController(context: Context) -> ReylumiAppContainer {
        let controller = ReylumiAppContainer()
        controller.openPublicLink(path: publicLinkPath, sequence: publicLinkSequence)
        return controller
    }
    func updateUIViewController(_ controller: ReylumiAppContainer, context: Context) {
        controller.returnToMarket(sequence: marketReturnSequence)
        controller.openPublicLink(path: publicLinkPath, sequence: publicLinkSequence)
    }
}
