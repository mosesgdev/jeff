// "Wohin damit?" (DESIGN.md §12 "Startseite"): where the field's next session goes. "Automatisch" lets Jeff sort it after
// the first message; a Bereich or a project is Alex's own pick and stands in the field until he takes it out.
import SwiftUI

struct PlaceSheet: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  @Binding var place: StartDraft.Place
  @State private var open: Set<String> = []
  @State private var query = ""
  @State private var newIn: Area?
  @State private var name = ""
  @State private var error: String?
  @FocusState private var typing: Bool

  /// The Bereiche and their projects with the words; a Bereich that matches by itself keeps all its projects.
  static func find(_ q: String, areas: [Area], projects: (String) -> [Project]) -> [(area: Area, projects: [Project])] {
    let q = q.trimmingCharacters(in: .whitespaces)
    let hit = { (t: String) in q.isEmpty || t.range(of: q, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
    return areas.compactMap { a in
      let all = projects(a.id)
      if hit(a.label) { return (a, all) }
      let ps = all.filter { hit($0.name) }
      return ps.isEmpty ? nil : (a, ps)
    }
  }

  var body: some View {
    let q = query.trimmingCharacters(in: .whitespaces)
    let found = Self.find(q, areas: store.config?.areas ?? []) { a in (store.projects[a]?.projects ?? []).filter { $0.closed == nil } }
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.bottom, T.s2) }
        if q.isEmpty {
          Button { choose(.auto) } label: {
            HStack(spacing: T.gapBar) {
              Image(systemName: "sparkles").font(.system(size: 18)).frame(width: 24)
              VStack(alignment: .leading, spacing: T.s05) {
                Text("Automatisch").font(.body)
                Text("Jeff ordnet nach der ersten Nachricht zu").font(T.meta).foregroundStyle(T.ink2)
              }
              Spacer(minLength: 0)
              if place == .auto { check }
            }
            .foregroundStyle(T.ink)
            .padding(.horizontal, T.padCtl).padding(.vertical, T.padRowY).frame(minHeight: T.s8 + T.s6)
            .background(place == .auto ? T.liftCard : .clear, in: RoundedRectangle(cornerRadius: T.outRadius, style: .continuous))
            .contentShape(Rectangle())
          }
          .buttonStyle(ComposerPress()).padding(.bottom, T.s1)
          .accessibilityAddTraits(place == .auto ? .isSelected : [])
          row("Ohne Bereich", on: place == .loose) { Circle().strokeBorder(T.ink2, lineWidth: 1.2).frame(width: 22, height: 22) } action: { choose(.loose) }
        }
        ForEach(found, id: \.area.id) { a, ps in
          let out = !q.isEmpty || open.contains(a.id)
          HStack(spacing: 0) {
            row(a.label, on: place == .area(a.id, nil)) { AreaTile(area: a) } action: { choose(.area(a.id, nil)) }
            if !ps.isEmpty && q.isEmpty {
              Button { withAnimation(.snappy(duration: 0.2)) { if out { open.remove(a.id) } else { open.insert(a.id) } } } label: {
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .medium)).foregroundStyle(T.ink3).rotationEffect(.degrees(out ? 90 : 0))
                  .frame(width: T.round, height: T.round).contentShape(Rectangle())
              }
              .buttonStyle(.plain).accessibilityLabel(out ? "Projekte in \(a.label) ausblenden" : "Projekte in \(a.label) zeigen")
            }
          }
          if out { ForEach(ps) { p in row(p.name, on: place == .area(a.id, p.id), quiet: true) { Color.clear.frame(height: 1) } action: { choose(.area(a.id, p.id)) } } }
        }
        if found.isEmpty && !q.isEmpty { EmptyLine(text: "Keine Treffer.").padding(.horizontal, T.padCtl) }
      }
      .padding(.horizontal, T.pad).padding(.bottom, T.s4)
    }
    .scrollDismissesKeyboard(.interactively)
    .safeAreaInset(edge: .top, spacing: 0) {
      SheetHead(title: "Wohin damit?", ground: T.lift) { dismiss() } trail: {
        let homes = (store.config?.areas ?? []).filter { store.projects[$0.id]?.vault != nil }
        if !homes.isEmpty {
          Menu {
            Section("Neues Projekt in") { ForEach(homes) { a in Button(a.label) { name = ""; newIn = a } } }
          } label: { RoundIcon(icon: "plus") }
          .accessibilityLabel("Neues Projekt")
        }
      }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      HStack(spacing: T.gap) {
        Image(systemName: "magnifyingglass").foregroundStyle(T.ink2).accessibilityHidden(true)
        TextField("Bereich oder Projekt suchen", text: $query, prompt: Text("Bereich oder Projekt suchen").foregroundStyle(T.ink2)).focused($typing).submitLabel(.done).autocorrectionDisabled().textInputAutocapitalization(.never).tint(T.ink)
      }
      .font(T.body).padding(.horizontal, T.s4).frame(minHeight: T.round).background(T.liftCard, in: Capsule())
      .contentShape(Capsule()).onTapGesture { typing = true }
      .padding(.horizontal, T.pad).padding(.vertical, T.s2)
      .background(T.lift)
    }
    .task { await store.loadAllProjects() }
    .onAppear { if case .area(let a, .some) = place { open.insert(a) } }
    .alert("Neues Projekt", isPresented: Binding(get: { newIn != nil }, set: { if !$0 { newIn = nil } }), presenting: newIn) { a in
      TextField("Name des Projekts", text: $name)
      Button("Abbrechen", role: .cancel) {}
      Button("Anlegen") {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !n.isEmpty else { return }
        Task { do { choose(.area(a.id, try await store.createProject(a.id, n).id)) } catch { self.error = error.localizedDescription } }
      }
    } message: { a in Text("Legt in \(a.label) einen Ordner mit einer context.md an.") }
    .presentationDetents([.fraction(0.8), .large]).presentationDragIndicator(.visible).presentationBackground(T.lift)
  }

  private var check: some View { Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(T.ink).padding(.trailing, T.s2) }
  private func choose(_ p: StartDraft.Place) { place = p; dismiss() }
  private func row<I: View>(_ label: String, on: Bool, quiet: Bool = false, @ViewBuilder icon: () -> I, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      HStack(spacing: T.gapBar) {
        icon().frame(width: 24)
        Text(label).font(.body).foregroundStyle(quiet && !on ? T.ink2 : T.ink).lineLimit(2).multilineTextAlignment(.leading)
        Spacer(minLength: 0)
        if on { check }
      }
      .padding(.leading, T.padCtl).frame(minHeight: T.rowHeight).contentShape(Rectangle())
    }
    .buttonStyle(SidePress()).accessibilityAddTraits(on ? .isSelected : [])
  }
}

/// A sheet's head on the start page: × on the left, the title in the middle, maybe a button on the right.
struct SheetHead<Trail: View>: View {
  let title: String
  var ground = T.lift
  let close: () -> Void
  @ViewBuilder var trail: () -> Trail
  var body: some View {
    ZStack {
      // As much room on both sides as the round button takes, so the title stays in the middle.
      HStack(spacing: 0) {
        Color.clear.frame(width: T.headRoom, height: 1)
        Text(title).font(.headline).foregroundStyle(T.ink).lineLimit(1).accessibilityAddTraits(.isHeader).frame(maxWidth: .infinity)
        Color.clear.frame(width: T.headRoom, height: 1)
      }
      HStack { RoundButton(icon: "xmark", label: "Schließen", action: close); Spacer(minLength: 0); trail() }
    }
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    .padding(.horizontal, T.pad).padding(.top, T.s4).padding(.bottom, T.s3)
    .background(ground)
  }
}
