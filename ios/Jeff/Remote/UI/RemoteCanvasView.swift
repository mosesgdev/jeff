// From PinchDesk (MIT, © 2026 PinchDesk contributors), changed for Jeff. See ios/THIRD_PARTY_NOTICES.md.
import SwiftUI
import UIKit

enum PointerMode: String {
    /// The whole screen is a trackpad that moves the remote pointer.
    case trackpad
    /// Taps land where the finger is.
    case touch
}

/// Lets SwiftUI controls drive the UIKit canvas.
@MainActor @Observable
final class CanvasController {
    fileprivate(set) var isZoomed = false
    @ObservationIgnored fileprivate weak var view: RemoteCanvasView?

    func toggleZoom() { view?.toggleZoom() }
}

struct RemoteCanvas: UIViewRepresentable {
    let session: RemoteSession
    let controller: CanvasController
    var mode = PointerMode.touch

    func makeUIView(context: Context) -> RemoteCanvasView {
        let view = RemoteCanvasView(session: session, controller: controller)
        view.mode = mode
        return view
    }

    func updateUIView(_ view: RemoteCanvasView, context: Context) {
        view.mode = mode
    }
}

/// Draws the Mac's screen and carries out gestures made on it.
final class RemoteCanvasView: TouchSurfaceView {
    var mode = PointerMode.touch {
        didSet {
            guard mode != oldValue else { return }
            layoutScreen()
            if mode == .trackpad { revealPointer() }
        }
    }

    private let session: RemoteSession
    private let controller: CanvasController
    private let screenLayer = CALayer()
    /// The last whole picture, under a streamed part: moving about shows something at once.
    private let backLayer = CALayer()
    private let pointerLayer = CALayer()

    private var scale: CGFloat = 1
    private var offset: CGSize = .zero
    private var pointer: CGPoint = .zero
    private var laidOutArea: CGRect = .zero
    private var laidOutBounds: CGSize = .zero
    private var laidOutSpot: CGRect?

    private var pinchStartScale: CGFloat = 1
    private var pinchStartOffset: CGSize = .zero
    private var pinchAnchor: CGPoint = .zero
    private var slideScrolls = false
    /// The hold began on the black area beside the picture.
    private var holdMissed = false
    private var scroll = ScrollMotion()
    private var scrollPoint: CGPoint = .zero
    private var panVelocity: CGPoint = .zero
    private var motionLink: CADisplayLink?
    private var heldButtons: UInt8 = 0
    private var lastTap: (time: CFTimeInterval, location: CGPoint, remote: CGPoint)?
    private let haptic = UIImpactFeedbackGenerator(style: .medium)

    init(session: RemoteSession, controller: CanvasController) {
        self.session = session
        self.controller = controller
        super.init(frame: .zero)
        backgroundColor = .clear
        clipsToBounds = true
        isAccessibilityElement = true
        accessibilityLabel = "Bildschirm des Mac"
        accessibilityIdentifier = "remoteCanvas"
        accessibilityTraits = .allowsDirectInteraction

        screenLayer.minificationFilter = .trilinear
        screenLayer.minificationFilterBias = -0.5
        pointerLayer.shadowOpacity = 0.4
        pointerLayer.shadowRadius = 1.5
        pointerLayer.shadowOffset = CGSize(width: 0, height: 1)
        layer.addSublayer(backLayer)
        layer.addSublayer(screenLayer)
        layer.addSublayer(pointerLayer)
        onAction = { [weak self] action in
            guard let self else { return }
            self.perform(action, on: self.mode)
        }
        onTouchDown = { [weak self] in self?.stopMotion() }

        installPointer()
        installPencil()
        controller.view = self
        session.onPicture = { [weak self] in self?.frameChanged() }
        session.onCursor = { [weak self] in self?.layoutPointer() }
        session.onCover = { [weak self] on in self?.cover(on) }
        cover(session.covered)
        frameChanged()
    }

    /// At once, not with SwiftUI's next pass: iOS photographs the app for the switcher right after this.
    private func cover(_ on: Bool) {
        withoutAnimation { screenLayer.isHidden = on; backLayer.isHidden = on; pointerLayer.isHidden = on || session.picture == nil }
        if on { stopMotion(); cancelTouches(); dropPencil(at: ProcessInfo.processInfo.systemUptime); button(0) }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { stopMotion() }
    }

    // MARK: Layout

    private var fittedRect: CGRect {
        RemoteViewport.fittedRect(remoteSize: session.size, in: bounds.size)
    }

    private var screenRect: CGRect {
        RemoteViewport.transformedRect(fittedRect, scale: scale, offset: offset)
    }

    private var pointsPerPixel: CGFloat {
        session.size.width > 0 ? screenRect.width / session.size.width : 1
    }

    private var maximumScale: CGFloat {
        RemoteViewport.maximumScale(
            fittedWidth: fittedRect.width,
            remoteWidth: session.size.width
        )
    }

    private func frameChanged() {
        withoutAnimation {
            if session.spot == nil || session.area != laidOutArea { backLayer.contents = nil }
            if session.spot != nil, laidOutSpot == nil, session.area == laidOutArea { backLayer.contents = screenLayer.contents }
            screenLayer.contents = session.picture?.image
            if session.spot != laidOutSpot { laidOutSpot = session.spot; placeScreen() }
        }
        guard session.area != laidOutArea else { return }
        laidOutArea = session.area
        pointer = CGPoint(x: session.size.width / 2, y: session.size.height / 2)
        setZoom(1, offset: .zero)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.size != laidOutBounds else { return }
        // The canvas shrinks for the keyboard and rotates. Keep text the size it
        // was, and keep the place being worked on in view.
        let previousFit = RemoteViewport.fittedRect(remoteSize: session.size, in: laidOutBounds).width
        laidOutBounds = bounds.size
        let fit = fittedRect.width
        let isZoomed = scale > 1.01 && previousFit > 0 && fit > 0
        setZoom(isZoomed ? scale * previousFit / fit : 1, offset: offset)
        revealPointer()
    }

    private func setZoom(_ newScale: CGFloat, offset newOffset: CGSize) {
        scale = min(max(newScale, RemoteViewport.minimumScale), maximumScale)
        offset = RemoteViewport.clampedOffset(
            newOffset,
            displayRect: fittedRect,
            scale: scale,
            available: bounds.size
        )
        layoutScreen()
        let zoomed = scale > 1.01
        if controller.isZoomed != zoomed {
            // Layout can run inside a SwiftUI update, where publishing is not allowed.
            DispatchQueue.main.async { [controller] in controller.isZoomed = zoomed }
        }
    }

    private func layoutScreen() {
        withoutAnimation {
            placeScreen()
            // Show real pixels once they are larger than the screen's own.
            screenLayer.magnificationFilter = pointsPerPixel * traitCollection.displayScale > 3 ? .nearest : .linear
        }
        layoutPointer()
        tellWhatIsSeen()
    }

    private func placeScreen() {
        let all = screenRect, k = pointsPerPixel
        backLayer.frame = all
        screenLayer.frame = laidOutSpot.map { CGRect(x: all.minX + $0.minX * k, y: all.minY + $0.minY * k, width: $0.width * k, height: $0.height * k) } ?? all
    }

    private var telling = false, pinching = false
    /// Only what is on the glass is asked of the Mac. While the picture moves a few times a second, not with every frame.
    private func tellWhatIsSeen() {
        guard !telling, !pinching, session.size.width > 0, bounds.width > 0 else { return }
        telling = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
            guard let self else { return }
            telling = false
            let seen = bounds.intersection(screenRect), k = pointsPerPixel
            guard !pinching, !seen.isEmpty, k > 0 else { return }
            session.look(
                at: CGRect(x: (seen.minX - screenRect.minX) / k, y: (seen.minY - screenRect.minY) / k, width: seen.width / k, height: seen.height / k),
                need: k * max(traitCollection.displayScale, 1)
            )
        }
    }

    private func layoutPointer() {
        let position = pointerPosition
        withoutAnimation {
            pointerLayer.isHidden = session.picture == nil || session.covered
            if let cursor = session.cursor, let image = cursor.image {
                // Stay visible when the desktop is scaled far down.
                let size = max(pointsPerPixel, 15 / max(cursor.size.height, 1))
                pointerLayer.contents = image
                pointerLayer.frame = CGRect(
                    x: position.x - cursor.hotspot.x * size,
                    y: position.y - cursor.hotspot.y * size,
                    width: cursor.size.width * size,
                    height: cursor.size.height * size
                )
            } else {
                pointerLayer.contents = Self.arrow.cgImage
                pointerLayer.frame = CGRect(origin: position, size: Self.arrow.size)
            }
        }
    }

    private func revealPointer() {
        guard scale > 1.01 else { return }
        setZoom(scale, offset: RemoteViewport.offsetRevealing(
            pointerPosition,
            offset: offset,
            available: bounds.size,
            margin: 48
        ))
    }

    /// After zooming in somewhere, that is where the pointer is wanted.
    private func bringPointerIntoView() {
        guard mode == .trackpad, scale > 1.01 else { return }
        let rect = screenRect
        let visible = rect.intersection(bounds.insetBy(dx: 48, dy: 48))
        guard !visible.isEmpty else { return }
        let target = CGPoint(
            x: min(max(rect.minX + pointer.x * pointsPerPixel, visible.minX), visible.maxX),
            y: min(max(rect.minY + pointer.y * pointsPerPixel, visible.minY), visible.maxY)
        )
        let moved = CGPoint(x: (target.x - rect.minX) / pointsPerPixel, y: (target.y - rect.minY) / pointsPerPixel)
        guard hypot(moved.x - pointer.x, moved.y - pointer.y) > 1 else { return }
        pointer = moved
        layoutPointer()
        session.move(to: pointer)
    }

    func toggleZoom() {
        stopMotion()
        guard scale <= 1.01 else {
            setZoom(1, offset: .zero)
            return
        }
        let fill = RemoteViewport.fillScale(fitted: fittedRect.size, available: bounds.size)
        let target = max(fill, 1.8)
        // Centre on the pointer, which is where the person is working.
        let center = CGPoint(x: session.size.width / 2, y: session.size.height / 2)
        let perPixel = pointsPerPixel * target / scale
        setZoom(target, offset: CGSize(
            width: (center.x - pointer.x) * perPixel,
            height: (center.y - pointer.y) * perPixel
        ))
    }

    private func withoutAnimation(_ changes: () -> Void) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        changes()
        CATransaction.commit()
    }

    private static let arrow: UIImage = {
        let size = CGSize(width: 14, height: 20)
        return UIGraphicsImageRenderer(size: size).image { _ in
            let path = UIBezierPath()
            path.move(to: CGPoint(x: 1, y: 1))
            for point in [(1, 16), (4.6, 12.8), (7, 18.6), (9.6, 17.5), (7.2, 11.8), (12, 11.6)] {
                path.addLine(to: CGPoint(x: point.0, y: point.1))
            }
            path.close()
            UIColor.black.setFill()
            UIColor.white.setStroke()
            path.lineWidth = 1.4
            path.lineJoinStyle = .round
            path.fill()
            path.stroke()
        }
    }()

    // MARK: Gestures

    /// `surface` is how the place that was touched behaves.
    func perform(_ action: TouchAction, on surface: PointerMode) {
        switch action {
        case .tap(let location, let fingers):
            tap(at: location, fingers: fingers, on: surface)
        case .slideBegan(let location):
            slideScrolls = surface == .touch && scale <= 1.01
            if slideScrolls { beginScroll(at: location, on: surface) }
        case .slideMoved(let delta, let speed):
            if surface == .trackpad {
                movePointer(by: delta, gain: Self.gain(speed: speed))
                session.move(to: pointer, buttons: heldButtons)
            } else if slideScrolls {
                scroll.move(by: delta)
            } else {
                pan(by: delta)
            }
        case .slideEnded(let velocity):
            guard surface == .touch else { return }
            if slideScrolls { endScroll(velocity) } else { coastPan(velocity) }

        case .holdBegan(let location):
            holdMissed = surface == .touch && remotePoint(at: location) == nil
            guard !holdMissed else { return }
            if surface == .touch, let target = remotePoint(at: location) {
                pointer = target
                session.move(to: target)
                layoutPointer()
            }
            haptic.impactOccurred()
            showRipple(at: pointerPosition, color: .white)
        case .dragMoved(let delta):
            guard !holdMissed else { return }
            if heldButtons & 1 == 0 {
                heldButtons |= 1
                session.press(heldButtons, at: pointer)
            }
            movePointer(by: delta, gain: 1)
            session.move(to: pointer, buttons: heldButtons)
        case .holdEnded(_, let moved):
            guard !holdMissed else { return }
            if moved {
                heldButtons &= ~1
                session.release(at: pointer)
            } else {
                click(at: pointer, button: 4)
            }

        case .scrollBegan(let location):
            beginScroll(at: location, on: surface)
        case .scrollMoved(let delta):
            scroll.move(by: delta)
        case .scrollEnded(let velocity):
            endScroll(velocity)

        case .pinchBegan(let center):
            pinchStartScale = scale
            pinchStartOffset = offset
            pinchAnchor = center
            pinching = true
        case .pinchMoved(let change, let center):
            pinch(change, center: center)
        case .pinchEnded:
            pinching = false
            tellWhatIsSeen()
            if scale < 1.05 { setZoom(1, offset: .zero) }
            bringPointerIntoView()

        case .swipe(let direction):
            // The same as three fingers on a Mac's trackpad.
            switch direction {
            case .up: session.key(RemoteKey.up, with: [.control])
            case .down: session.key(RemoteKey.down, with: [.control])
            case .left: session.key(RemoteKey.right, with: [.control])
            case .right: session.key(RemoteKey.left, with: [.control])
            }
            haptic.impactOccurred()
        }
    }

    private var pointerPosition: CGPoint {
        let rect = screenRect
        return CGPoint(x: rect.minX + pointer.x * pointsPerPixel, y: rect.minY + pointer.y * pointsPerPixel)
    }

    private func remotePoint(at location: CGPoint) -> CGPoint? {
        RemoteViewport.remotePoint(
            location,
            transformedRect: screenRect,
            remoteSize: session.size
        )
    }

    private func tap(at location: CGPoint, fingers: Int, on surface: PointerMode) {
        guard var target = surface == .trackpad ? pointer : remotePoint(at: location) else { return }
        guard fingers == 1 else {
            click(at: target, button: fingers == 2 ? 4 : 2)
            return
        }
        // Fingers rarely land on the same spot twice. Reuse the first point so the
        // Mac sees a double-click rather than two clicks.
        let now = CACurrentMediaTime()
        if let lastTap, now - lastTap.time < 0.45, (location - lastTap.location).length < 36 {
            target = lastTap.remote
        }
        lastTap = (now, location, target)
        click(at: target, button: 1)
    }

    private func click(at target: CGPoint, button: UInt8) {
        pointer = target
        layoutPointer()
        session.click(at: target, button: button)
        showRipple(at: pointerPosition, color: .white)
    }

    // MARK: Mouse and trackpad (UI/PointerInput.swift)

    /// The Mac's pointer goes where this one is.
    func point(at location: CGPoint) {
        guard session.size.width > 0 else { return }
        let r = screenRect
        let p = CGPoint(x: min(max(location.x, r.minX), r.maxX - 0.5), y: min(max(location.y, r.minY), r.maxY - 0.5))
        guard let target = remotePoint(at: p), target != pointer else { return }
        pointer = target
        layoutPointer()
        session.move(to: pointer, buttons: heldButtons)
    }

    /// 0 lets go.
    func button(_ b: UInt8, with held: [RemoteModifier] = []) {
        guard b != heldButtons else { return }
        stopMotion()
        heldButtons = b
        if b == 0 { session.release(at: pointer) } else { session.press(b, at: pointer, with: held) }
    }

    // MARK: Apple Pencil (UI/PencilInput.swift)

    private var pencil = PencilStroke()
    override func ignoresFingers(at time: TimeInterval) -> Bool { pencil.ignoresFingers(at: time) }

    func pencilDown(at p: CGPoint, time: TimeInterval) {
        // The palm often lands first: what it began is over, without a click.
        cancelTouches()
        // Beside the picture there is nothing to click.
        guard remotePoint(at: p) != nil else { return }
        carry(pencil.began(p, at: time))
    }
    func pencilWent(_ points: [CGPoint]) { carry(pencil.went(points)) }
    func pencilUp(_ points: [CGPoint], time: TimeInterval) { carry(pencil.ended(points, at: time)) }
    func dropPencil(at time: TimeInterval) { carry(pencil.cancelled(at: time)) }

    private func carry(_ steps: [PencilStroke.Step]) {
        for s in steps {
            switch s {
            case .press(let p): point(at: p); button(1)
            case .move(let p): point(at: p)
            case .release: button(0)
            case .clicked: showRipple(at: pointerPosition, color: .white)
            }
        }
    }

    /// A right click where the Pencil hovers; an iPad that cannot tell takes the pointer's place. Not in the middle of a stroke.
    func secondary(at location: CGPoint?) {
        guard !pencil.down, heldButtons == 0, session.size.width > 0 else { return }
        if let location { point(at: location) }
        click(at: pointer, button: 4)
        haptic.impactOccurred()
    }

    /// Slow movement is precise; a quick flick crosses the screen.
    static func gain(speed: CGFloat) -> CGFloat {
        min(max(0.8 + speed / 700, 0.8), 2.8)
    }

    private func movePointer(by delta: CGPoint, gain: CGFloat) {
        let factor = gain / max(pointsPerPixel, 0.01)
        pointer.x = min(max(pointer.x + delta.x * factor, 0), max(session.size.width - 1, 0))
        pointer.y = min(max(pointer.y + delta.y * factor, 0), max(session.size.height - 1, 0))
        layoutPointer()
        revealPointer()
    }

    private func pan(by delta: CGPoint) {
        setZoom(scale, offset: CGSize(width: offset.width + delta.x, height: offset.height + delta.y))
    }

    private func pinch(_ change: CGFloat, center: CGPoint) {
        let target = min(max(pinchStartScale * change, RemoteViewport.minimumScale), maximumScale)
        let anchored = RemoteViewport.offsetKeepingAnchor(
            pinchAnchor,
            available: bounds.size,
            startScale: pinchStartScale,
            targetScale: target,
            startOffset: pinchStartOffset
        )
        // Moving both fingers while pinching carries the picture along.
        setZoom(target, offset: CGSize(
            width: anchored.width + center.x - pinchAnchor.x,
            height: anchored.height + center.y - pinchAnchor.y
        ))
    }

    // MARK: Scrolling

    private func beginScroll(at location: CGPoint, on surface: PointerMode) {
        stopMotion()
        // On the picture the content stays under the finger. A trackpad has no such
        // link, so there a small picture must not make scrolling race.
        let exact = 1 / max(pointsPerPixel, 0.01)
        let pixelsPerPoint = surface == .touch ? exact : min(exact, 3)
        if surface == .touch, let target = remotePoint(at: location) {
            pointer = target
            layoutPointer()
            session.move(to: target)
        }
        scrollPoint = pointer
        scroll.begin(scale: pixelsPerPoint)
        startMotion()
    }

    private func endScroll(_ velocity: CGPoint) {
        send(scroll.end(velocity: velocity))
    }

    private func send(_ steps: [RemoteScroll]) {
        for step in steps {
            session.scroll(step, at: scrollPoint)
        }
    }

    private func coastPan(_ velocity: CGPoint) {
        guard velocity.length > 120 else { return }
        panVelocity = velocity
        startMotion()
    }

    private func startMotion() {
        guard motionLink == nil else { return }
        // Route through a weak target: a display link retains what it calls.
        let link = CADisplayLink(
            target: DisplayLinkTarget { [weak self] in self?.step($0) },
            selector: #selector(DisplayLinkTarget.tick)
        )
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 60, preferred: 60)
        link.add(to: .main, forMode: .common)
        motionLink = link
    }

    private func step(_ link: CADisplayLink) {
        let interval = min(max(link.targetTimestamp - link.timestamp, 0.001), 0.05)
        send(scroll.tick(interval))
        if panVelocity != .zero {
            pan(by: CGPoint(x: panVelocity.x * interval, y: panVelocity.y * interval))
            let decay = pow(0.996, interval * 1_000)
            panVelocity = CGPoint(x: panVelocity.x * decay, y: panVelocity.y * decay)
            if panVelocity.length < 12 { panVelocity = .zero }
        }
        if !scroll.isActive, panVelocity == .zero { endLink() }
    }

    /// Touching the screen stops anything still coasting, as it does in iOS.
    func stopMotion() {
        send(scroll.stop())
        panVelocity = .zero
        endLink()
    }

    private func endLink() {
        motionLink?.invalidate()
        motionLink = nil
    }

    // MARK: Feedback

    /// Acknowledges a click at once, while the updated picture is on its way.
    private func showRipple(at location: CGPoint, color: UIColor) {
        let ring = CAShapeLayer()
        ring.path = UIBezierPath(ovalIn: CGRect(x: -20, y: -20, width: 40, height: 40)).cgPath
        ring.position = location
        ring.fillColor = nil
        ring.strokeColor = color.cgColor
        ring.shadowColor = UIColor.black.cgColor
        ring.shadowOpacity = 0.6
        ring.shadowRadius = 2
        ring.shadowOffset = .zero
        ring.lineWidth = 2
        ring.opacity = 0
        layer.addSublayer(ring)

        CATransaction.begin()
        CATransaction.setCompletionBlock { ring.removeFromSuperlayer() }
        let grow = CABasicAnimation(keyPath: "transform.scale")
        grow.fromValue = 0.3
        grow.toValue = 1
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0.9
        fade.toValue = 0
        let group = CAAnimationGroup()
        group.animations = [grow, fade]
        group.duration = 0.35
        group.timingFunction = CAMediaTimingFunction(name: .easeOut)
        ring.add(group, forKey: "ripple")
        CATransaction.commit()
    }
}

final class DisplayLinkTarget: NSObject {
    private let action: (CADisplayLink) -> Void

    init(_ action: @escaping (CADisplayLink) -> Void) { self.action = action }

    @objc func tick(_ link: CADisplayLink) { action(link) }
}
