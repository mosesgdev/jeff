// Debug builds only: the complication's look (JeffWatchWidget/FaceView.swift) in both states, full colour and as a
// tinted face would draw it, for Simulator screenshots (the Simulator cannot put a complication on a face from a
// script). The tinted row uses WidgetKit's own desaturated rendering approximated by luminance.
#if DEBUG
import SwiftUI

struct FaceGallery: View {
  var body: some View {
    ScrollView {
      VStack(spacing: W.s2) {
        Text("Komplikation").font(.headline)
        row("Farbig", tinted: false)
        row("Getönt", tinted: true)
      }
    }
  }

  private func row(_ title: String, tinted: Bool) -> some View {
    VStack(spacing: W.s1) {
      Text(title).font(.footnote).foregroundStyle(W.ink2)
      HStack(spacing: W.s3) {
        ForEach([false, true], id: \.self) { need in
          VStack(spacing: W.s05) {
            ZStack {
              Circle().fill(Color(white: 0.11))
              Image(need ? "FaceNeed" : "FaceIdle").resizable().scaledToFit().padding(W.s1)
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
