import SwiftUI

@main
struct RoomRiseApp: App {
    var body: some Scene {
        WindowGroup {
            GameHostView()
                .ignoresSafeArea()
                .statusBarHidden(true)
                .persistentSystemOverlays(.hidden)
                .preferredColorScheme(.dark)
        }
    }
}
