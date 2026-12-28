// Dictation inside the composer (Core/Dictation.swift): the bar that takes the row's place while Alex speaks and while
// mini1 writes, and what stands above the composer when something went wrong. Stretches with its composer (iPhone, iPad).
import SwiftUI

/// In the composer's row, at its height: Abbrechen where the plus is, Fertig where Senden is.
struct DictationBar: View {
  let take: Take
  private var desk: Dictation { .shared }
  private var writing: Bool { take.phase == .writing }

  var body: some View {
    HStack(spacing: T.s05) {
      Button { desk.cancel(take.id) } label: {
        Image(systemName: "xmark").font(.system(size: 17, weight: .regular)).foregroundStyle(T.ink)
          .frame(width: 40, height: 40).contentShape(Circle())
      }
      .buttonStyle(ComposerPress())
      .accessibilityLabel(writing ? "Schreiben abbrechen, Aufnahme behalten" : "Aufnahme verwerfen")
      ZStack {
        if writing {
          Spinner(size: 14, label: "Schreibt …").frame(maxWidth: .infinity, alignment: .leading).padding(.leading, T.s1).transition(.opacity)
        } else {
          HStack(spacing: T.gap) {
            LevelLine(levels: desk.levels).frame(height: 24)
            // The clock runs only once the microphone is open.
            TimelineView(.periodic(from: desk.began ?? .now, by: 1)) { c in
              Text(Self.clock(desk.began.map { c.date.timeIntervalSince($0) } ?? 0))
                .font(T.time).foregroundStyle(T.ink2).lineLimit(1).fixedSize()
            }
          }
          .padding(.horizontal, T.s1)
          .accessibilityElement(children: .combine).accessibilityLabel("Aufnahme läuft")
          .transition(.opacity)
        }
      }
      .dynamicTypeSize(...DynamicTypeSize.accessibility2)
      if !writing {
        Button { desk.finish() } label: {
          Image(systemName: "checkmark").font(.system(size: 14, weight: .bold)).foregroundStyle(T.onInk)
            .frame(width: 32, height: 32).background(T.ink, in: Circle())
            .frame(width: 40, height: 40).contentShape(Circle())
        }
        .buttonStyle(ComposerPress())
        .accessibilityLabel("Fertig, Text schreiben")
      }
    }
    .animation(.easeOut(duration: 0.18), value: writing)
  }

  /// 0:07, 12:30
  static func clock(_ s: Double) -> String {
    let n = max(0, Int(s))
    return "\(n / 60):" + String(format: "%02d", n % 60)
  }
}

/// The voice as thin bars, the newest at the right, as many as fit. With Reduce Motion nothing runs: one line that
/// fills with the level.
struct LevelLine: View {
  let levels: [Double]
  @Environment(\.accessibilityReduceMotion) private var still
  var body: some View {
    Canvas { g, size in
      let step: CGFloat = 5, w: CGFloat = 2.5
      let n = Int((size.width + step - w) / step)
      let now = levels.suffix(4).max() ?? 0
      for i in 0..<max(0, n) {
        let k = levels.count - (n - i)
        let l = still ? 0.25 : k >= 0 ? levels[k] : 0
        let on = still ? Double(i) < now * Double(n) : k >= 0
        let h = max(w, size.height * l)
        let r = CGRect(x: CGFloat(i) * step, y: (size.height - h) / 2, width: w, height: h)
        g.fill(Path(roundedRect: r, cornerRadius: w / 2), with: .color(on ? T.ink : T.ink4))
      }
    }
    .accessibilityHidden(true)
  }
}

/// Above the composer: a kept recording with its two ways on, or a short notice.
struct DictationNotices: View {
  let place: String
  private var desk: Dictation { .shared }
  @Environment(\.openURL) private var openURL

  var body: some View {
    VStack(spacing: T.gap) {
      ForEach(desk.kept(place)) { t in
        card(symbol: "waveform.badge.exclamationmark", "Nicht geschrieben (\(DictationBar.clock(t.seconds)))", message(t)) {
          button("Verwerfen", main: false) { desk.discard(t.id) }
          button("Erneut versuchen", main: true) { desk.retry(t.id) }
        }
      }
      switch desk.notice(place) {
      case .denied:
        card(symbol: "mic.slash", "Kein Zugriff auf das Mikrofon", "Erlaube es in den iOS-Einstellungen unter Jeff, dann kannst du diktieren.") {
          button("Schließen", main: false) { desk.dismissNotice() }
          button("Einstellungen", main: true) { if let u = URL(string: UIApplication.openSettingsURLString) { openURL(u) } }
        }
      case .text(let s):
        Text(s).font(T.meta).foregroundStyle(T.ink2).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, T.s15)
          .task(id: s) { try? await Task.sleep(for: .seconds(5)); if !Task.isCancelled { desk.dismissNotice() } }
          .onAppear { AccessibilityNotification.Announcement(s).post() }
      case nil: EmptyView()
      }
    }
    .animation(.easeOut(duration: 0.18), value: desk.kept(place).map(\.id))
    .animation(.easeOut(duration: 0.18), value: desk.notice(place))
  }

  private func message(_ t: Take) -> String { if case .failed(let m) = t.phase { m } else { "" } }

  private func card(symbol: String, _ title: String, _ text: String, @ViewBuilder _ actions: () -> some View) -> some View {
    VStack(alignment: .leading, spacing: T.gap) {
      HStack(alignment: .firstTextBaseline, spacing: T.gapIcon) {
        Image(systemName: symbol).font(T.ui).foregroundStyle(T.stFail).accessibilityHidden(true)
        VStack(alignment: .leading, spacing: T.s05) {
          Text(title).font(T.ui.weight(.semibold)).monospacedDigit().foregroundStyle(T.ink)
          Text(text).font(T.meta).foregroundStyle(T.ink2).fixedSize(horizontal: false, vertical: true)
        }
      }
      .accessibilityElement(children: .combine)
      // Clear of the round corner.
      .padding(.horizontal, T.s15).padding(.top, T.s05)
      // Side by side, under each other when the type is too big for it.
      ViewThatFits(in: .horizontal) {
        HStack(spacing: T.gap) { Spacer(minLength: 0); actions() }
        VStack(alignment: .trailing, spacing: T.gap) { actions() }.frame(maxWidth: .infinity, alignment: .trailing)
      }
    }
    .padding(T.padCardC)
    // concentric: 32 = 20 (the 40 pt capsules) + 12
    // The shadow belongs to the card's shape alone, never to the buttons in it.
    .background { RoundedRectangle(cornerRadius: 32, style: .continuous).fill(T.surface).shadow(color: .black.opacity(0.12), radius: 10, y: 3) }
    .overlay(RoundedRectangle(cornerRadius: 32, style: .continuous).stroke(T.ink.opacity(0.08), lineWidth: 1))
    .transition(.opacity)
    .onAppear { AccessibilityNotification.Announcement("\(title). \(text)").post() }
  }

  private func button(_ label: String, main: Bool, _ f: @escaping () -> Void) -> some View {
    Button(action: f) {
      Text(label).font(T.ui.weight(.medium)).foregroundStyle(main ? T.onInk : T.ink).lineLimit(1).minimumScaleFactor(0.7)
        .padding(.horizontal, T.padCard).frame(minHeight: 40)
        .background(main ? T.ink : T.chip, in: Capsule()).contentShape(Capsule())
    }
    .buttonStyle(ComposerPress())
  }
}

/// A composer's control under the finger: a little smaller, only dimmed with Reduce Motion.
struct ComposerPress: ButtonStyle {
  @Environment(\.accessibilityReduceMotion) private var still
  func makeBody(configuration c: Configuration) -> some View {
    c.label.opacity(c.isPressed ? 0.7 : 1).scaleEffect(c.isPressed && !still ? 0.96 : 1).animation(.snappy(duration: 0.15), value: c.isPressed)
  }
}

/// The cursor of the field that has the keyboard (SwiftUI's own selection binding would have to be kept in step with
/// every text a composer sets): read when the microphone is tapped, set behind the words when they are in.
@MainActor enum FieldCursor {
  static func read() -> Int? {
    guard let f = first(), let r = f.selectedTextRange else { return nil }
    return f.offset(from: f.beginningOfDocument, to: r.end)
  }
  static func set(_ at: Int) {
    guard let f = first(), let p = f.position(from: f.beginningOfDocument, offset: at) else { return }
    f.selectedTextRange = f.textRange(from: p, to: p)
  }
  private static func first() -> (any UITextInput)? {
    FirstResponder.found = nil
    UIApplication.shared.sendAction(#selector(UIResponder.jeffFirst), to: nil, from: nil, for: nil)
    return FirstResponder.found as? any UITextInput
  }
}
@MainActor private enum FirstResponder { static weak var found: UIResponder? }
extension UIResponder {
  @objc fileprivate func jeffFirst() { FirstResponder.found = self }
}
