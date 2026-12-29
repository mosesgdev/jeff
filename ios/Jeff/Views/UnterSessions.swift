import SwiftUI

// The session's Unter-Sessions on the iPhone (Alex, 21 Dec, "wie T3"; the web's Nebenbereich, Nebenbereich.tsx): a
// quiet sheet from the session's head, the one place inside the session where they show (the transcript has no cards
// for them). A list; the chosen one shows its last answer, "Ganz öffnen" and a line to write to it without leaving
// the session. Opens only when Alex taps the button.

extension Session {
  /// Its children shown there: every live one except a full copy (/branch), and the voice calls started from it
  /// (`voiceFrom`), oldest first (as in the Bereich's tree).
  func kids(in all: [Session]) -> [Session] {
    all.filter { (($0.parent == id && $0.branch != true) || $0.voiceFrom == id) && ($0.archived != true || ($0.ghost == true && $0.side == true)) }
      .sorted { ($0.createdAt ?? $0.updatedAt) < ($1.createdAt ?? $1.updatedAt) }
  }
}

/// The head's button: the branch mark (only artifacts: their mark), a dot while an Unter-Session waits for Alex.
struct UnterButton: View {
  let kids: [Session]
  var artifacts = 0
  let action: () -> Void
  var body: some View {
    // Blue only for what waits for Alex (DESIGN.md §4): a running Unter-Session shows in the sheet, not as a dot here.
    let waits = kids.filter { k in if case .need = HomeStatus.own(k) { return true }; return false }.count
    Button(action: action) {
      RoundIcon(icon: kids.isEmpty ? "doc.richtext" : "arrow.triangle.branch")
        .overlay(alignment: .topTrailing) {
          if waits > 0 { Circle().fill(T.blue).frame(width: 8, height: 8).overlay(Circle().stroke(T.ground, lineWidth: 2)).offset(x: -6, y: 6) }
        }
    }
    .buttonStyle(.plain)
    .accessibilityLabel([
      kids.isEmpty ? nil : waits > 0 ? "Unter-Sessions, \(waits) \(waits == 1 ? "braucht" : "brauchen") dich" : "Unter-Sessions (\(kids.count))",
      artifacts > 0 ? "Artefakte (\(artifacts))" : nil,
    ].compactMap { $0 }.joined(separator: ", "))
  }
}

struct UnterSheet: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  let parentId: String
  /// "Ganz öffnen": the sheet goes, the session opens (a side question in its own sheet).
  let open: (Session) -> Void
  /// JeffChatView shows only the artifacts.
  var onlyArtifacts = false
  /// The chosen tab; nil = the first one there is.
  @State private var tab: Int?
  @State private var sel: String?
  @State private var text = ""
  @State private var sending = false
  @State private var note: String?
  @FocusState private var typing: Bool

  var body: some View {
    let kids = onlyArtifacts ? [] : store.sessions.first { $0.id == parentId }?.kids(in: store.sessions) ?? []
    let arts = store.sessionArtifacts[parentId] ?? []
    let showArts = !arts.isEmpty && (kids.isEmpty || tab == 1)
    let picked = kids.first { $0.id == sel } ?? kids.first { if case .need = HomeStatus.own($0) { return true }; return false } ?? kids.last
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: T.s05) {
          if !kids.isEmpty && !arts.isEmpty {
            Picker("Ansicht", selection: Binding(get: { tab ?? 0 }, set: { tab = $0 })) {
              Text("Unter-Sessions, \(kids.count)").tag(0)
              Text("Artefakte, \(arts.count)").tag(1)
            }
            .pickerStyle(.segmented).padding(.bottom, T.s2)
          }
          if showArts { SessionArtifactList(list: arts) }
          else if kids.isEmpty { EmptyLine(text: "Keine Unter-Sessions.") }
          ForEach(showArts ? [] : kids) { k in
            Button {
              withAnimation(.snappy(duration: 0.2)) { sel = k.id; note = nil }
            } label: {
              SessionRow(session: k, showProject: false)
                .padding(.horizontal, T.padCtlSm)
                .background(k.id == picked?.id ? T.chip : .clear, in: RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous))
                .contentShape(RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(k.id == picked?.id ? .isSelected : [])
          }
          if !showArts, let k = picked { peek(k).padding(.top, T.s3) }
        }
        .padding(.horizontal, T.pad)
        .padding(.bottom, T.s6)
      }
      .navigationTitle(showArts ? (kids.isEmpty ? "Artefakte, \(arts.count)" : "Artefakte") : "Unter-Sessions")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        // "Schließen", not "Fertig": "Fertig" is a status word (PRODUCT.md §9) and stands in the rows right below.
        ToolbarItem(placement: .confirmationAction) { Button("Schließen") { dismiss() } }
      }
    }
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
  }

  @ViewBuilder private func peek(_ k: Session) -> some View {
    let last = (k.preview ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    VStack(alignment: .leading, spacing: T.gap) {
      HStack(spacing: T.gapIcon) {
        StatusLabel(session: k)
        Text([k.note, shortTime(Date(timeIntervalSince1970: HomeStatus.activeOf(k) / 1000))].compactMap { $0 }.joined(separator: " · "))
          .font(T.meta).foregroundStyle(T.ink2).lineLimit(2)
      }
      Text(last.isEmpty ? "Keine Antwort." : oneLine(last, 900))
        .font(T.ui).foregroundStyle(last.isEmpty ? T.ink3 : T.read)
        .lineLimit(12)
        .frame(maxWidth: .infinity, alignment: .leading)
      HStack(spacing: T.gap) {
        Button("Ganz öffnen") { dismiss(); open(k) }
          .font(T.ui.weight(.medium)).foregroundStyle(T.ink)
          .padding(.horizontal, T.padCtl).frame(height: 36).contentShape(Capsule())
          .background(T.chip, in: Capsule())
          .buttonStyle(.plain)
        HStack(spacing: T.gapDense) {
          TextField(k.state == .waiting ? "Antworten" : "Nachricht an diese Unter-Session", text: $text)
            .font(T.ui).focused($typing).submitLabel(.send)
            .onSubmit { send(k) }
          if !text.trimmingCharacters(in: .whitespaces).isEmpty {
            Button { send(k) } label: {
              Image(systemName: "arrow.up").font(.system(size: 13, weight: .semibold)).foregroundStyle(T.onInk)
                .frame(width: 28, height: 28).background(T.ink, in: Circle())
            }
            .buttonStyle(.plain).disabled(sending)
            .accessibilityLabel("Senden")
          }
        }
        .padding(.leading, T.s3).padding(.trailing, T.s1).frame(height: 36)
        .background(T.field, in: Capsule())
      }
      if let note { Text(note).font(T.meta).foregroundStyle(T.ink2) }
    }
    // concentric: 30 = 18 (the 36pt capsules) + 12
    .padding(T.padCardC)
    .overlay(RoundedRectangle(cornerRadius: 30, style: .continuous).stroke(T.hair, lineWidth: 1))
  }

  private func send(_ k: Session) {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty, !sending else { return }
    sending = true
    Task {
      do { try await store.send(k, t); text = ""; note = "Gesendet. Die Antwort kommt hierher." } catch { note = error.localizedDescription }
      sending = false
    }
  }
}
