// Entscheiden: the status, the question, the whole text of an approval (never cut; it stands above the buttons),
// then Freigeben / Ablehnen or the offered answers, and a dictated answer. Success shows only after the server
// confirmed it (through the iPhone); a second tap never sends twice; an unclear outcome is never retried by itself.
// No full approval text from the server: no "Freigeben", only "Auf dem iPhone öffnen" (Handoff).
import SwiftUI

struct DecideScreen: View {
  let item: WatchItem
  @Environment(WatchModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var send = WatchSend()
  @State private var handoff = false

  /// Handoff to the iPhone app (it opens the session): the activity type is in the iPhone's Info.plist.
  static let openActivity = "dev.mosesgdev.jeff.open-session"

  var body: some View {
    ScrollView {
      VStack(spacing: W.s2) {
        StatusWord(text: item.word)
        Text(headline)
          .font(.headline)
          .multilineTextAlignment(.center)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityAddTraits(.isHeader)
        if let t = bodyText {
          Text(t)
            .font(.body)
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, W.s3).padding(.vertical, W.s2)
            .background(W.bubble, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        outcome
        if showsActions { actions }
      }
      .animation(.spring(duration: 0.3, bounce: 0), value: send.state)
      .padding(.bottom, W.s2)
    }
    .scrollIndicators(.hidden)
    #if DEBUG
    .defaultScrollAnchor(WatchDemo.state == "approve-bottom" ? .bottom : .top)
    #endif
    .background(W.ground)
    #if DEBUG
    .task {
      try? await Task.sleep(for: .seconds(2))
      if item.canApprove, WatchDemo.take("decide") { decide(true) }
      if let o = item.options.first, WatchDemo.take("reply") { reply(o.reply, shown: o.label) }
    }
    #endif
    .userActivity(Self.openActivity, isActive: handoff) { a in
      a.title = item.title
      a.userInfo = ["sessionId": item.id]
      a.isEligibleForHandoff = true
    }
  }

  private var headline: String {
    switch item.kind {
    case .frage: item.text ?? item.title
    default: item.title
    }
  }
  /// Freigabe: the whole text. Braucht dich: Jeff's last words. A question stands in the headline.
  private var bodyText: String? {
    switch item.kind {
    case .freigabe, .wartet: item.text.flatMap { $0.isEmpty ? nil : $0 }
    case .frage: nil
    }
  }

  private var showsActions: Bool {
    switch send.state { case .idle, .failed: true; default: false }
  }

  @ViewBuilder private var outcome: some View {
    switch send.state {
    case .idle: EmptyView()
    case .sending:
      HStack(spacing: W.s2) { ProgressView().frame(width: 20); Text("Sendet …").foregroundStyle(W.ink2) }.padding(.vertical, W.s2)
    case .done(let m):
      VStack(spacing: W.s1) {
        Image(systemName: "checkmark.circle.fill").font(.title2).foregroundStyle(W.done)
          .transition(.scale(scale: 0.25).combined(with: .opacity))
        Text(m).font(.headline)
        Text("Jeff macht weiter.").font(.footnote).foregroundStyle(W.ink2)
      }
      .padding(.vertical, W.s2)
      .accessibilityElement(children: .combine)
    case .failed(let m):
      Text("Nicht angekommen: \(m)").font(.footnote).foregroundStyle(W.red).fixedSize(horizontal: false, vertical: true)
    case .unclear(let m):
      VStack(spacing: W.s2) {
        Text(m).font(.footnote).foregroundStyle(W.need).fixedSize(horizontal: false, vertical: true)
        Button("Neu laden") { Task { await model.reload(); dismiss() } }.buttonStyle(WatchButton())
      }
    }
  }

  @ViewBuilder private var actions: some View {
    switch item.kind {
    case .freigabe:
      if item.canApprove {
        Button("Freigeben") { decide(true) }.buttonStyle(WatchButton(primary: true))
        Button("Ablehnen") { decide(false) }.buttonStyle(WatchButton(destructive: true))
      } else {
        Text("Den ganzen Text dieser Freigabe gibt der Server nicht her. Entscheide auf dem iPhone.")
          .font(.footnote).foregroundStyle(W.ink2).fixedSize(horizontal: false, vertical: true)
        Button { handoff = true } label: { Label("Auf dem iPhone öffnen", systemImage: "iphone") }
          .buttonStyle(WatchButton(primary: true))
        if handoff {
          Text("Jeff erscheint auf dem iPhone im App-Umschalter.").font(.footnote).foregroundStyle(W.ink2)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
    case .frage:
      ForEach(Array(item.options.enumerated()), id: \.offset) { i, o in
        Button(o.label) { reply(o.reply, shown: o.label) }.buttonStyle(WatchButton(primary: i == 0))
      }
      dictate(primary: item.options.isEmpty)
    case .wartet:
      dictate(primary: true)
    }
  }

  /// An answer by the system's text input (dictation first).
  private func dictate(primary: Bool) -> some View {
    TextFieldLink(prompt: Text("Antwort an die Session")) {
      Label("Antworten", systemImage: "mic.fill").frame(maxWidth: .infinity)
    } onSubmit: { t in
      reply(t, shown: "Gesendet")
    }
    .buttonStyle(WatchButton(primary: primary))
    .disabled(send.busy)
  }

  private func decide(_ allow: Bool) {
    guard send.begin() else { return }
    let id = WatchSend.key(session: item.id, stamp: item.stamp, what: allow ? "allow" : "deny")
    run(.decide(id: id, session: item.id, stamp: item.stamp, allow: allow), done: allow ? "Freigegeben" : "Abgelehnt")
  }

  private func reply(_ text: String, shown: String) {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty, send.begin() else { return }
    let id = WatchSend.key(session: item.id, stamp: item.stamp, what: "reply:\(WatchSend.hash(t))")
    run(.reply(id: id, session: item.id, stamp: item.stamp, text: t), done: shown == "Gesendet" ? "Gesendet" : shown)
  }

  private func run(_ r: WatchRequest, done: String) {
    Task {
      let out = await PhoneLink.shared.send(r)
      send.finish(out, done: done)
      if case .done = send.state {
        model.settled(item.id)
        try? await Task.sleep(for: .seconds(1.4))
        dismiss()
        await model.reload()
      }
    }
  }
}
