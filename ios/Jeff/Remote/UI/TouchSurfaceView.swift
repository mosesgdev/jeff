// From PinchDesk (MIT, © 2026 PinchDesk contributors), changed for Jeff. See ios/THIRD_PARTY_NOTICES.md.
import UIKit

/// A view that reports finished gestures instead of touches.
class TouchSurfaceView: UIView {
    var onAction: ((TouchAction) -> Void)?
    var onTouchDown: (() -> Void)?
    /// Width of the strip on the right where one finger scrolls. Zero for none.
    var scrollStripWidth: CGFloat = 0

    private var interpreter = TouchInterpreter()
    private var holdTimer: Timer?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isMultipleTouchEnabled = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    // A mouse or trackpad (UI/PointerInput.swift).
    @objc dynamic func pointerPressed(_ t: UITouch, _ e: UIEvent?) {}
    @objc dynamic func pointerMoved(_ t: UITouch) {}
    @objc dynamic func pointerReleased(_ t: UITouch) {}
    // The Apple Pencil (UI/PencilInput.swift).
    @objc dynamic func pencilBegan(_ t: UITouch) {}
    @objc dynamic func pencilMoved(_ t: UITouch, _ e: UIEvent?) {}
    @objc dynamic func pencilEnded(_ t: UITouch, _ e: UIEvent?) {}
    @objc dynamic func pencilCancelled(_ t: UITouch) {}
    /// The hand that holds the Pencil lies on the glass: its touches are nobody's.
    @objc dynamic func ignoresFingers(at time: TimeInterval) -> Bool { false }

    private func fingers(_ all: Set<UITouch>, _ pointer: (UITouch) -> Void, pencil: (UITouch) -> Void) -> Set<UITouch> {
        all.filter { t in
            switch t.type {
            case .indirectPointer: pointer(t); return false
            case .pencil: pencil(t); return false
            default: return true
            }
        }
    }

    override func touchesBegan(_ all: Set<UITouch>, with event: UIEvent?) {
        let touches = fingers(all, { pointerPressed($0, event) }, pencil: { pencilBegan($0) })
        // One that is not begun here stays unknown to the interpreter to its end.
        guard !touches.isEmpty, !ignoresFingers(at: time(touches)) else { return }
        onTouchDown?()
        interpreter.scrollStrip = scrollStripWidth > 0
            ? CGRect(x: bounds.maxX - scrollStripWidth, y: 0, width: scrollStripWidth, height: bounds.height)
            : .null
        report(interpreter.began(points(touches), at: time(touches)))
        holdTimer?.invalidate()
        guard interpreter.isWaitingForHold else { return }
        holdTimer = .scheduledTimer(withTimeInterval: TouchInterpreter.holdDelay, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.report(self.interpreter.holdElapsed())
            }
        }
    }

    override func touchesMoved(_ all: Set<UITouch>, with event: UIEvent?) {
        let touches = fingers(all, { pointerMoved($0) }, pencil: { pencilMoved($0, event) })
        guard !touches.isEmpty else { return }
        report(interpreter.moved(points(touches), at: time(touches)))
    }

    override func touchesEnded(_ all: Set<UITouch>, with event: UIEvent?) {
        let touches = fingers(all, { pointerReleased($0) }, pencil: { pencilEnded($0, event) })
        guard !touches.isEmpty else { return }
        // Lifting can carry a last bit of movement.
        report(interpreter.moved(points(touches), at: time(touches)))
        report(interpreter.ended(touches.map(Self.id), at: time(touches)))
        if !interpreter.isWaitingForHold { holdTimer?.invalidate() }
    }

    override func touchesCancelled(_ all: Set<UITouch>, with event: UIEvent?) {
        guard !fingers(all, { pointerReleased($0) }, pencil: { pencilCancelled($0) }).isEmpty else { return }
        holdTimer?.invalidate()
        report(interpreter.cancelled())
    }

    /// Ends what is under the fingers (the app goes to the background): a held button must not stay down on the Mac.
    func cancelTouches() {
        holdTimer?.invalidate()
        report(interpreter.cancelled())
    }

    private func report(_ actions: [TouchAction]) {
        for action in actions { onAction?(action) }
    }

    private static func id(_ touch: UITouch) -> Int { Int(bitPattern: ObjectIdentifier(touch)) }

    private func points(_ touches: Set<UITouch>) -> [Int: CGPoint] {
        Dictionary(uniqueKeysWithValues: touches.map { (Self.id($0), $0.location(in: self)) })
    }

    private func time(_ touches: Set<UITouch>) -> TimeInterval {
        touches.map(\.timestamp).max() ?? ProcessInfo.processInfo.systemUptime
    }
}
