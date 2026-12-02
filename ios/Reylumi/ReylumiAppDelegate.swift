import UIKit

@MainActor
final class ReylumiAppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        if !ReylumiExecutionEnvironment.isXCTestHost { ReylumiBackgroundSync.shared.registerScheduler(); ReylumiNotifications.shared.start() }
        return true
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        if !ReylumiExecutionEnvironment.isXCTestHost { ReylumiBackgroundSync.shared.schedule() }
    }
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) { ReylumiNotifications.shared.registered(deviceToken) }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) { ReylumiNotifications.shared.registrationFailed() }
}
