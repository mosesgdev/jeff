// What stands beside a chat (iPad, DESIGN.md §12 "iPad"): web pages (Core/WebTab.swift), a picture or a PDF, in one pane
// with one head. A picture zooms with two fingers or a double tap; the grip between the two can be dragged; × or Esc closes
// the pane. Every other file opens in Quick Look as on the iPhone.
import PDFKit
import QuickLook
import SwiftUI
import WebKit

struct PadPane: View {
  let docs: PadDocs
  /// Over the whole of a narrow window.
  var full = false
  @State private var width: CGFloat = 0
  @FocusState private var typing: Bool
  @State private var address = ""

  var body: some View {
    let slim = width > 0 && width < PadLayout.slim, tab = docs.page
    VStack(spacing: 0) {
      PadHeadRow(name: "doc") {
        if let tab { WebSteps(tab: tab, slim: slim) }
      } title: {
        title(tab)
      } trail: {
        if let tab { WebMenu(tab: tab, docs: docs, slim: slim) }
        else if let f = docs.file { ShareLink(item: f) { RoundIcon(icon: "square.and.arrow.up") }.buttonStyle(.plain).accessibilityLabel("Teilen") }
        RoundButton(icon: "xmark", label: "Schließen") { docs.close() }
      }
      .modifier(ClearOfButtons(on: full))
      if docs.items.count > 1 { PadTabRow(docs: docs) }
      stage
        .overlay(alignment: .top) { if let tab { WebBar(tab: tab) } }
    }
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    .background(T.surface.ignoresSafeArea(edges: full ? .all : .bottom))
    .accessibilityElement(children: .contain)
    .accessibilityAction(.escape) { docs.escape() }
  }

  /// Everything the pane shows lies in this one room, under its head: marks drawn over a page, a picture or a PDF would be
  /// one more layer here.
  @ViewBuilder private var stage: some View {
    ZStack {
      switch docs.current {
      case .page(let t): WebPage(tab: t, docs: docs).id(t.id)
      case .file(let u, .image): ZoomImage(file: u).accessibilityLabel(u.lastPathComponent)
      case .file(let u, .pdf): PDFPages(file: u).accessibilityLabel(u.lastPathComponent)
      case nil: Color.clear
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .padProbe("doc.stage")
  }

  @ViewBuilder private func title(_ tab: WebTab?) -> some View {
    if let tab, docs.editing {
      TextField("Adresse oder Suche", text: $address)
        .font(T.ui).foregroundStyle(T.ink).focused($typing)
        .keyboardType(.webSearch).textContentType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.go)
        .padding(.horizontal, T.padCtl).frame(height: T.composerSide).background(T.chip, in: Capsule())
        .onAppear {
          address = Links.shown(tab.url?.absoluteString ?? "")
          typing = true
          // Ready to be typed over, as in Safari.
          Task { UIApplication.shared.sendAction(#selector(UIResponder.selectAll(_:)), to: nil, from: nil, for: nil) }
        }
        .onChange(of: typing) { if !typing { docs.editing = false } }
        .onSubmit { go(tab) }
        .accessibilityLabel("Adresse")
    } else if let tab {
      Button { docs.editing = true } label: {
        PadHead(title: tab.name, sub: tab.name == tab.host || tab.host.isEmpty ? nil : Text(tab.host))
          // The whole room between the buttons, also under a short title.
          .frame(maxWidth: .infinity, minHeight: T.round, alignment: .leading).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityHint("Adresse ändern")
    } else {
      Text(docs.file?.lastPathComponent ?? "").font(PadHead.font).foregroundStyle(T.ink).lineLimit(1).truncationMode(.middle)
        .accessibilityAddTraits(.isHeader)
    }
  }
  private func go(_ tab: WebTab) {
    docs.editing = false
    // Unchanged it is the page itself: its token is not in the field, and must not get lost.
    if address == Links.shown(tab.url?.absoluteString ?? "") { tab.retry(); return }
    guard let u = Links.typed(address) else { return }
    if Links.way(u) == .outside, !Links.meeting(u) { docs.outside(u) } else { tab.load(u) }
  }
}

/// In a narrow window the head has the window's own three buttons in its corner: the whole row gives way.
private struct ClearOfButtons: ViewModifier {
  let on: Bool
  func body(content: Content) -> some View { if on { content.windowButtons(fit: true) } else { content } }
}

/// A narrow iPad window: the same pane over everything, and links lead into it. On the iPhone the view itself.
struct PadNarrow: ViewModifier {
  let pad: PadNav
  let nav: AppNav
  var calendar = false
  @Environment(\.accessibilityReduceMotion) private var still
  func body(content: Content) -> some View {
    if ChatKeep.on {
      let docs = pad.narrow(nav, calendar: calendar)
      content.links(docs)
        .accessibilityHidden(docs.isOpen)
        // Over the page, not presented: the chat under it is never left, so a dictation there goes on.
        .overlay {
          if docs.isOpen {
            // Modal for VoiceOver: hiding the content alone leaves the pages of a navigation stack readable.
            PadPane(docs: docs, full: true).accessibilityAddTraits(.isModal).transition(.opacity)
              .onAppear { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
          }
        }
        .animation(still ? nil : .easeOut(duration: 0.2), value: docs.isOpen)
    } else { content }
  }
}

/// The pane's tabs, from two on.
private struct PadTabRow: View {
  let docs: PadDocs
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var width: CGFloat = 0
  var body: some View {
    ScrollViewReader { scroller in
      ScrollView(.horizontal, showsIndicators: false) {
        PadTabRoom(room: width - 2 * T.padCtlSm, gap: T.gapDense) {
          ForEach(docs.items) { i in tab(i, on: i.id == docs.front).id(i.id).padProbe("doc.tab.\(i.name)") }
        }
        .padding(.horizontal, T.padCtlSm)
      }
      .onChange(of: docs.front, initial: true) { if let f = docs.front { withAnimation(still ? nil : .snappy(duration: 0.25)) { scroller.scrollTo(f) } } }
      // A window made smaller must not cut off the tab in front.
      .onChange(of: width) { if let f = docs.front { scroller.scrollTo(f) } }
      .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }
    .frame(height: T.round)
    .padProbe("doc.tabs")
    .dynamicTypeSize(...DynamicTypeSize.xLarge)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Offene Seiten")
  }
  private func tab(_ i: PadDocs.Item, on: Bool) -> some View {
    HStack(spacing: 0) {
      Button { docs.choose(i.id) } label: {
        Text(i.name).font(T.ui.weight(on ? .semibold : .regular)).foregroundStyle(on ? T.ink : T.ink2).lineLimit(1).truncationMode(.tail)
          .padding(.leading, T.padCtl).padding(.trailing, on ? 0 : T.padCtl)
          .frame(height: T.round).contentShape(Rectangle())
      }
      .accessibilityAddTraits(on ? .isSelected : [])
      .accessibilityAction(named: "Schließen") { docs.close(i.id) }
      if on {
        Button { docs.close(i.id) } label: {
          Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(T.ink2).frame(width: T.s8 + T.s2, height: T.round).contentShape(Rectangle())
        }
        .accessibilityLabel("\(i.name) schließen")
      }
    }
    .buttonStyle(PillPress())
    .background { if on { Capsule().fill(T.chip).padding(.vertical, T.s15) } }
    .contentShape(.hoverEffect, Capsule().inset(by: T.s15)).hoverEffect(.highlight)
    .contextMenu { Button("Schließen", systemImage: "xmark") { docs.close(i.id) } }
  }
}

/// The tabs share the row: every title whole while there is room. Short of it only the long ones give way, down to
/// `least`; then the row scrolls.
struct PadTabRoom: Layout {
  let room: CGFloat, gap: CGFloat
  static let least: CGFloat = 232
  static func cap(_ widths: [CGFloat], room: CGFloat, gap: CGFloat) -> CGFloat {
    var left = room - gap * CGFloat(max(0, widths.count - 1))
    for (i, w) in widths.sorted().enumerated() {
      let share = left / CGFloat(widths.count - i)
      if w > share { return max(least, share.rounded(.down)) }
      left -= w
    }
    return .infinity
  }
  private func sizes(_ subviews: Subviews) -> [CGSize] {
    let own = subviews.map { $0.sizeThatFits(.unspecified) }, cap = Self.cap(own.map(\.width), room: room, gap: gap)
    return own.map { CGSize(width: min($0.width, cap), height: $0.height) }
  }
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let s = sizes(subviews)
    return CGSize(width: s.map(\.width).reduce(0, +) + gap * CGFloat(max(0, s.count - 1)), height: s.map(\.height).max() ?? 0)
  }
  func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var x = b.minX
    for (v, s) in zip(subviews, sizes(subviews)) {
      v.place(at: CGPoint(x: x, y: b.midY), anchor: .leading, proposal: ProposedViewSize(s))
      x += s.width + gap
    }
  }
}

/// Never wider than `max`, and no wider than its content, so what is centred looks centred.
private struct Hug: Layout {
  let max: CGFloat
  private func fit(_ p: ProposedViewSize) -> ProposedViewSize { ProposedViewSize(width: Swift.min(max, p.width ?? max), height: nil) }
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize { subviews.first?.sizeThatFits(fit(proposal)) ?? .zero }
  func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(at: b.origin, proposal: ProposedViewSize(width: b.width, height: b.height))
  }
}

// MARK: - A web page

private struct WebStep: View {
  let label: String, icon: String
  var off = false
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      Image(systemName: icon).font(.system(size: 17, weight: .medium)).foregroundStyle(off ? T.ink4 : T.ink)
        .frame(width: T.round, height: T.round).contentShape(Rectangle())
    }
    .buttonStyle(ComposerPress()).contentShape(.hoverEffect, Circle()).hoverEffect(.highlight).disabled(off).accessibilityLabel(label)
  }
}

private struct WebSteps: View {
  let tab: WebTab
  let slim: Bool
  var body: some View {
    // The first glyph stands on the page margin, its hit area reaches past it.
    HStack(spacing: 0) {
      WebStep(label: "Zurück", icon: "chevron.left", off: !tab.canBack && !tab.behind) { tab.back() }
      if !slim {
        WebStep(label: "Vor", icon: "chevron.right", off: !tab.canForward) { tab.forward() }
        WebStep(label: "Neu laden", icon: "arrow.clockwise") { tab.retry() }
      }
    }
    .padding(.leading, -T.gapBar)
  }
}

private struct WebMenu: View {
  let tab: WebTab
  let docs: PadDocs
  let slim: Bool
  var body: some View {
    Menu {
      if slim {
        Button("Vor", systemImage: "chevron.right") { tab.forward() }.disabled(!tab.canForward)
        Button("Neu laden", systemImage: "arrow.clockwise") { tab.retry() }
        Divider()
      }
      if let u = tab.url {
        Button("Link kopieren", systemImage: "doc.on.doc") { UIPasteboard.general.string = u.absoluteString }
        // Its name instead of the address: the sheet would show the token.
        ShareLink(item: u, preview: SharePreview(tab.name)) { Label("Teilen", systemImage: "square.and.arrow.up") }
        Button("In Safari öffnen", systemImage: "safari") { docs.safari(u) }
      }
    } label: { RoundIcon(icon: "ellipsis") }
      .buttonStyle(.plain).accessibilityLabel("Mehr")
  }
}

/// The line under the head while a page loads.
private struct WebBar: View {
  let tab: WebTab
  @Environment(\.accessibilityReduceMotion) private var still
  var body: some View {
    let on = tab.loading && tab.failure == nil
    ZStack {
      if on {
        GeometryReader { g in
          Rectangle().fill(T.ink).frame(width: g.size.width * max(0.06, tab.progress))
            .animation(still ? nil : .easeOut(duration: 0.25), value: tab.progress)
        }
        .accessibilityElement().accessibilityLabel("Seite lädt")
        .transition(.opacity)
      }
    }
    .frame(height: T.s05).animation(.easeOut(duration: 0.2), value: on)
    .allowsHitTesting(false)
  }
}

/// The page and what may lie over it: its ground until it paints, a failure, a question, a file.
private struct WebPage: View {
  let tab: WebTab
  let docs: PadDocs
  @State private var look: URL?
  @Environment(\.accessibilityReduceMotion) private var still
  var body: some View {
    let rise = AnyTransition.opacity.combined(with: .offset(y: still ? 0 : T.s2))
    ZStack {
      WebStage(tab: tab).ignoresSafeArea(.container, edges: .bottom)
        .accessibilityHidden(tab.failure != nil || tab.ask != nil)
      if !tab.painted || tab.failure != nil { T.surface.ignoresSafeArea(edges: .bottom) }
      if let f = tab.failure { fail(f) }
    }
    .overlay(alignment: tab.painted ? .bottom : .center) {
      VStack(spacing: T.gap) {
        if let c = tab.code, tab.failure == nil { note(WebFail.http(c, tab.host), icon: "exclamationmark.triangle") { again; outside }.transition(rise) }
        if let f = tab.file { fileNote(f).transition(rise) }
      }
      .padding(T.pad)
      .animation(.easeOut(duration: 0.2), value: tab.code).animation(.easeOut(duration: 0.2), value: tab.file == nil)
    }
    .overlay { if let a = tab.ask { WebQuestion(ask: a).id(ObjectIdentifier(a)).transition(.opacity) } }
    .animation(.easeOut(duration: 0.15), value: tab.ask == nil)
    .animation(.easeOut(duration: 0.15), value: tab.painted)
    .quickLookPreview($look)
  }

  private var again: some View { Button("Erneut versuchen") { tab.retry() }.buttonStyle(PillButtonStyle()) }
  @ViewBuilder private var outside: some View {
    if let u = tab.url { Button("In Safari öffnen") { docs.safari(u) }.buttonStyle(PillButtonStyle(primary: false)) }
  }
  private func fail(_ f: WebFail) -> some View {
    Hug(max: 420 - 2 * T.s6) {
      VStack(alignment: .leading, spacing: T.gap) {
        Image(systemName: f.icon).font(.title2).foregroundStyle(T.ink2).accessibilityHidden(true)
        Text(f.title(tab.host)).font(T.section).foregroundStyle(T.ink).accessibilityAddTraits(.isHeader)
        Text(f.text).font(T.ui).foregroundStyle(T.ink2)
        FlowRow(spacing: T.gap) { again; outside }.padding(.top, T.s2)
      }
      .padProbe("doc.fail")
    }
    .padding(T.s6)
  }

  private func note<B: View>(_ text: String, icon: String, @ViewBuilder _ buttons: () -> B) -> some View {
    VStack(alignment: .leading, spacing: T.gapBar) {
      Label { Text(text).lineLimit(3) } icon: { Image(systemName: icon).foregroundStyle(T.ink2) }
        .font(T.ui.weight(.medium)).foregroundStyle(T.ink)
      FlowRow(spacing: T.gap) { buttons() }
    }
    .padding(T.padCard).frame(maxWidth: 420, alignment: .leading)
    .background(T.lift, in: RoundedRectangle(cornerRadius: T.startCard, style: .continuous))
    .shadow(color: .black.opacity(0.16), radius: 16, y: 4)
    .padProbe("doc.note")
  }
  @ViewBuilder private func fileNote(_ f: WebFile) -> some View {
    if f.failed {
      note("\(f.name) wurde nicht geladen", icon: "exclamationmark.triangle") {
        if f.request != nil { Button("Erneut versuchen") { tab.retryFile() }.buttonStyle(PillButtonStyle()) }
        outside
        Button("Schließen") { tab.dropFile() }.buttonStyle(PillButtonStyle(primary: false))
      }
    } else if let u = f.file {
      note(f.name, icon: "doc") {
        Button("Öffnen") { if !docs.show(u) { look = u } }.buttonStyle(PillButtonStyle())
        ShareLink(item: u) { Text("Teilen") }.buttonStyle(PillButtonStyle(primary: false))
        Button("Schließen") { tab.dropFile() }.buttonStyle(PillButtonStyle(primary: false))
      }
    } else {
      note(f.part > 0 ? "\(f.name) lädt, \(Int(f.part * 100)) %" : "\(f.name) lädt", icon: "arrow.down.circle") {
        Button("Abbrechen") { tab.dropFile() }.buttonStyle(PillButtonStyle(primary: false))
      }
      .monospacedDigit()
    }
  }
}

/// alert, confirm and prompt, and "wants to open another app": over the page, never over the app.
private struct WebQuestion: View {
  @Bindable var ask: WebAsk
  @FocusState private var typing: Bool
  @State private var wordsHeight: CGFloat = 0
  var body: some View {
    ZStack {
      Color.black.opacity(0.3).ignoresSafeArea(edges: .bottom)
      VStack(alignment: .leading, spacing: T.gapBar) {
        Text(ask.kind == .app ? "\(site) will eine andere App öffnen" : "\(site) sagt").font(ask.kind == .app ? T.section : T.meta)
          .foregroundStyle(ask.kind == .app ? T.ink : T.ink2).accessibilityAddTraits(.isHeader)
        if !ask.text.isEmpty {
          // As tall as its words; a long text scrolls.
          ScrollView { words.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { wordsHeight = $0 } }
            .frame(maxHeight: min(wordsHeight, 280)).scrollBounceBehavior(.basedOnSize)
        }
        if ask.kind == .prompt {
          TextField("Antwort", text: $ask.field).font(T.body).focused($typing).submitLabel(.done).onSubmit { ask.answer(ask.field) }
            .padding(.horizontal, T.padCtl).frame(height: T.round).background(T.liftCard, in: RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous))
            .onAppear { typing = true }
        }
        HStack(spacing: T.gap) {
          Spacer(minLength: 0)
          if ask.kind != .alert { Button("Abbrechen") { ask.answer(nil) }.buttonStyle(PillButtonStyle(primary: false)) }
          Button(ask.kind == .app ? "Öffnen" : "OK") { ask.answer(ask.field) }.buttonStyle(PillButtonStyle())
        }
      }
      .padding(T.s6).frame(maxWidth: 360)
      .background(T.lift, in: RoundedRectangle(cornerRadius: T.startCard, style: .continuous))
      .padding(T.pad)
      .padProbe("doc.ask")
    }
    .accessibilityElement(children: .contain).accessibilityAddTraits(.isModal)
  }
  private var site: String { ask.host.isEmpty ? "Die Seite" : ask.host }
  private var words: some View { Text(ask.text).font(T.body).foregroundStyle(T.ink).frame(maxWidth: .infinity, alignment: .leading) }
}

/// Holds the tab's own web view, which outlives every layout. The holder that came on screen last has it: while the window
/// changes its layout the old one is still there for a moment, and must not take it back.
private struct WebStage: UIViewRepresentable {
  let tab: WebTab
  func makeUIView(context: Context) -> Holder { Holder(tab) }
  func updateUIView(_ v: Holder, context: Context) { v.put() }

  final class Holder: UIView {
    private let tab: WebTab
    private var last = CGSize.zero
    init(_ t: WebTab) {
      tab = t; super.init(frame: .zero)
      registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (v: Holder, _) in v.tab.tone() }
    }
    required init?(coder: NSCoder) { fatalError() }
    override func didMoveToWindow() { super.didMoveToWindow(); if window != nil { tab.holder = self; tab.wake(); put() } }
    override func layoutSubviews() { super.layoutSubviews(); if bounds.size != last { last = bounds.size; tab.tone() } }
    func put() {
      guard tab.holder === self, let w = tab.web, w.superview !== self else { return }
      w.frame = bounds
      w.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      addSubview(w)
    }
  }
}

/// The bar between chat and document.
struct PadGrip: View {
  let docs: PadDocs
  let beside: Bool
  let size: CGSize
  @State private var from: CGFloat?
  var body: some View {
    ZStack {
      T.ground.ignoresSafeArea(edges: .bottom)
      Capsule().fill(from == nil ? T.ink4 : T.ink2).frame(width: beside ? 5 : 40, height: beside ? 40 : 5)
        .animation(.easeOut(duration: 0.15), value: from == nil)
    }
    // 44 pt to take hold of, 17 to see.
    .contentShape(Rectangle().inset(by: (PadSplit.bar - T.round) / 2))
    .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .global)
      .onChanged { g in
        let start = from ?? share
        from = start
        set(start + (beside ? g.translation.width / max(1, size.width) : g.translation.height / max(1, size.height)))
      }
      .onEnded { _ in from = nil })
    .hoverEffect(.highlight)
    .accessibilityElement()
    .accessibilityLabel("Teiler zum Nebenbereich")
    .accessibilityValue("\(Int(share * 100)) Prozent")
    .accessibilityAdjustableAction { set(share + ($0 == .increment ? 0.1 : -0.1)) }
  }
  private var share: CGFloat { beside ? docs.chat : docs.doc }
  /// Kept inside what the page allows, so a drag past the end does not have to be undone first.
  private func set(_ x: CGFloat) {
    let room = beside ? size.width : size.height
    guard room > 0 else { return }
    let v = PadSplit.clamp(x * room, room - PadSplit.bar) / room
    if beside { docs.chat = v } else { docs.doc = v }
  }
}

private struct PDFPages: UIViewRepresentable {
  let file: URL
  func makeUIView(context: Context) -> PDFView {
    let v = PDFView()
    v.autoScales = true
    v.displayMode = .singlePageContinuous
    v.backgroundColor = .clear
    return v
  }
  func updateUIView(_ v: PDFView, context: Context) {
    guard v.document?.documentURL != file else { return }
    v.document = PDFDocument(url: file)
    v.autoScales = true
  }
}

/// A picture that fits its room; two fingers or a double tap zoom in.
private struct ZoomImage: UIViewRepresentable {
  let file: URL
  func makeUIView(context: Context) -> ZoomView { ZoomView() }
  func updateUIView(_ v: ZoomView, context: Context) { v.show(file) }
}

final class ZoomView: UIScrollView, UIScrollViewDelegate {
  private let picture = UIImageView()
  private var file: URL?
  private var laid = CGSize.zero

  init() {
    super.init(frame: .zero)
    delegate = self
    showsVerticalScrollIndicator = false; showsHorizontalScrollIndicator = false
    contentInsetAdjustmentBehavior = .never
    picture.isUserInteractionEnabled = true
    picture.accessibilityIgnoresInvertColors = true
    // The scroll view carries the name; the picture itself would read out its file path.
    picture.isAccessibilityElement = false
    // A picture's edge stays visible on the ground: a hairline, black in light, white in dark.
    outline()
    registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (v: ZoomView, _: UITraitCollection) in v.outline() }
    addSubview(picture)
    let twice = UITapGestureRecognizer(target: self, action: #selector(tapped))
    twice.numberOfTapsRequired = 2
    addGestureRecognizer(twice)
  }
  required init?(coder: NSCoder) { fatalError() }

  func show(_ f: URL) {
    guard f != file else { return }
    file = f
    picture.image = UIImage(contentsOfFile: f.path)
    laid = .zero
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard let s = picture.image?.size, s.width > 0, s.height > 0, bounds.width > 0, bounds.height > 0 else { return }
    if laid != bounds.size {
      // A new room (the grip, a turned iPad): fit again; who had zoomed in stays zoomed in.
      let was = laid == .zero || minimumZoomScale == 0 ? 1 : max(1, zoomScale / minimumZoomScale)
      laid = bounds.size
      zoomScale = 1
      picture.frame = CGRect(origin: .zero, size: s)
      contentSize = s
      let room = CGSize(width: max(1, bounds.width - 2 * T.pad), height: max(1, bounds.height - 2 * T.pad))
      let fit = min(room.width / s.width, room.height / s.height, 1)
      minimumZoomScale = fit
      maximumZoomScale = max(fit * 6, 2)
      zoomScale = min(fit * was, maximumZoomScale)
    }
    centre()
  }
  private func outline() {
    picture.layer.borderColor = (traitCollection.userInterfaceStyle == .dark ? UIColor.white : .black).withAlphaComponent(0.1).cgColor
  }
  private func centre() {
    picture.layer.borderWidth = 1 / max(0.01, zoomScale)
    let x = max(0, (bounds.width - contentSize.width) / 2), y = max(0, (bounds.height - contentSize.height) / 2)
    let i = UIEdgeInsets(top: y, left: x, bottom: y, right: x)
    if contentInset != i { contentInset = i }
  }
  func viewForZooming(in _: UIScrollView) -> UIView? { picture }
  func scrollViewDidZoom(_: UIScrollView) { centre() }
  @objc private func tapped(_ g: UITapGestureRecognizer) {
    if zoomScale > minimumZoomScale * 1.05 { setZoomScale(minimumZoomScale, animated: true); return }
    let to = min(minimumZoomScale * 2.5, maximumZoomScale), p = g.location(in: picture)
    zoom(to: CGRect(x: p.x - bounds.width / to / 2, y: p.y - bounds.height / to / 2, width: bounds.width / to, height: bounds.height / to), animated: true)
  }
}
