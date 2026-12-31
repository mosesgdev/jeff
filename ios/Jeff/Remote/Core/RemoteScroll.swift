// From PinchDesk (MIT, © 2026 PinchDesk contributors), changed for Jeff. See ios/THIRD_PARTY_NOTICES.md.
import CoreGraphics
import Foundation

/// One step of a scroll, as a trackpad reports it.
struct RemoteScroll: Equatable {
    /// Where the fingers are in the gesture. Raw values are CGScrollPhase's.
    enum Phase: UInt32 { case none = 0, began = 1, changed = 2, ended = 4 }
    /// Coasting after the fingers lift. Raw values are CGMomentumScrollPhase's.
    enum Momentum: UInt32 { case none = 0, began = 1, continued = 2, ended = 3 }

    /// Remote pixels. Positive moves the content right and down.
    var x = 0
    var y = 0
    /// Whole lines, for software that ignores pixel scrolling.
    var linesX = 0
    var linesY = 0
    var phase: Phase = .none
    var momentum: Momentum = .none

    /// The message Apple's own Screen Sharing sends for a trackpad scroll.
    ///
    /// Standard VNC only has wheel clicks, and macOS turns each click into one
    /// pixel. This carries exact distances and phases, so apps scroll as if a
    /// trackpad were attached.
    func appleMessage(x pointerX: UInt16, y pointerY: UInt16) -> Data {
        var message = Data([23, 0])
        message.appendUInt16BE(54)
        message.appendUInt16BE(1) // Version
        message.appendUInt16BE(11) // Scroll
        for lines in [linesX, linesY, 0] { message.appendUInt16BE(UInt16(bitPattern: Int16(clamping: lines))) }
        for pixels in [x, y, 0] {
            // Lines in 16.16 fixed point; a line is ten pixels.
            message.appendInt32BE(Int32(clamping: pixels * 65_536 / 10))
        }
        for pixels in [x, y, 0] { message.appendInt32BE(Int32(clamping: pixels)) }
        message.appendUInt32BE(phase.rawValue)
        message.appendUInt32BE(momentum.rawValue)
        message.appendUInt32BE(0) // Scroll count
        message.appendUInt32BE(2) // Continuous, as from a trackpad
        message.appendUInt16BE(pointerX)
        message.appendUInt16BE(pointerY)
        return message
    }
}

/// Turns finger movement into a steady stream of scroll steps, then coasts.
///
/// `tick` runs once per display frame and sends at most one step, however many
/// touches arrived in between.
struct ScrollMotion {
    /// Coasting speed kept after each millisecond, as in a fast iOS scroll view.
    static let decelerationPerMillisecond: CGFloat = 0.9975

    private enum State { case idle, tracking, coasting }
    private enum Axis { case undecided, horizontal, vertical, both }

    private var state: State = .idle
    private var axis: Axis = .undecided
    private var hasStarted = false
    private var scale: CGFloat = 1
    private var travelled: CGPoint = .zero
    private var pending: CGPoint = .zero
    private var pendingLines: CGPoint = .zero
    private var velocity: CGPoint = .zero

    var isActive: Bool { state != .idle }

    /// `scale` is the remote pixels to scroll for each point of finger travel.
    mutating func begin(scale: CGFloat) {
        self = ScrollMotion()
        self.scale = scale
        state = .tracking
    }

    mutating func move(by delta: CGPoint) {
        guard state == .tracking else { return }
        travelled = CGPoint(x: travelled.x + delta.x, y: travelled.y + delta.y)
        if axis == .undecided, travelled.length > 10 {
            if abs(travelled.y) > 2 * abs(travelled.x) {
                axis = .vertical
            } else if abs(travelled.x) > 2 * abs(travelled.y) {
                axis = .horizontal
            } else {
                axis = .both
            }
        }
        let allowed = onAxis(delta)
        pending.x += allowed.x * scale
        pending.y += allowed.y * scale
    }

    /// Ends the finger part. Returns the steps that finish it.
    mutating func end(velocity finger: CGPoint) -> [RemoteScroll] {
        guard state == .tracking else { return [] }
        var steps = [takeStep()].compactMap { $0 }
        guard hasStarted else {
            state = .idle
            return []
        }
        steps.append(RemoteScroll(phase: .ended))
        velocity = onAxis(finger)
        hasStarted = false
        state = velocity.length > 120 ? .coasting : .idle
        return steps
    }

    /// Stops at once, for example because a finger touched the screen.
    mutating func stop() -> [RemoteScroll] {
        defer { state = .idle }
        guard hasStarted else { return [] }
        switch state {
        case .idle: return []
        case .tracking: return [RemoteScroll(phase: .ended)]
        case .coasting: return [RemoteScroll(momentum: .ended)]
        }
    }

    mutating func tick(_ interval: TimeInterval) -> [RemoteScroll] {
        switch state {
        case .idle:
            return []
        case .tracking:
            return [takeStep()].compactMap { $0 }
        case .coasting:
            pending.x += velocity.x * interval * scale
            pending.y += velocity.y * interval * scale
            let decay = pow(Self.decelerationPerMillisecond, interval * 1_000)
            velocity = CGPoint(x: velocity.x * decay, y: velocity.y * decay)
            if velocity.length < 12 { return stop() }
            return [takeStep()].compactMap { $0 }
        }
    }

    private func onAxis(_ value: CGPoint) -> CGPoint {
        switch axis {
        case .vertical: return CGPoint(x: 0, y: value.y)
        case .horizontal: return CGPoint(x: value.x, y: 0)
        case .both: return value
        case .undecided:
            return abs(value.x) > abs(value.y) ? CGPoint(x: value.x, y: 0) : CGPoint(x: 0, y: value.y)
        }
    }

    /// Whole pixels gathered so far. Fractions stay behind for the next step.
    private mutating func takeStep() -> RemoteScroll? {
        let x = Int(pending.x), y = Int(pending.y)
        guard x != 0 || y != 0 else { return nil }
        pending.x -= CGFloat(x)
        pending.y -= CGFloat(y)
        pendingLines.x += CGFloat(x) / 10
        pendingLines.y += CGFloat(y) / 10
        let linesX = Int(pendingLines.x), linesY = Int(pendingLines.y)
        pendingLines.x -= CGFloat(linesX)
        pendingLines.y -= CGFloat(linesY)

        var step = RemoteScroll(x: x, y: y, linesX: linesX, linesY: linesY)
        if state == .coasting {
            step.momentum = hasStarted ? .continued : .began
        } else {
            step.phase = hasStarted ? .changed : .began
        }
        hasStarted = true
        return step
    }
}
