// The complication: only Jeff, no number. Nothing waits: his normal hat, resting. Something waits for Alex: the
// hat orange (T.stNeed's dark value) and lifted a little. A tinted or one-colour face draws him desaturated, so the
// state still shows in the lifted hat. No animation (complications draw from snapshots). The bit comes from the
// watch app (FaceStore), which hears it from the iPhone only when it changes; a tap opens the app's list.
import SwiftUI
import WidgetKit

/// The watch's distances (WatchTheme.swift W.*), which the complication is built without.
private enum W {
  static let s05: CGFloat = 2
  static let s1: CGFloat = 4
}

struct FaceEntry: TimelineEntry {
  let date: Date
  let need: Bool
}

struct FaceProvider: TimelineProvider {
  func placeholder(in _: Context) -> FaceEntry { FaceEntry(date: .now, need: false) }
  func getSnapshot(in c: Context, completion: @escaping (FaceEntry) -> Void) {
    completion(FaceEntry(date: .now, need: c.isPreview ? true : FaceStore.load()?.need ?? false))
  }
  /// One entry; the watch app reloads the timeline when the bit changes.
  func getTimeline(in _: Context, completion: @escaping (Timeline<FaceEntry>) -> Void) {
    completion(Timeline(entries: [FaceEntry(date: .now, need: FaceStore.load()?.need ?? false)], policy: .never))
  }
}

struct FaceView: View {
  let entry: FaceEntry
  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var mode

  var body: some View {
    let img = Image(entry.need ? "FaceNeed" : "FaceIdle").resizable()
      .widgetAccentedRenderingMode(.desaturated)
      .scaledToFit()
    Group {
      switch family {
      case .accessoryCorner:
        img.padding(W.s05)
      default:
        ZStack {
          AccessoryWidgetBackground()
          img.padding(W.s1)
        }
      }
    }
    .widgetURL(URL(string: "jeffwatch://list"))
    .accessibilityLabel(entry.need ? "Jeff: braucht dich" : "Jeff: nichts offen")
    .containerBackground(for: .widget) { Color.clear }
  }
}

@main
struct JeffFace: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "JeffFace", provider: FaceProvider()) { FaceView(entry: $0) }
      .configurationDisplayName("Jeff")
      .description("Jeffs Hut wird orange, wenn etwas auf dich wartet.")
      .supportedFamilies([.accessoryCircular, .accessoryCorner])
  }
}
