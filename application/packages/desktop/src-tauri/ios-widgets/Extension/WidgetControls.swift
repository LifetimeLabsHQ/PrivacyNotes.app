import SwiftUI
import WidgetKit

@available(iOS 18.0, *)
struct BlindDropControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "app.privacynotes.widget.blindDrop") {
            ControlWidgetButton(action: OpenBlindDropControlIntent()) {
                Label("blindDropTitle", systemImage: "tray.and.arrow.down.fill")
            }
        }
        .displayName("controlBlindDrop")
    }
}
