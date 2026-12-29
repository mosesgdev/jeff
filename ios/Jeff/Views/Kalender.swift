// Kalender on the iPhone (web views/Kalender.tsx and Planen.tsx, DESIGN.md "Kalender" in the phone's look): Tag, Woche
// (Monday to Friday) or Liste; neutral event cards with the Bereich's square, the now line, Jeff's suggestions in the warm
// tint. A tap on free time makes a new event there, a tap on an event opens it (Bearbeiten, Mit Jeff besprechen, Projekt,
// Löschen), a long press lifts it to drag it to another time or day. Planen shows the focus blocks as the solid cards,
// the free stretches of the working day and the open work to put into them. Everything goes through Jeff's server.
import SwiftUI

private let hourH: CGFloat = 56

struct KalenderScreen: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  /// A tab in a wide iPad window: nothing to close.
  @Environment(\.pad) private var pad
  /// It shares the window with the pane.
  @Environment(\.padTight) private var tight
  @Environment(PadNav.self) private var nav: PadNav?
  @State private var m = KalenderModel()
  @State private var open: CalEvent?
  @State private var edit: EditTarget?
  @State private var block: PlanBlock?
  @State private var gap: (Double, Double)?
  var body: some View {
    NavigationStack {
      VStack(spacing: 0) {
        if pad { padHead } else { head }
        if let e = m.error, nav?.notice(store) == nil { Text(e).font(T.meta).foregroundStyle(T.red).padding(.horizontal, T.pad).padding(.bottom, T.s15) }
        if !m.proposals.isEmpty { proposals }
        if m.planning { WorkStrip(m: m) }
        Rectangle().fill(T.hair).frame(height: 1)
        if let why = nav?.notice(store) { ScrollView { PadNotice(why: why).padding(T.pad).readingWidth(0) } }
        else if m.view == .list { KalList(m: m, color: color, open: { open = $0 }) }
        else { KalGrid(m: m, color: color, open: { open = $0 }, new: { edit = .new($0) }, block: { block = $0 }, gap: { gap = $0 }) }
      }
      .background(T.ground)
      .overlay(alignment: .bottom) { toast }
      .toolbar(.hidden, for: .navigationBar)
    }
    .task { await m.load() }
    .onChange(of: m.closeAll) { if m.closeAll { if pad { m.closeAll = false } else { dismiss() } } }
    .onChange(of: store.calTick) { Task { await m.load() } }
    .onChange(of: store.sessionsLoaded) { if pad { Task { await m.load() } } }
    .sheet(item: $open) { e in
      KalDetail(m: m, ev: m.events.first { $0.key == e.key } ?? e, color: color(m.events.first { $0.key == e.key } ?? e), onEdit: { ev in open = nil; edit = .edit(ev) }, onSession: { id in
        open = nil
        if !pad { dismiss() }
        PushRouter.shared.pending = .session(id)
      })
      .leavesForLinks()
      .presentationDetents([.medium, .large])
    }
    .sheet(item: $edit) { t in KalEditor(m: m, target: t).presentationDetents([.large]) }
    .sheet(item: $block) { b in BlockSheet(m: m, b: b, color: areaColorOf(b.area)).presentationDetents([.height(260)]) }
    .sheet(isPresented: Binding(get: { gap != nil }, set: { if !$0 { gap = nil } })) {
      if let g = gap { GapSheet(m: m, gap: g).presentationDetents([.medium]) }
    }
    .confirmationDialog(askTitle, isPresented: Binding(get: { m.ask != nil }, set: { if !$0 { m.ask?.answer(false) } }), titleVisibility: .visible) {
      Button(m.ask?.delete == true ? "Löschen" : "Ändern", role: m.ask?.delete == true ? .destructive : nil) { m.ask?.answer(true) }
      Button("Abbrechen", role: .cancel) { m.ask?.answer(false) }
    } message: { Text("Google benachrichtigt niemanden.") }
  }

  private var askTitle: String {
    guard let a = m.ask else { return "" }
    return "„\(a.title)“ hat \(a.guests == 1 ? "einen Gast" : "\(a.guests) Gäste"). Trotzdem \(a.delete ? "löschen" : "ändern")?"
  }
  private func areaColorOf(_ id: String?) -> Color {
    let all = store.config?.areas ?? []
    return id.flatMap { i in all.first { $0.id == i } }.map { areaColor($0, in: all) } ?? T.ink3
  }
  private func color(_ e: CalEvent) -> Color {
    if let a = e.area, store.config?.areas.contains(where: { $0.id == a }) == true { return areaColorOf(a) }
    return m.calendars.first { $0.id == e.calendarId }?.color.map { Color(hex: $0) } ?? T.ink3
  }

  private var head: some View {
    VStack(alignment: .leading, spacing: T.gap) {
      HStack(spacing: T.gap) {
        if !pad { Button { dismiss() } label: {
          Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(T.ink).frame(width: 40, height: 40).glassEffect(.regular.interactive(), in: Circle())
        }.buttonStyle(.plain).accessibilityLabel("Schließen") }
        VStack(alignment: .leading, spacing: 0) {
          Text(m.planning ? "Planen" : "Kalender").font(T.title()).foregroundStyle(T.ink)
          // Long where it fits ("Dienstag, 22. Dezember"), else the short form ("Di., 22. Dez."), never cut.
          ViewThatFits(in: .horizontal) {
            Text(rangeLabel).lineLimit(1)
            Text(rangeShort).lineLimit(1)
          }.font(T.meta).foregroundStyle(T.ink2).monospacedDigit()
        }
        Spacer(minLength: 0)
        Button { m.planning.toggle(); if m.planning && m.view == .list { m.view = .day } } label: {
          Image(systemName: "square.split.1x2").font(.system(size: 16, weight: .medium)).foregroundStyle(m.planning ? T.onInk : T.ink)
            .frame(width: 40, height: 40).background(m.planning ? T.ink : .clear, in: Circle()).glassEffect(.regular.interactive(), in: Circle())
        }.buttonStyle(.plain).accessibilityLabel(m.planning ? "Planen beenden" : "Planen").accessibilityAddTraits(m.planning ? .isSelected : [])
        Button { edit = .new(defaultSlot()) } label: {
          Image(systemName: "plus").font(.system(size: 18, weight: .medium)).foregroundStyle(T.onInk).frame(width: 40, height: 40).background(T.ink, in: Circle())
        }.buttonStyle(.plain).accessibilityLabel("Neuer Termin").disabled(m.writable == nil)
      }
      .windowButtons(fit: true)
      HStack(spacing: T.gap) {
        Picker("Ansicht", selection: $m.view) {
          Text("Tag").tag(CalView.day)
          Text("Woche").tag(CalView.week)
          if !m.planning { Text("Liste").tag(CalView.list) }
        }.pickerStyle(.segmented).frame(maxWidth: 220)
        Spacer(minLength: 0)
        Button { m.step(-1) } label: { Image(systemName: "chevron.left").frame(width: 34, height: 34) }.accessibilityLabel("Zurück")
        Button("Heute") { m.today() }.font(T.ui.weight(.medium))
        Button { m.step(1) } label: { Image(systemName: "chevron.right").frame(width: 34, height: 34) }.accessibilityLabel("Weiter")
      }
      .foregroundStyle(T.ink).buttonStyle(.plain)
    }
    .padding(.horizontal, T.pad).padding(.top, T.s2).padding(.bottom, T.s3)
  }

  /// iPad: everything in the one head row.
  private var padHead: some View {
    PadHeadRow {} title: {
      ViewThatFits(in: .horizontal) {
        PadHead(title: m.planning ? "Planen" : "Kalender", sub: Text(rangeLabel))
        PadHead(title: m.planning ? "Planen" : "Kalender", sub: Text(rangeShort))
      }
    } trail: {
      Group {
        Button { m.step(-1) } label: { Image(systemName: "chevron.left").frame(width: T.round, height: T.round).contentShape(Rectangle()) }.accessibilityLabel("Zurück")
        if !tight { Button("Heute") { m.today() }.font(T.ui.weight(.medium)).frame(minHeight: T.round).contentShape(Rectangle()) }
        Button { m.step(1) } label: { Image(systemName: "chevron.right").frame(width: T.round, height: T.round).contentShape(Rectangle()) }.accessibilityLabel("Weiter")
      }
      .foregroundStyle(T.ink).buttonStyle(.plain)
      if tight { tools } else { wideTools }
      Button { edit = .new(defaultSlot()) } label: {
        Image(systemName: "plus").font(.system(size: 18, weight: .medium)).foregroundStyle(T.onInk).frame(width: T.round, height: T.round).background(T.ink, in: Circle())
      }.buttonStyle(.plain).accessibilityLabel("Neuer Termin").disabled(m.writable == nil)
    }
  }
  /// Little width: view and Planen in one menu.
  private var tools: some View {
    Menu {
      Button("Heute") { m.today() }
      Picker("Ansicht", selection: $m.view) {
        Text("Tag").tag(CalView.day)
        Text("Woche").tag(CalView.week)
        if !m.planning { Text("Liste").tag(CalView.list) }
      }
      Toggle("Planen", isOn: Binding(get: { m.planning }, set: { m.planning = $0; if $0, m.view == .list { m.view = .day } }))
    } label: { RoundIcon(icon: "ellipsis") }
      .buttonStyle(.plain).accessibilityLabel("Ansicht")
  }
  @ViewBuilder private var wideTools: some View {
      Picker("Ansicht", selection: $m.view) {
        Text("Tag").tag(CalView.day)
        Text("Woche").tag(CalView.week)
        if !m.planning { Text("Liste").tag(CalView.list) }
      }.pickerStyle(.segmented).frame(width: 220)
      Button { m.planning.toggle(); if m.planning && m.view == .list { m.view = .day } } label: {
        Image(systemName: "square.split.1x2").font(.system(size: 17, weight: .semibold)).foregroundStyle(m.planning ? T.onInk : T.ink)
          .frame(width: T.round, height: T.round).background(m.planning ? T.ink : .clear, in: Circle()).glassEffect(.regular.interactive(), in: Circle())
      }.buttonStyle(.plain).accessibilityLabel(m.planning ? "Planen beenden" : "Planen").accessibilityAddTraits(m.planning ? .isSelected : [])
  }

  private var rangeLabel: String {
    let d = m.days
    guard let a = d.first, let b = d.last else { return "" }
    if m.view == .day { return Berlin.dayLong.string(from: a) }
    return "\(Berlin.dayShort.string(from: a)) – \(Berlin.dayShort.string(from: b))"
  }
  /// The same range, short: "Di., 22. Dez." or "21. – 25. Dez.".
  private var rangeShort: String {
    let d = m.days
    guard let a = d.first, let b = d.last else { return "" }
    if m.view == .day { return Berlin.dayShort.string(from: a) }
    return "\(Berlin.cal.component(.day, from: a)). – \(Berlin.dayMonth.string(from: b))"
  }
  private func defaultSlot() -> Date {
    let now = Date()
    let day = m.view == .day ? m.anchor : Berlin.day(now)
    let h = Berlin.same(day, now) ? min(Berlin.cal.component(.hour, from: now) + 1, 22) : 9
    return Berlin.at(day, minutes: Double(h * 60))
  }

  private var proposals: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: T.gap) {
        ForEach(m.proposals) { p in
          VStack(alignment: .leading, spacing: T.gapDense) {
            Text("Vorschlag von \(p.agent)").font(T.micro).foregroundStyle(T.ink2)
            Text(p.input.title ?? "").font(T.ui.weight(.semibold)).foregroundStyle(T.ink).lineLimit(1)
            if let s = p.input.start, let e = p.input.end {
              Text("\(Berlin.dayShort.string(from: Date(timeIntervalSince1970: s / 1000))), \(Berlin.time(Date(timeIntervalSince1970: s / 1000)))–\(Berlin.time(Date(timeIntervalSince1970: e / 1000)))").font(T.meta).foregroundStyle(T.ink2).monospacedDigit()
            }
            if !p.reason.isEmpty { Text(p.reason).font(T.meta).foregroundStyle(T.ink2).lineLimit(2) }
            HStack(spacing: T.gapIcon) {
              Button("Annehmen") { Task { await m.decide(p, approve: true) } }.buttonStyle(InkButton())
              Button("Ablehnen") { Task { await m.decide(p, approve: false) } }.buttonStyle(QuietButton())
            }.padding(.top, T.s05)
          }
          .padding(T.padCardC).frame(width: 250, alignment: .leading)
          .background(T.tint, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
      }.padding(.horizontal, T.pad).padding(.bottom, T.s3)
    }
  }

  @ViewBuilder private var toast: some View {
    if let t = m.toast {
      HStack(spacing: T.gapBar) {
        Text(t.text).font(T.ui).foregroundStyle(T.ink).lineLimit(2)
        if let u = t.undo { Button("Rückgängig") { u(); m.toast = nil }.font(T.ui.weight(.semibold)).foregroundStyle(T.ink).underline() }
      }
      .padding(.horizontal, T.pad).padding(.vertical, T.s3)
      .glassEffect(.regular, in: Capsule())
      .padding(.horizontal, T.pad).padding(.bottom, T.s3)
      .transition(.move(edge: .bottom).combined(with: .opacity))
      .id(t.n)
    }
  }
}

enum EditTarget: Identifiable {
  case new(Date)
  case edit(CalEvent)
  var id: String { switch self { case .new(let d): "new-\(d.timeIntervalSince1970)"; case .edit(let e): e.key } }
}

struct InkButton: ButtonStyle {
  func makeBody(configuration c: Configuration) -> some View {
    c.label.font(T.meta.weight(.semibold)).foregroundStyle(T.onInk).padding(.horizontal, T.padCtl).frame(height: 30).background(T.ink, in: Capsule()).opacity(c.isPressed ? 0.7 : 1)
  }
}
struct QuietButton: ButtonStyle {
  func makeBody(configuration c: Configuration) -> some View {
    c.label.font(T.meta.weight(.semibold)).foregroundStyle(T.ink).padding(.horizontal, T.padCtl).frame(height: 30).background(T.chip, in: Capsule()).opacity(c.isPressed ? 0.7 : 1)
  }
}

// MARK: - Grid (Tag, Woche)

extension EnvironmentValues {
  /// Tests measure where the grid's parts really are, in the grid's own coordinates (0 = midnight).
  @Entry var kalProbe: (@MainActor @Sendable (String, CGRect) -> Void)?
}
private struct KalProbe: ViewModifier {
  @Environment(\.kalProbe) private var probe
  let name: String
  func body(content: Content) -> some View {
    if let probe { content.onGeometryChange(for: CGRect.self) { $0.frame(in: .named("kalgrid")) } action: { probe(name, $0) } } else { content }
  }
}
extension View {
  fileprivate func kalProbe(_ name: String) -> some View { modifier(KalProbe(name: name)) }
}

struct KalGrid: View {
  let m: KalenderModel
  let color: (CalEvent) -> Color
  let open: (CalEvent) -> Void
  let new: (Date) -> Void
  let block: (PlanBlock) -> Void
  let gap: ((Double, Double)) -> Void
  /// The hour on top when the grid opens: two before now.
  var startHour = max(0, Berlin.cal.component(.hour, from: Date()) - 2)
  @State private var drag: (key: String, dx: CGFloat, dy: CGFloat)?
  /// The hour column grows with the type size, so "13:00" and "ganzt." stay on one line.
  @ScaledMetric(relativeTo: .caption2) private var gutter: CGFloat = 44
  /// Room above an hour's line for its label (centred on the line): the first hour shown is never cut, at the top
  /// of the day and after the scroll to the current hour.
  @ScaledMetric(relativeTo: .caption2) private var labelRoom: CGFloat = 12
  var body: some View {
    let days = m.days
    VStack(spacing: 0) {
      // day heads
      HStack(spacing: 0) {
        Color.clear.frame(width: gutter, height: 40)
        ForEach(days, id: \.self) { d in
          let today = Berlin.same(d, Date())
          Button { if m.view == .week { m.view = .day; m.anchor = d } } label: {
            HStack(spacing: T.gapDense) {
              Text("\(Berlin.cal.component(.day, from: d))").font(.subheadline.weight(.semibold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                .foregroundStyle(today ? T.onInk : T.ink).padding(.horizontal, today ? T.s15 : 0).frame(minWidth: 24, minHeight: 24)
                .background(today ? T.ink : .clear, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
              Text(Berlin.weekday.string(from: d).replacingOccurrences(of: ".", with: "")).font(T.meta).foregroundStyle(T.ink2)
            }.frame(maxWidth: .infinity, alignment: days.count == 1 ? .leading : .center).padding(.leading, days.count == 1 ? T.s2 : 0)
          }.buttonStyle(.plain).frame(height: 40)
        }
      }
      // all-day row
      if days.contains(where: { !m.allDay(on: $0).isEmpty }) {
        HStack(alignment: .top, spacing: 0) {
          Text("ganzt.").font(.caption2).foregroundStyle(T.ink3).lineLimit(1).minimumScaleFactor(0.8).frame(width: gutter - 4, alignment: .trailing).padding(.trailing, T.s1).padding(.top, T.s1)
          ForEach(days, id: \.self) { d in
            VStack(spacing: T.s05) {
              ForEach(m.allDay(on: d)) { e in
                Button { open(e) } label: {
                  HStack(spacing: T.gapDense) { Swatch7(color: color(e)); Text(e.displayTitle).font(.caption).foregroundStyle(T.ink).lineLimit(1) }
                    .padding(.horizontal, T.s15).frame(maxWidth: .infinity, minHeight: 22, alignment: .leading).background(T.surface, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                }.buttonStyle(.plain)
              }
            }.padding(.horizontal, T.s05).frame(maxWidth: .infinity)
          }
        }.padding(.bottom, T.s1)
      }
      Rectangle().fill(T.hair).frame(height: 1)
      ScrollViewReader { sp in
        ScrollView {
          ZStack(alignment: .topLeading) {
            // hours
            // Every line exactly at its hour, the number's middle on it at every type size: both hang on the same
            // height and push nothing (in a stack the number's upper half moved the lines down, not the events).
            ZStack(alignment: .topLeading) {
              ForEach(1..<24, id: \.self) { h in
                Rectangle().fill(T.hair.opacity(0.7)).frame(height: 1).kalProbe("line\(h)")
                  .overlay(alignment: .leading) {
                    Text(String(format: "%02d:00", h)).font(.caption2.monospacedDigit()).foregroundStyle(T.ink3)
                      .lineLimit(1).minimumScaleFactor(0.8).fixedSize(horizontal: false, vertical: true)
                      .kalProbe("label\(h)").frame(width: gutter - 6, alignment: .trailing)
                      .offset(x: -gutter)
                  }
                  .padding(.leading, gutter)
                  .offset(y: CGFloat(h) * hourH)
              }
            }.frame(height: hourH * 24, alignment: .top)
            // Scroll targets: one row per hour, from its line; the content margin leaves the label's upper half on top.
            // Their ids are their own: the lines above have the bare hour, and those count as standing at the top.
            VStack(spacing: 0) {
              ForEach(0..<24, id: \.self) { h in Color.clear.frame(width: 1, height: hourH).id("hour\(h)") }
            }.allowsHitTesting(false).accessibilityHidden(true)
            GeometryReader { g in
              let w = (g.size.width - gutter) / CGFloat(max(1, days.count))
              ForEach(Array(days.enumerated()), id: \.element) { i, d in
                column(d, index: i, width: w).frame(width: w, height: hourH * 24).offset(x: gutter + CGFloat(i) * w)
              }
            }.frame(height: hourH * 24)
          }
          .coordinateSpace(.named("kalgrid"))
          .padding(.bottom, T.s8)
        }
        // The first hour's label sits half above its line: room on top at scroll position 0.
        .contentMargins(.top, labelRoom, for: .scrollContent)
        .onAppear { sp.scrollTo("hour\(startHour)", anchor: .top) }
      }
    }
  }

  /// A tap at this height: the quarter of an hour it is in.
  static func slot(_ y: CGFloat) -> Double { max(0, min((Double(y / hourH) * 60 / 15).rounded(.down) * 15, 23 * 60)) }
  private func y(_ t: Double, _ day: Date) -> CGFloat { CGFloat((t - day.timeIntervalSince1970) / 3600) * hourH }

  @ViewBuilder private func column(_ d: Date, index: Int, width: CGFloat) -> some View {
    let today = Berlin.same(d, Date())
    let evs = m.timed(on: d)
    let bl = m.planning ? m.blocks(on: d) : []
    let items = evs.map { (id: $0.key, s: $0.start / 1000, e: $0.end / 1000) } + bl.map { (id: "b:" + $0.id, s: $0.s / 1000, e: $0.e / 1000) }
    let pack = Pack.columns(items)
    ZStack(alignment: .topLeading) {
      Rectangle().fill(today ? T.surface.opacity(0.5) : .clear)
        .overlay(alignment: .leading) { Rectangle().fill(T.hair.opacity(0.7)).frame(width: 1) }
        .contentShape(Rectangle())
        .onTapGesture { p in
          new(Berlin.at(d, minutes: Self.slot(p.y)))
        }
      if m.planning {
        let work = m.plan?.work ?? [8, 19]
        Rectangle().fill(T.hair.opacity(0.35)).frame(height: CGFloat(work[0]) * hourH).kalProbe("before").allowsHitTesting(false)
        Rectangle().fill(T.hair.opacity(0.35)).frame(height: CGFloat(24 - (work.count > 1 ? work[1] : 19)) * hourH).kalProbe("after").offset(y: CGFloat(work.count > 1 ? work[1] : 19) * hourH).allowsHitTesting(false)
        let busy = evs.map { ($0.start / 1000, $0.end / 1000) } + bl.map { ($0.s / 1000, $0.e / 1000) }
        ForEach(PlanTime.freeGaps(day: d, busy: busy, work: work).filter { $0.1 > Date().timeIntervalSince1970 }.map { (max($0.0, Date().timeIntervalSince1970), $0.1) }, id: \.0) { g in
          Button { gap(g) } label: {
            RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(T.ink3.opacity(0.45), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
              .overlay(alignment: .topTrailing) { if width > 70 { Text("frei · \(Berlin.dur(g.1 - g.0))").font(.caption2.monospacedDigit()).foregroundStyle(T.ink3).lineLimit(1).minimumScaleFactor(0.5).padding(T.s1) } }
          }.buttonStyle(.plain).kalProbe("gap")
            .frame(width: width - 6, height: max(16, y(g.1, d) - y(g.0, d) - 4)).offset(x: 3, y: y(g.0, d) + 2)
            .accessibilityLabel("Frei \(Berlin.time(Date(timeIntervalSince1970: g.0)))–\(Berlin.time(Date(timeIntervalSince1970: g.1))), einplanen")
        }
      }
      ForEach(evs) { e in
        let lay = pack[e.key] ?? (0, 1)
        let h = max(22, y(e.end / 1000, d) - y(e.start / 1000, d) - 3)
        let cw = width / CGFloat(lay.of)
        EventCard(e: e, color: color(e), height: h, solid: !m.planning, now: Date())
          .kalProbe("event:\(e.id)")
          .frame(width: cw - 4, height: h)
          .offset(x: CGFloat(lay.col) * cw + 2 + (drag?.key == e.key ? drag!.dx : 0), y: y(max(e.start / 1000, d.timeIntervalSince1970), d) + 1 + (drag?.key == e.key ? drag!.dy : 0))
          .zIndex(drag?.key == e.key ? 5 : 1)
          .shadow(color: .black.opacity(drag?.key == e.key ? 0.18 : 0), radius: 10, y: 4)
          .onTapGesture { open(e) }
          .gesture(e.canEdit && !e.temp && !m.planning ? lift(key: e.key, width: width) { dx, dy in
            Task { await m.move(e, to: target(e.s, dx: dx, dy: dy, width: width)) }
          } : nil)
          .accessibilityLabel("\(e.displayTitle), \(Berlin.when(e))")
          .accessibilityAddTraits(.isButton)
      }
      ForEach(bl) { b in
        let lay = pack["b:" + b.id] ?? (0, 1)
        let h = max(22, y(b.e / 1000, d) - y(b.s / 1000, d) - 3)
        let cw = width / CGFloat(lay.of)
        BlockCard(b: b, color: color(CalEvent.stub(area: b.area)), height: h)
          .kalProbe("block:\(b.id)")
          .frame(width: cw - 4, height: h)
          .offset(x: CGFloat(lay.col) * cw + 2 + (drag?.key == "b:" + b.id ? drag!.dx : 0), y: y(b.s / 1000, d) + 1 + (drag?.key == "b:" + b.id ? drag!.dy : 0))
          .zIndex(drag?.key == "b:" + b.id ? 5 : 2)
          .onTapGesture { block(b) }
          .gesture(lift(key: "b:" + b.id, width: width) { dx, dy in
            Task { await m.moveBlock(b, to: target(Date(timeIntervalSince1970: b.s / 1000), dx: dx, dy: dy, width: width).timeIntervalSince1970) }
          })
      }
      if today {
        let ny = y(Date().timeIntervalSince1970, d)
        ZStack(alignment: .leading) {
          Rectangle().fill(T.red).frame(height: 2).kalProbe("now")
          Circle().fill(T.red).frame(width: 8, height: 8).offset(x: -4)
        }.offset(y: ny - 4).allowsHitTesting(false)
      }
    }
  }

  /// Where a lifted card lands: whole days sideways (week), 15-minute steps up and down.
  private func target(_ start: Date, dx: CGFloat, dy: CGFloat, width: CGFloat) -> Date {
    let days = m.view == .week ? Int((dx / width).rounded()) : 0
    let mins = (Double(dy / hourH) * 60 / 15).rounded() * 15
    let day = Berlin.add(Berlin.day(start), days: days)
    let m0 = max(0, min(24 * 60 - 15, Berlin.minutes(start) + mins))
    return Berlin.at(day, minutes: m0)
  }

  /// A long press lifts the card (a haptic), then it follows the finger; letting go writes the new time.
  private func lift(key: String, width: CGFloat, done: @escaping (CGFloat, CGFloat) -> Void) -> some Gesture {
    LongPressGesture(minimumDuration: 0.35)
      .sequenced(before: DragGesture(minimumDistance: 0, coordinateSpace: .global))
      .onChanged { v in
        if case .second(true, let d) = v {
          if drag?.key != key { UIImpactFeedbackGenerator(style: .medium).impactOccurred() }
          let dy = (d?.translation.height ?? 0)
          let snapped = (dy / (hourH / 4)).rounded() * (hourH / 4)
          let dx = m.view == .week ? ((d?.translation.width ?? 0) / width).rounded() * width : 0
          drag = (key, dx, snapped)
        }
      }
      .onEnded { v in
        if case .second(true, let d) = v, let d { done(m.view == .week ? d.translation.width : 0, d.translation.height) }
        withAnimation(.snappy(duration: 0.2)) { drag = nil }
      }
  }
}

extension CalEvent {
  /// Only for a colour lookup (a focus block's Bereich).
  static func stub(area: String?) -> CalEvent {
    CalEvent(key: "", id: "", calendarId: "", title: "", start: 0, end: 0, allDay: false, location: nil, description: nil, meetLink: nil, attendees: [], recurring: false, recurrence: nil, recurringEventId: nil, htmlLink: nil, etag: "", status: "", canEdit: false, readOnlyReason: nil, area: area, jeff: nil, project: nil)
  }
}

private struct Swatch7: View {
  let color: Color
  var body: some View { RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 7, height: 7) }
}

/// The largest type a card of this height has room for: a short event's text stops growing, it is never squeezed.
private func cardType(_ height: CGFloat) -> DynamicTypeSize { height < 40 ? .xLarge : height < 50 ? .xxxLarge : .accessibility5 }

/// A neutral card with the Bereich's 7pt square (no coloured fill, no side bar). In Planen other people's events are hollow.
private struct EventCard: View {
  let e: CalEvent
  let color: Color
  let height: CGFloat
  let solid: Bool
  let now: Date
  var body: some View {
    // As much as fits into the time it lasts, from the top: title and time, else the title alone.
    ViewThatFits(in: .vertical) {
      if height > 38 {
        VStack(alignment: .leading, spacing: T.s05) { title(2); time }
        VStack(alignment: .leading, spacing: T.s05) { title(1); time }
      }
      title(1)
    }
    .dynamicTypeSize(...cardType(height))
    .padding(.horizontal, T.s15).padding(.vertical, height > 30 ? T.s1 : T.s05)
    .frame(maxWidth: .infinity, minHeight: 0, maxHeight: .infinity, alignment: .topLeading)
    .background(solid ? T.surface : .clear, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(T.ink.opacity(solid ? 0.08 : 0.18), lineWidth: 1))
    .opacity(e.e < now || e.temp ? 0.62 : 1)
    .contentShape(Rectangle())
  }
  private func title(_ lines: Int) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: T.gapDense) {
      Swatch7(color: color).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 1 }
      Text(e.displayTitle).font(.caption.weight(.semibold)).foregroundStyle(solid ? T.ink : T.ink2).lineLimit(lines)
    }
  }
  private var time: some View {
    Text(e.temp ? "wird angelegt …" : "\(Berlin.time(e.s))–\(Berlin.time(e.e))").font(.caption2.monospacedDigit()).foregroundStyle(T.ink3).lineLimit(1)
  }
}

/// A focus block (Planen): the solid card with its Bereich's square and a bell when it reminds.
private struct BlockCard: View {
  let b: PlanBlock
  let color: Color
  let height: CGFloat
  var body: some View {
    ViewThatFits(in: .vertical) {
      if height > 38 {
        VStack(alignment: .leading, spacing: T.s05) { title(2); time }
        VStack(alignment: .leading, spacing: T.s05) { title(1); time }
      }
      title(1)
    }
    .dynamicTypeSize(...cardType(height))
    .padding(.horizontal, T.s15).padding(.vertical, height > 30 ? T.s1 : T.s05)
    .frame(maxWidth: .infinity, minHeight: 0, maxHeight: .infinity, alignment: .topLeading)
    .background(T.surface, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(T.ink.opacity(0.14), lineWidth: 1))
    .contentShape(Rectangle())
  }
  private func title(_ lines: Int) -> some View {
    HStack(spacing: T.gapDense) {
      Swatch7(color: color)
      Text(b.title).font(.caption.weight(.semibold)).foregroundStyle(T.ink).lineLimit(lines)
      Spacer(minLength: 0)
      if b.remind { Image(systemName: "bell").font(.system(size: 9)).foregroundStyle(T.ink2) }
    }
  }
  private var time: some View {
    Text("\(Berlin.time(Date(timeIntervalSince1970: b.s / 1000)))–\(Berlin.time(Date(timeIntervalSince1970: b.e / 1000))) · \(Berlin.dur((b.e - b.s) / 1000))").font(.caption2.monospacedDigit()).foregroundStyle(T.ink3).lineLimit(1)
  }
}

// MARK: - List

private struct KalList: View {
  let m: KalenderModel
  let color: (CalEvent) -> Color
  let open: (CalEvent) -> Void
  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 0) {
        let groups = m.days.map { d in (d, m.allDay(on: d) + m.timed(on: d)) }.filter { !$0.1.isEmpty }
        if groups.isEmpty { EmptyLine(text: "Keine Termine in dieser Woche.", center: true).padding(.top, T.gapSec) }
        ForEach(groups, id: \.0) { d, evs in
          Text(Berlin.dayLong.string(from: d)).font(T.meta.weight(.medium)).foregroundStyle(Berlin.same(d, Date()) ? T.ink : T.ink3).padding(.top, T.s4).padding(.bottom, T.s15)
          ForEach(evs) { e in
            Button { open(e) } label: {
              HStack(spacing: T.gap) {
                Text(e.allDay ? "ganztägig" : "\(Berlin.time(e.s))–\(Berlin.time(e.e))").font(.caption.monospacedDigit()).foregroundStyle(T.ink3).lineLimit(e.allDay ? 1 : 2).minimumScaleFactor(0.6).frame(width: 86, alignment: .leading)
                Swatch7(color: color(e))
                Text(e.displayTitle).font(T.ui.weight(.medium)).foregroundStyle(T.ink).lineLimit(1)
                Spacer(minLength: 0)
              }.frame(minHeight: 40).contentShape(Rectangle())
            }.buttonStyle(.plain).opacity(e.e < Date() ? 0.62 : 1)
          }
        }
      }.padding(.horizontal, T.pad).padding(.bottom, T.s8)
    }
  }
}

// MARK: - Detail

private struct KalDetail: View {
  @Environment(Store.self) private var store
  let m: KalenderModel
  let ev: CalEvent
  let color: Color
  let onEdit: (CalEvent) -> Void
  let onSession: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL
  @Environment(\.padBrowser) private var docs
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: T.gapCard) {
        HStack(alignment: .top, spacing: T.gapBar) {
          Image(systemName: ev.meetLink != nil ? "video" : "calendar").font(.system(size: 17)).foregroundStyle(T.ink2).frame(width: 40, height: 40).background(T.surface, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
          VStack(alignment: .leading, spacing: T.s05) {
            Text(ev.displayTitle).font(T.title()).foregroundStyle(T.ink)
            Text(Berlin.when(ev)).font(T.ui).foregroundStyle(T.ink2).monospacedDigit()
          }
          Spacer(minLength: 0)
          if let b = badge { Text(b).font(T.micro).foregroundStyle(T.ink2).padding(.horizontal, T.padCtlSm).padding(.vertical, T.s1).background(T.surface, in: Capsule()) }
        }
        if let r = ev.readOnlyReason {
          Text(r == "calendar" ? "Dieser Kalender ist nur lesbar." : r == "type" ? "Dieser Termintyp lässt sich nur in Google ändern." : "Du bist eingeladen; der Organisator erlaubt keine Änderungen.")
            .font(T.meta).foregroundStyle(T.ink2).padding(T.padCardC).frame(maxWidth: .infinity, alignment: .leading).background(T.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        VStack(alignment: .leading, spacing: T.s3) {
          if let l = ev.meetLink { row("link") { Text(l.replacingOccurrences(of: "https://", with: "")).font(.footnote.monospaced()).foregroundStyle(T.blue).lineLimit(1) } }
          row("calendar") { HStack(spacing: T.gapIcon) { Swatch7(color: color); Text("\(areaName) · \(ev.jeff != nil ? "Fokusblock aus Planen" : ev.recurring ? "Serie" : "keine Wiederholung")").foregroundStyle(T.ink2) } }
          if let l = ev.location { row("mappin") { Text(l).foregroundStyle(T.ink2) } }
          if let d = ev.description, !d.isEmpty { row("text.alignleft") { Text(plain(d)).foregroundStyle(T.ink2).lineLimit(8) } }
          if let area = ev.area { row("folder") { EventProjectPick(m: m, ev: ev, area: area) } }
        }.font(T.ui)
        if !ev.attendees.isEmpty {
          VStack(alignment: .leading, spacing: T.gap) {
            Text("Teilnehmer · \(ev.attendees.count)").font(T.meta.weight(.medium)).foregroundStyle(T.ink3)
            ForEach(ev.attendees, id: \.email) { a in
              HStack(spacing: T.gap) {
                Text(String((a.name ?? a.email).prefix(1)).uppercased()).font(.caption).foregroundStyle(T.ink2).frame(width: 26, height: 26).background(T.surface, in: Circle())
                Text((a.name ?? a.email) + (a.isSelf ? " (du)" : "")).font(T.ui).foregroundStyle(T.ink).lineLimit(1)
                Spacer(minLength: 0)
                Text(a.organizer ? "Organisator" : resp(a.response)).font(T.meta).foregroundStyle(T.ink3)
              }
            }
          }
        }
        VStack(spacing: T.gap) {
          HStack(spacing: T.gap) {
            if ev.canEdit && !ev.temp { Button("Bearbeiten") { onEdit(ev) }.buttonStyle(WideButton()) }
            Button { Task { if let id = await m.discuss(ev) { onSession(id) } } } label: { Label("Mit Jeff besprechen", systemImage: "bubble.left") }.buttonStyle(WideButton())
          }
          if let l = ev.meetLink, let u = URL(string: l) { Button { join(u) } label: { Label("Beitreten", systemImage: "video") }.buttonStyle(WideButton(ink: true)) }
          else if let l = ev.htmlLink, let u = URL(string: l) { Button { openURL(u) } label: { Label("In Google öffnen", systemImage: "arrow.up.right.square") }.buttonStyle(WideButton()) }
          if ev.canEdit && !ev.temp {
            Button(role: .destructive) { dismiss(); Task { await m.delete(ev) } } label: { Label("Löschen", systemImage: "trash") }.buttonStyle(WideButton(red: true))
          }
        }.padding(.top, T.s1)
      }.padding(T.pad).padding(.top, T.s2)
    }
    .background(T.ground)
  }
  /// A call always opens outside, whoever runs it.
  private func join(_ u: URL) {
    if let docs { if Links.way(u) != .never { docs.outside(u) } } else { openURL(u) }
  }
  private var areaName: String { store.config?.areas.first { $0.id == ev.area }?.label ?? m.calendars.first { $0.id == ev.calendarId }?.name ?? "Kalender" }
  private var badge: String? {
    if ev.allDay { return nil }
    let now = Date()
    if ev.s <= now && now < ev.e { return "läuft gerade" }
    let mins = Int(ceil(ev.s.timeIntervalSince(now) / 60))
    if mins > 0 && mins < 60 { return "in \(mins) Min." }
    if mins >= 60 && mins < 24 * 60 { return "in \(Int((Double(mins) / 60).rounded())) Std." }
    return nil
  }
  private func resp(_ r: String?) -> String { ["accepted": "zugesagt", "declined": "abgesagt", "tentative": "vielleicht", "needsAction": "offen"][r ?? ""] ?? "" }
  private func plain(_ d: String) -> String {
    d.replacingOccurrences(of: "<br\\s*/?>", with: "\n", options: .regularExpression).replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
  }
  private func row<V: View>(_ icon: String, @ViewBuilder _ v: () -> V) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: T.gap) {
      Image(systemName: icon).font(.system(size: 14)).foregroundStyle(T.ink3).frame(width: 18)
      v()
      Spacer(minLength: 0)
    }
  }
}

struct WideButton: ButtonStyle {
  var ink = false
  var red = false
  func makeBody(configuration c: Configuration) -> some View {
    c.label.font(T.ui.weight(.semibold)).foregroundStyle(ink ? T.onInk : red ? T.red : T.ink)
      .frame(maxWidth: .infinity).frame(height: 44)
      .background(ink ? T.ink : T.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
      .opacity(c.isPressed ? 0.7 : 1)
  }
}

/// The project of an event (or its series): the open projects of its Bereich.
private struct EventProjectPick: View {
  @Environment(Store.self) private var store
  let m: KalenderModel
  let ev: CalEvent
  let area: String
  var body: some View {
    let list = store.projects[area]?.pickable(ev.project?.split(separator: "/").last.map(String.init)) ?? []
    Menu {
      Button("Kein Projekt") { Task { await m.setProject(ev, nil) } }
      ForEach(list) { p in Button(p.name) { Task { await m.setProject(ev, "\(area)/\(p.id)") } } }
    } label: {
      HStack(spacing: T.gapDense) {
        Text(name(list)).foregroundStyle(T.ink)
        Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(T.ink3)
      }
    }
    .task { if store.projects[area] == nil { await store.loadProjects(area) } }
  }
  private func name(_ list: [Project]) -> String {
    guard let p = ev.project, p.hasPrefix(area + "/") else { return "Kein Projekt" }
    let id = String(p.dropFirst(area.count + 1))
    return list.first { $0.id == id }?.name ?? id
  }
}

// MARK: - Editor (new and edit)

private struct KalEditor: View {
  let m: KalenderModel
  let target: EditTarget
  @Environment(\.dismiss) private var dismiss
  @State private var title = ""
  @State private var allDay = false
  @State private var start = Date()
  @State private var end = Date()
  @State private var location = ""
  @State private var desc = ""
  @State private var meet = false
  @State private var repeatRule = "none"
  @State private var saving = false
  @State private var err: String?
  @State private var base: CalEvent?
  private static let rules = ["none": "Keine", "RRULE:FREQ=DAILY": "Täglich", "RRULE:FREQ=WEEKLY": "Wöchentlich", "RRULE:FREQ=MONTHLY": "Monatlich", "RRULE:FREQ=YEARLY": "Jährlich"]
  var body: some View {
    NavigationStack {
      Form {
        Section { TextField("Titel", text: $title) }
        Section {
          Toggle("Ganztägig", isOn: $allDay).toggleStyle(InkSwitch())
          DatePicker("Beginn", selection: $start, displayedComponents: allDay ? .date : [.date, .hourAndMinute])
          DatePicker("Ende", selection: $end, in: start..., displayedComponents: allDay ? .date : [.date, .hourAndMinute])
        }
        .environment(\.timeZone, Berlin.zone)
        Section {
          TextField("Ort", text: $location)
          Toggle(base?.meetLink != nil ? "Google Meet" : "Google-Meet-Link hinzufügen", isOn: $meet).toggleStyle(InkSwitch()).disabled(base?.meetLink != nil)
          Picker("Wiederholung", selection: $repeatRule) {
            ForEach(["none", "RRULE:FREQ=DAILY", "RRULE:FREQ=WEEKLY", "RRULE:FREQ=MONTHLY", "RRULE:FREQ=YEARLY"], id: \.self) { Text(Self.rules[$0]!).tag($0) }
            if Self.rules[repeatRule] == nil { Text("Eigene Regel").tag(repeatRule) }
          }.disabled(base?.recurringEventId != nil)
        }
        Section("Beschreibung") { TextField("Beschreibung", text: $desc, axis: .vertical).lineLimit(3...8) }
        if let b = base, !b.guests.isEmpty {
          Section { Text("\(b.guests.map { $0.name ?? $0.email }.joined(separator: ", ")). Teilnehmer ändert Jeff nicht; Jeff lädt niemanden ein.").font(T.meta).foregroundStyle(T.ink2) }
        }
        if base == nil, let c = m.writable { Section { Text("Wird in \(c.name) angelegt, ohne Gäste und ohne Benachrichtigung.").font(T.meta).foregroundStyle(T.ink2) } }
        if let err { Section { Text(err).foregroundStyle(T.red) } }
      }
      .navigationTitle(base == nil ? "Neuer Termin" : "Termin bearbeiten")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) { Button(saving ? "Speichere …" : base == nil ? "Anlegen" : "Speichern") { Task { await save() } }.disabled(saving || title.trimmingCharacters(in: .whitespaces).isEmpty) }
      }
    }
    .onAppear(perform: fill)
    .onChange(of: start) { o, n in if end <= n { end = n.addingTimeInterval(max(900, end.timeIntervalSince(o))) } }
  }

  private func fill() {
    switch target {
    case .new(let d): start = d; end = d.addingTimeInterval(3600)
    case .edit(let e):
      base = e
      title = e.title; allDay = e.allDay; start = e.s; end = e.allDay ? Berlin.add(e.e, days: -1) : e.e
      location = e.location ?? ""; desc = e.description ?? ""; meet = e.meetLink != nil
      repeatRule = e.recurrence?.count == 1 ? e.recurrence![0] : (e.recurrence?.isEmpty ?? true) ? "none" : (e.recurrence ?? []).joined(separator: ";")
    }
  }
  private var times: (Double, Double) {
    if allDay { return (Berlin.day(start).timeIntervalSince1970, Berlin.add(Berlin.day(end), days: 1).timeIntervalSince1970) }
    return (start.timeIntervalSince1970.rounded(), end.timeIntervalSince1970.rounded())
  }
  private func save() async {
    let (s, e) = times
    guard e >= s else { err = "Zeit ungültig: das Ende liegt vor dem Beginn."; return }
    saving = true
    defer { saving = false }
    let t = title.trimmingCharacters(in: .whitespaces)
    let rec: [String]? = repeatRule == "none" ? nil : [repeatRule]
    guard let b = base else {
      var i = CalInput(title: t, start: s, end: e, allDay: allDay, location: location, description: desc)
      if meet { i.meet = true }
      if let rec { i.recurrence = .some(rec) }
      if await m.create(i) != nil { dismiss() }
      return
    }
    var i = CalInput()
    if t != b.title { i.title = t }
    let bs = b.start / 1000, be = b.end / 1000
    if allDay != b.allDay || abs(s - bs) > 30 || abs(e - be) > 30 { i.start = s; i.end = e; i.allDay = allDay }
    if location != (b.location ?? "") { i.location = location }
    if desc != (b.description ?? "") { i.description = desc }
    if meet != (b.meetLink != nil) { i.meet = meet }
    let had = b.recurrence?.count == 1 ? b.recurrence![0] : "none"
    if b.recurringEventId == nil, repeatRule != had, Self.rules[repeatRule] != nil { i.recurrence = .some(rec) }
    if i.isEmpty { dismiss(); return }
    switch await m.update(b, i) {
    case .ok, .gone: dismiss()
    case .conflict: err = "In Google geändert: die aktuelle Fassung ist geladen. Bitte noch einmal ansehen."
    default: break
    }
  }
}

// MARK: - Planen

/// The open work above the grid: what needs Alex, each Bereich's newest open projects, the free tasks. A tap puts it into
/// the next free stretch that fits (a session 45 min, a project 1 h 30, a task 30 min).
private struct WorkStrip: View {
  @Environment(Store.self) private var store
  let m: KalenderModel
  @State private var adding = false
  @State private var task = ""
  var body: some View {
    let work = openWork(store: store, plan: m.plan)
    VStack(alignment: .leading, spacing: T.s15) {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: T.gapIcon) {
          ForEach(work) { w in
            Button { Task { await m.placeFirst(w) } } label: {
              HStack(spacing: T.gapIcon) {
                if w.kind == "session" { Circle().fill(T.stNeed).frame(width: 7, height: 7) } else { Swatch7(color: colorOf(w.area)) }
                Text(w.title).font(T.meta.weight(.medium)).foregroundStyle(T.ink).lineLimit(1).frame(maxWidth: 160, alignment: .leading)
                Text(Berlin.dur(w.minutes * 60)).font(.caption2.monospacedDigit()).foregroundStyle(T.ink3)
              }.padding(.horizontal, T.padCtl).frame(height: 32).background(T.surface, in: Capsule())
            }.buttonStyle(.plain).accessibilityLabel("\(w.title) einplanen")
              .disabled(m.placing.contains(w.id)).opacity(m.placing.contains(w.id) ? 0.5 : 1)
          }
          Button { adding = true } label: { Label("Aufgabe", systemImage: "plus").font(T.meta.weight(.medium)).padding(.horizontal, T.padCtl).frame(height: 32).background(T.chip, in: Capsule()) }.buttonStyle(.plain).foregroundStyle(T.ink)
        }.padding(.horizontal, T.pad)
      }
      Text("Antippen plant es in die nächste freie Lücke; ein gestricheltes Feld im Raster plant gezielt.").font(.caption2).foregroundStyle(T.ink3).padding(.horizontal, T.pad)
    }
    .padding(.bottom, T.s2)
    .task { for a in store.config?.areas ?? [] where store.projects[a.id] == nil { await store.loadProjects(a.id) } }
    .alert("Aufgabe hinzufügen", isPresented: $adding) {
      TextField("Titel", text: $task)
      Button("Hinzufügen") { let t = task.trimmingCharacters(in: .whitespaces); task = ""; if !t.isEmpty { Task { await m.addTask(t) } } }
      Button("Abbrechen", role: .cancel) { task = "" }
    }
  }
  private func colorOf(_ id: String?) -> Color {
    let all = store.config?.areas ?? []
    return id.flatMap { i in all.first { $0.id == i } }.map { areaColor($0, in: all) } ?? T.ink3
  }
}

@MainActor func openWork(store: Store, plan: Plan?) -> [PlanWork] {
  let need = store.sessions.filter { $0.archived != true && $0.side != true && $0.needsYou }.prefix(6).map { PlanWork(id: "session:\($0.id)", kind: "session", title: $0.title, area: $0.area, minutes: 45, ref: $0.id) }
  let projects = (store.config?.areas ?? []).flatMap { a in
    (store.projects[a.id]?.projects ?? []).filter { $0.closed == nil }.sorted { $0.updated > $1.updated }.prefix(4).map { PlanWork(id: "project:\(a.id)/\($0.id)", kind: "project", title: $0.name, area: a.id, minutes: 90, ref: "\(a.id)/\($0.id)") }
  }
  let tasks = (plan?.tasks ?? []).map { PlanWork(id: "task:\($0.id)", kind: "task", title: $0.title, area: $0.area, minutes: 30, ref: $0.id) }
  return Array(need) + projects + tasks
}

/// A free stretch tapped: what to put into it.
private struct GapSheet: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  let m: KalenderModel
  let gap: (Double, Double)
  var body: some View {
    NavigationStack {
      List {
        Section("Frei \(Berlin.time(Date(timeIntervalSince1970: gap.0)))–\(Berlin.time(Date(timeIntervalSince1970: gap.1))) · \(Berlin.dur(gap.1 - gap.0))") {
          ForEach(openWork(store: store, plan: m.plan)) { w in
            Button { dismiss(); Task { await m.placeBlock(w, at: PlanTime.snapped(gap.0)) } } label: {
              HStack { Text(w.title).foregroundStyle(T.ink).lineLimit(1); Spacer(); Text(Berlin.dur(w.minutes * 60)).font(.caption.monospacedDigit()).foregroundStyle(T.ink3) }
            }
          }
        }
      }
      .navigationTitle("Einplanen").navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } } }
    }
  }
}

/// A focus block tapped: its time, Zur Session / Zum Projekt, Block löschen.
private struct BlockSheet: View {
  @Environment(\.dismiss) private var dismiss
  let m: KalenderModel
  let b: PlanBlock
  let color: Color
  var body: some View {
    VStack(alignment: .leading, spacing: T.gapCard) {
      HStack(spacing: T.gap) { Swatch7(color: color); Text(b.title).font(T.title()).foregroundStyle(T.ink).lineLimit(2) }
      Text("\(Berlin.dayLong.string(from: Date(timeIntervalSince1970: b.s / 1000))) · \(Berlin.time(Date(timeIntervalSince1970: b.s / 1000)))–\(Berlin.time(Date(timeIntervalSince1970: b.e / 1000)))").font(T.ui).foregroundStyle(T.ink2).monospacedDigit()
      Text("Fokusblock in Google: nur in deinem Kalender, ohne Gäste und ohne Meet-Link\(b.remind ? "; Jeff erinnert zum Beginn" : "").").font(T.meta).foregroundStyle(T.ink3)
      HStack(spacing: T.gap) {
        if b.kind == "session", let r = b.ref { Button("Zur Session") { dismiss(); m.closeAll = true; PushRouter.shared.pending = .session(r) }.buttonStyle(WideButton()) }
        Button(role: .destructive) { dismiss(); Task { await m.deleteBlock(b) } } label: { Label("Block löschen", systemImage: "trash") }.buttonStyle(WideButton(red: true))
      }
    }.padding(T.pad).frame(maxWidth: .infinity, alignment: .leading)
  }
}

extension Notification.Name {
  /// Debug switch `JeffOpenCalendar` (Simulator screenshots): the Kalender opens at start.
  static let jeffCalendar = Notification.Name("jeffCalendar")
}
