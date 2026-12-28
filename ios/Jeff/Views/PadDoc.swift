// A picture or PDF from a chat beside it (iPad, DESIGN.md §12 "iPad"): zoom with two fingers or a double tap, a grip
// between the two that can be dragged, × or Esc closes it. Every other file opens in Quick Look as on the iPhone.
import PDFKit
import SwiftUI

struct PadDocPane: View {
  let file: URL
  let kind: PadDocs.Kind
  let close: () -> Void
  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: T.gap) {
        Text(file.lastPathComponent).font(.headline).foregroundStyle(T.ink).lineLimit(1).truncationMode(.middle)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityAddTraits(.isHeader)
        ShareLink(item: file) { RoundIcon(icon: "square.and.arrow.up") }.buttonStyle(.plain).accessibilityLabel("Teilen")
        RoundButton(icon: "xmark", label: "Schließen", action: close)
      }
      .padding(.horizontal, T.pad).padding(.vertical, T.s1)
      Group {
        switch kind {
        case .image: ZoomImage(file: file)
        case .pdf: PDFPages(file: file)
        }
      }
      .accessibilityLabel(file.lastPathComponent)
    }
    .background(T.surface.ignoresSafeArea(edges: .bottom))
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
    .accessibilityLabel("Teiler zwischen Chat und Dokument")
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
