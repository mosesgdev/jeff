// "Braucht dich", the start: a small Jeff with the count, the sessions that wait for Alex (the iPhone's rule),
// and "Jeff fragen". Nothing waiting: "Nichts offen". The iPhone out of reach: a short word and "Erneut versuchen",
// never the old list.
import SwiftUI

enum Route: Hashable {
  case item(WatchItem)
  case call
  #if DEBUG
  case faces
  #endif
}

struct ListScreen: View {
  @Environment(WatchModel.self) private var model
  @Binding var path: [Route]

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: W.s15) {
        head
        switch model.phase {
        case .loading:
          HStack(spacing: W.s2) { ProgressView().frame(width: 20); Text("Frage das iPhone …").font(.footnote).foregroundStyle(W.ink2) }
            .padding(.vertical, W.s2).padding(.horizontal, W.s1)
        case .failed(let m):
          Unreachable(message: m) { Task { await model.reload() } }
        case .ready:
          ForEach(model.items) { it in
            NavigationLink(value: Route.item(it)) { Row(item: it) }.buttonStyle(.plain)
          }
        }
        Button { path.append(.call) } label: {
          Label("Jeff fragen", systemImage: "mic.fill")
        }
        .buttonStyle(WatchButton(primary: true))
        .padding(.top, W.s15)
      }
    }
    .scrollIndicators(.hidden)
    .background(W.ground)
  }

  private var head: some View {
    HStack(spacing: W.s2) {
      JeffFigure(mode: model.phase == .ready && model.need ? .need : .idle, size: 32)
      Text(model.phase == .ready ? WatchSnapshot.headline(model.items.count) : "Jeff")
        .font(.headline.monospacedDigit())
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .contentTransition(.numericText())
      Spacer(minLength: 0)
    }
    .padding(.horizontal, W.s1)
    .padding(.bottom, W.s05)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }
}

private struct Row: View {
  let item: WatchItem
  var body: some View {
    VStack(alignment: .leading, spacing: W.s05) {
      Text(item.title)
        .font(.body.weight(.semibold))
        .lineLimit(2)
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
      StatusWord(text: item.word)
    }
    .padding(.horizontal, W.s3)
    .padding(.vertical, W.s2)
    .background(W.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    .accessibilityElement(children: .combine)
    .accessibilityHint("Öffnet die Entscheidung")
  }
}

/// The iPhone (or the server behind it) does not answer.
struct Unreachable: View {
  let message: String
  let retry: () -> Void
  var body: some View {
    VStack(alignment: .leading, spacing: W.s2) {
      Label(message, systemImage: "iphone.slash")
        .font(.footnote)
        .foregroundStyle(W.read)
        .fixedSize(horizontal: false, vertical: true)
      Button("Erneut versuchen", action: retry).buttonStyle(WatchButton())
    }
    .padding(.vertical, W.s15)
  }
}
