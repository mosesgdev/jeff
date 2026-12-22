// Debug builds only: the complication's look (JeffWatchWidget/FaceView.swift) in both states, full colour and as a
// tinted face would draw it, for Simulator screenshots (the Simulator cannot put a complication on a face from a
// script). The tinted row uses WidgetKit's own desaturated rendering approximated by luminance.
#if DEBUG
import SwiftUI

struct FaceGallery: View {
  var body: some View {
    ScrollView {
      VStack(spacing: 10) {
        Text("Komplikation").font(.headline)
        row("Farbig", tinted: false)
        row("Getönt", tinted: true)
      }
    }
  }

  private func row(_ title: String, tinted: Bool) -> some View {
    VStack(spacing: 4) {
      Text(title).font(.footnote).foregroundStyle(W.ink2)
      HStack(spacing: 14) {
        ForEach([false, true], id: \.self) { need in
          VStack(spacing: 3) {
            ZStack {
              Circle().fill(Color(white: 0.11))
              Image(need ? "FaceNeed" : "FaceIdle").resizable().scaledToFit().padding(5)
                .modifier(Tint(on: tinted))
            }
            .frame(width: 54, height: 54)
            Text(need ? "Braucht dich" : "Ruhig").font(.system(size: 11)).foregroundStyle(W.ink2)
          }
        }
      }
    }
  }
}

private struct Tint: ViewModifier {
  let on: Bool
  func body(content: Content) -> some View {
    if on { content.grayscale(1).colorMultiply(Color(hex: "#9fd3ff")) } else { content }
  }
}
#endif
