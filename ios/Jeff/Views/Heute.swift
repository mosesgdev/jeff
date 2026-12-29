// The sheet "Heute" (DESIGN.md §12 "Startseite"): today's appointments and Alex's Zusagen, one tap behind the start page;
// "Wie war dein Tag?" in the evening. The web's page is web/src/ui/views/Heute.tsx. Nothing here sends a message: a new
// date is a draft Alex copies or shares himself.
import AVFoundation
import SwiftUI

struct TagSheet: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(\.dismiss) private var dismiss
  let tell: () -> Void
  @State private var voice = Reader()
  @State private var again: Zusage?
  @State private var height: CGFloat = 460
  @State private var undoing: Task<Void, Never>?

  var body: some View {
    let now = store.clock, tag = store.tag
    let events = tag.events ?? [], open = tag.open
    let busy = events.map { ($0.s, $0.e) }
    let c = Tag.capacity(now: now, work: tag.work, busy: busy, items: open.prefix(Tag.deliver).map { ($0.id, $0.effort) })
    let late = open.filter(\.overdue).count
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        minute(now, events, open, c)
        if tag.evening(now) {
          HStack(spacing: T.gap) {
            VStack(alignment: .leading, spacing: T.s05) {
              Text("Wie war dein Tag?").font(T.ui.weight(.semibold)).foregroundStyle(T.ink)
              Text("In 60 Sekunden erzählt.").font(T.meta).foregroundStyle(T.ink2)
            }
            Spacer(minLength: 0)
            OutButton(label: "Erzählen", icon: "mic", fill: T.outLift, action: tell)
          }
          .modifier(LiftCard()).padding(.top, T.s2)
        }
        title("Termine")
        let rows = lines(events, now)
        if rows.isEmpty { Text(tag.events == nil ? tag.missing : "Keine Termine mehr.").font(T.ui).foregroundStyle(T.ink2).padding(.horizontal, T.inset).frame(minHeight: T.s8) }
        ForEach(rows) { r in EventLine(row: r, now: now) { a, s in Task { await tag.protect(a, s) } } }
        title("Zusagen", open.isEmpty ? nil : "\(open.count) offen" + (late > 0 ? ", \(late) überfällig" : ""))
        if open.isEmpty { Text(tag.zusagen == nil ? tag.missing : "Keine offenen Zusagen.").font(T.ui).foregroundStyle(T.ink2).padding(.horizontal, T.inset).frame(minHeight: T.s8) }
        else { promises(open) }
        let done = tag.byJeff(now)
        if !done.isEmpty { title("Von Jeff erledigt"); ticked(done) }
        if let e = tag.error { Text(e).font(T.meta).foregroundStyle(T.red).padding(.horizontal, T.inset).padding(.top, T.s3) }
      }
      .padding(.horizontal, T.pad).padding(.bottom, T.s6)
      .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }
    .scrollBounceBehavior(.basedOnSize)
    .safeAreaInset(edge: .top, spacing: 0) {
      SheetHead(title: "Heute") { dismiss() } trail: {
        RoundButton(icon: "calendar", label: "Kalender") { dismiss(); Task { try? await Task.sleep(for: .milliseconds(400)); nav.calendar = true } }
      }
    }
    .overlay(alignment: .bottom) {
      if let z = tag.ticked { UndoToast(icon: "checkmark", text: "Erledigt") { undo(z) } }
    }
    .animation(.snappy(duration: 0.2), value: tag.ticked)
    .animation(.snappy(duration: 0.2), value: open)
    .task { await tag.load() }
    .onDisappear { voice.stop(); undoing?.cancel(); tag.ticked = nil }
    .sheet(item: $again) { RenewSheet(zusage: $0) }
    // As high as the day needs, at most the whole screen.
    .presentationDetents([.height(height + Self.head), .large]).presentationDragIndicator(.visible).presentationBackground(T.lift)
  }
  static let head: CGFloat = T.round + T.s8 + T.s1

  private func minute(_ now: Double, _ events: [TagEvent], _ open: [Zusage], _ c: Tag.Capacity) -> some View {
    let text = VStack(alignment: .leading, spacing: T.s05) {
      Text("Dein Tag in einer Minute").font(T.ui.weight(.semibold)).foregroundStyle(T.ink)
      Text(store.tag.zusagen == nil ? store.tag.missing : Tag.fitLine(open, c)).font(T.meta).foregroundStyle(T.ink2)
    }
    let button = OutButton(label: voice.on ? "Stopp" : "Anhören", icon: voice.on ? "stop" : "play", fill: T.outLift) {
      if voice.on { voice.stop() } else {
        let list = SideList(store.sessions, areas: store.config?.areas ?? [], now: now)
        voice.say(Tag.spoken(open: open, capacity: c, events: events, waiting: list.need.count, fresh: list.fresh, now: now, name: store.config?.user.name ?? ""))
      }
    }
    .disabled(AudioUse.shared.call || store.tag.zusagen == nil || store.tag.events == nil)
    .opacity(store.tag.zusagen == nil || store.tag.events == nil ? 0.4 : 1)
    return ViewThatFits(in: .horizontal) {
      HStack(spacing: T.gap) { text.fixedSize(); Spacer(minLength: 0); button }
      VStack(alignment: .leading, spacing: T.gap) { text; button }
    }
    .modifier(LiftCard())
  }

  private func title(_ name: String, _ sub: String? = nil) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: T.gap) {
      Text(name).font(T.section).foregroundStyle(T.ink)
      if let sub { Text(sub).font(T.meta).foregroundStyle(T.ink2).monospacedDigit() }
    }
    .padding(.horizontal, T.inset).padding(.top, T.s6).padding(.bottom, T.s2)
    .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
  }

  /// What is still to come today, and a free hour offered to each Bereich that wants focus time and has none yet.
  private func lines(_ events: [TagEvent], _ now: Double) -> [EventLine.Row] {
    var out = events.filter { $0.e > now }.map { EventLine.Row(id: $0.id, at: $0.s, title: $0.title) }
    var busy = events.map { ($0.s, $0.e) }
    guard store.tag.events != nil else { return out }
    for a in store.config?.areas ?? [] where a.focus == true && !events.contains(where: { $0.focus && $0.area == a.id }) {
      guard let s = Tag.focusSlot(now: now, busy: busy, end: Tag.dayEnd(now, store.tag.work)) else { continue }
      busy.append((s.s, s.e))
      out.append(EventLine.Row(id: "fokus:\(a.id)", at: s.s, title: "Fokuszeit für \(a.label)?", offer: a, slot: s))
    }
    return out.sorted { $0.at < $1.at }
  }

  private func promises(_ open: [Zusage]) -> some View {
    VStack(spacing: 0) {
      ForEach(Array(open.enumerated()), id: \.element.id) { i, z in
        if i > 0 { HStack(spacing: 0) { Color.clear.frame(width: T.checkCol); T.ink.opacity(0.1) }.frame(height: 1) }
        HStack(alignment: .top, spacing: 0) {
          Button { tick(z) } label: {
            Circle().strokeBorder(T.ink3, lineWidth: 1.5).frame(width: 22, height: 22).frame(width: T.round, height: T.round).contentShape(Rectangle())
          }
          .buttonStyle(ComposerPress()).accessibilityLabel("Erledigt: \(z.text)")
          VStack(alignment: .leading, spacing: T.gapDense) {
            Text(z.text).font(.callout).foregroundStyle(T.ink).fixedSize(horizontal: false, vertical: true)
            sub(z).font(T.meta).monospacedDigit()
            if z.overdue { OutButton(label: "Neu vereinbaren", fill: T.outLift) { again = z }.padding(.top, T.s1) }
          }
          .padding(.vertical, T.s3).padding(.trailing, T.padCtl)
          Spacer(minLength: 0)
        }
      }
    }
    .background(T.liftCard, in: RoundedRectangle(cornerRadius: T.outRadius, style: .continuous))
  }
  private func sub(_ z: Zusage) -> Text {
    let who = z.to.isEmpty ? nil : "an \(Tag.firstNames(z.to))"
    guard let d = Tag.due(z) else { return Text(who ?? "ohne Empfänger").foregroundStyle(T.ink2) }
    let due = Text(d).foregroundStyle(z.overdue ? T.stNeed : T.ink2)
    return who.map { Text("\(due)\(Text(" · \($0)").foregroundStyle(T.ink2))") } ?? due
  }

  private func ticked(_ done: [Zusage]) -> some View {
    VStack(spacing: 0) {
      ForEach(done) { z in
        HStack(alignment: .firstTextBaseline, spacing: T.gapBar) {
          Image(systemName: "checkmark").font(.footnote.weight(.semibold)).foregroundStyle(T.stDone).accessibilityHidden(true)
          VStack(alignment: .leading, spacing: T.s05) {
            Text(z.text).font(T.ui).foregroundStyle(T.ink)
            if let w = z.log.last?.what, !w.isEmpty { Text(w).font(T.meta).foregroundStyle(T.ink2) }
          }
          Spacer(minLength: 0)
          Button { Task { await store.tag.set(z, "offen") } } label: { Text("Stimmt nicht").font(T.ui).foregroundStyle(T.ink2).frame(minHeight: T.round).contentShape(Rectangle()) }
            .buttonStyle(ComposerPress())
        }
        .padding(.horizontal, T.padCtl).padding(.vertical, T.s1)
      }
    }
    .background(T.liftCard, in: RoundedRectangle(cornerRadius: T.outRadius, style: .continuous))
  }

  private func tick(_ z: Zusage) {
    undoing?.cancel()
    store.tag.ticked = z
    Task { await store.tag.set(z, "erledigt"); if store.tag.error != nil { store.tag.ticked = nil } }
    AccessibilityNotification.Announcement("Erledigt").post()
    undoing = Task { try? await Task.sleep(for: .seconds(8)); if !Task.isCancelled { store.tag.ticked = nil } }
  }
  private func undo(_ z: Zusage) {
    undoing?.cancel(); store.tag.ticked = nil
    Task { await store.tag.set(z, "offen") }
  }
}

private struct LiftCard: ViewModifier {
  func body(content: Content) -> some View {
    content.padding(.leading, T.s3).padding(.trailing, T.s2).padding(.vertical, T.s2)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(T.liftCard, in: RoundedRectangle(cornerRadius: T.outRadius + T.s2, style: .continuous))
  }
}

private struct EventLine: View {
  struct Row: Identifiable { let id: String; let at: Double; let title: String; var offer: Area? = nil; var slot: (s: Double, e: Double)? = nil }
  let row: Row
  let now: Double
  let protect: (Area, (s: Double, e: Double)) -> Void
  @ScaledMetric(relativeTo: .subheadline) private var column = 52.0
  @State private var busy = false
  var body: some View {
    let live = row.at <= now
    HStack(spacing: 0) {
      Text(live ? "jetzt" : Tag.hm(row.at)).font(T.ui).monospacedDigit().foregroundStyle(live ? T.red : T.ink2).frame(width: column, alignment: .leading)
      Text(row.title).font(.callout).foregroundStyle(row.offer == nil ? T.ink : T.ink2).lineLimit(2)
      Spacer(minLength: T.gap)
      if let a = row.offer, let s = row.slot {
        Button { busy = true; protect(a, s) } label: {
          Text("Schützen").font(T.ui.weight(.medium)).foregroundStyle(T.ink).padding(.horizontal, T.padCtl).frame(minHeight: T.s8).background(T.liftCard, in: Capsule())
            .padding(.vertical, T.s15).contentShape(Rectangle()).padding(.vertical, -T.s15)
        }
        .buttonStyle(ComposerPress()).disabled(busy).opacity(busy ? 0.4 : 1)
        .accessibilityHint("Trägt \(Tag.hm(s.s)) bis \(Tag.hm(s.e)) in den Kalender ein")
      }
    }
    .padding(.horizontal, T.inset).frame(minHeight: T.s8 + T.s05)
    .accessibilityElement(children: .contain)
  }
}

/// Reads the day aloud (the system's voice; nothing leaves the phone).
@MainActor @Observable final class Reader: NSObject, AVSpeechSynthesizerDelegate {
  private(set) var on = false
  @ObservationIgnored private lazy var synth: AVSpeechSynthesizer = { let s = AVSpeechSynthesizer(); s.delegate = self; return s }()
  func say(_ text: String) {
    guard !AudioUse.shared.call else { return }
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: .duckOthers)
    let u = AVSpeechUtterance(string: text)
    u.voice = AVSpeechSynthesisVoice(language: "de-DE")
    on = true
    synth.speak(u)
  }
  func stop() { if on { synth.stopSpeaking(at: .immediate); ended() } }
  private func ended() {
    guard on else { return }
    on = false
    // A call that began meanwhile owns the audio session.
    if !AudioUse.shared.call { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
  }
  nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) { Task { @MainActor in self.ended() } }
}

// MARK: - A new date

/// A draft to agree a new date with whoever Alex promised it to: he edits it and takes it along himself.
private struct RenewSheet: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  let zusage: Zusage
  @State private var text = ""
  @State private var copied = false
  var body: some View {
    VStack(alignment: .leading, spacing: T.gapCard) {
      TextField("Nachricht", text: $text, axis: .vertical).font(T.body).tint(T.blue).lineLimit(4...12)
        .padding(T.padCard).background(T.liftCard, in: RoundedRectangle(cornerRadius: T.outRadius, style: .continuous))
      Text("Jeff verschickt das nicht. Kopiere den Text oder teile ihn selbst.").font(T.meta).foregroundStyle(T.ink2).padding(.horizontal, T.inset)
      HStack(spacing: T.gap) {
        Button(copied ? "Kopiert" : "Kopieren") { UIPasteboard.general.string = text; copied = true }.buttonStyle(PillButtonStyle())
        ShareLink("Teilen", item: text).buttonStyle(PillButtonStyle(primary: false))
      }
      Spacer(minLength: 0)
    }
    .padding(.horizontal, T.pad)
    .safeAreaInset(edge: .top, spacing: 0) { SheetHead(title: "Neu vereinbaren") { dismiss() } trail: { EmptyView() } }
    .onAppear { if text.isEmpty { text = Tag.renegotiation(zusage, now: store.clock) } }
    .onChange(of: text) { copied = false }
    .presentationDetents([.medium, .large]).presentationDragIndicator(.visible).presentationBackground(T.lift)
  }
}

// MARK: - Wie war dein Tag?

/// The evening: Alex tells his day, spoken or typed; the note goes into the vault and a session of Jeff's sorts it.
struct EveningSheet: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(\.dismiss) private var dismiss
  @State private var busy = false
  @State private var error: String?
  @FocusState private var typing: Bool
  static let place = "abend"
  var body: some View {
    @Bindable var tag = store.tag
    VStack(alignment: .leading, spacing: T.gap) {
      Text("Was ist fertig, was ist offen, wem hast du etwas zugesagt?").font(T.body).foregroundStyle(T.ink)
      Text("Jeff legt die Notiz ab und sortiert sie. Er verschickt nichts.").font(T.ui).foregroundStyle(T.ink2)
      if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
      Spacer(minLength: 0)
    }
    .fixedSize(horizontal: false, vertical: false)
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, T.pad + T.inset)
    .safeAreaInset(edge: .top, spacing: 0) { SheetHead(title: "Wie war dein Tag?") { dismiss() } trail: { EmptyView() } }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      Composer(text: $tag.told, place: Self.place, placeholder: "Erzähl kurz", busy: busy, focus: $typing) { send() }
    }
    .task {
      // "Erzählen" means speaking: the recording starts at once (not over words he has already written).
      try? await Task.sleep(for: .milliseconds(500))
      if store.tag.told.isEmpty, !AudioUse.shared.call, !Task.isCancelled { Dictation.shared.start(Self.place, cursor: nil) }
    }
    .presentationDetents([.medium, .large]).presentationDragIndicator(.visible).presentationBackground(T.lift)
  }
  private func send() {
    let t = store.tag.told.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty else { return }
    busy = true; error = nil
    Task {
      do {
        let s = try await store.tag.tell(t, store, now: store.clock)
        store.tag.told = ""
        dismiss()
        if let s { try? await Task.sleep(for: .milliseconds(350)); nav.open(s.id) }
      } catch { self.error = error.localizedDescription }
      busy = false
    }
  }
}
