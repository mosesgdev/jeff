// From PinchDesk (MIT, © 2026 PinchDesk contributors), changed for Jeff. See ios/THIRD_PARTY_NOTICES.md.
import CoreGraphics
import Foundation

enum SwipeDirection { case up, down, left, right }

/// What a person did with their fingers, before deciding what it does remotely.
enum TouchAction: Equatable {
    case tap(CGPoint, fingers: Int)
    case slideBegan(CGPoint)
    case slideMoved(CGPoint, speed: CGFloat)
    case slideEnded(velocity: CGPoint)
    case holdBegan(CGPoint)
    case dragMoved(CGPoint)
    case holdEnded(CGPoint, moved: Bool)
    case scrollBegan(CGPoint)
    case scrollMoved(CGPoint)
    case scrollEnded(velocity: CGPoint)
    case pinchBegan(CGPoint)
    case pinchMoved(scale: CGFloat, center: CGPoint)
    case pinchEnded
    case swipe(SwipeDirection)
}

/// Turns raw touches into one gesture at a time.
///
/// Separate recognizers compete: a scroll can be claimed as a pinch, or as a
/// one-finger slide when two fingers land a moment apart. Here every touch goes
/// through one state machine, which compares how far the fingers travelled
/// together with how far they moved apart.
struct TouchInterpreter {
    static let holdDelay: TimeInterval = 0.35
    static let tapDuration: TimeInterval = 0.35
    static let slideSlop: CGFloat = 6
    static let scrollSlop: CGFloat = 7
    static let pinchSlop: CGFloat = 22
    static let swipeDistance: CGFloat = 40

    /// A slide that starts in here scrolls with one finger.
    var scrollStrip: CGRect = .null

    private enum State: Equatable {
        case idle
        case oneFinger
        case sliding
        case stripScrolling
        case held
        case dragging
        case twoFingers
        case scrolling
        case pinching
        case threeFingers
        /// Some fingers of a tap are up; the rest should follow.
        case lifting(fingers: Int)
        /// The gesture is over. Fingers still down do nothing.
        case finished
    }

    private var state: State = .idle
    private var touches: [Int: CGPoint] = [:]
    private var startTime: TimeInterval = 0
    private var startCenter: CGPoint = .zero
    private var startSpread: CGFloat = 0
    private var lastCenter: CGPoint = .zero
    private var samples: [(time: TimeInterval, travel: CGPoint)] = []

    var isWaitingForHold: Bool { state == .oneFinger && !scrollStrip.contains(startCenter) }

    // MARK: Events

    mutating func began(_ new: [Int: CGPoint], at time: TimeInterval) -> [TouchAction] {
        touches.merge(new) { $1 }
        // An extra finger, or a resting palm, must not drop what is being dragged.
        if state == .held || state == .dragging { return [] }

        var actions: [TouchAction] = []
        if state == .sliding { actions.append(.slideEnded(velocity: .zero)) }
        if state == .stripScrolling || state == .scrolling { actions.append(.scrollEnded(velocity: .zero)) }
        if state == .pinching { actions.append(.pinchEnded) }

        if ![.oneFinger, .twoFingers, .threeFingers].contains(state) { startTime = time }
        switch touches.count {
        case 1: state = .oneFinger
        case 2: state = .twoFingers
        case 3: state = .threeFingers
        default: state = .finished
        }
        startCenter = center
        startSpread = spread
        lastCenter = center
        samples = [(time, .zero)]
        return actions
    }

    mutating func moved(_ changed: [Int: CGPoint], at time: TimeInterval) -> [TouchAction] {
        for (id, point) in changed where touches[id] != nil { touches[id] = point }
        let travel = center - startCenter

        switch state {
        case .oneFinger:
            guard travel.length > Self.slideSlop else { return [] }
            let scrolls = scrollStrip.contains(startCenter)
            state = scrolls ? .stripScrolling : .sliding
            let delta = beginTracking(after: Self.slideSlop, at: time)
            return scrolls
                ? [.scrollBegan(startCenter), .scrollMoved(delta)]
                : [.slideBegan(startCenter), .slideMoved(delta, speed: 0)]
        case .sliding:
            let delta = track(at: time)
            return [.slideMoved(delta, speed: velocity(at: time).length)]
        case .held:
            guard travel.length > 4 else { return [] }
            state = .dragging
            return [.dragMoved(track(at: time))]
        case .dragging:
            return [.dragMoved(track(at: time))]
        case .twoFingers:
            let apart = abs(spread - startSpread)
            if apart > Self.pinchSlop, apart > 1.4 * travel.length {
                state = .pinching
                startSpread = max(startSpread + (spread > startSpread ? 1 : -1) * Self.pinchSlop, 1)
                return [.pinchBegan(center), .pinchMoved(scale: spread / startSpread, center: center)]
            }
            if travel.length > Self.scrollSlop, travel.length >= 0.7 * apart {
                state = .scrolling
                let delta = beginTracking(after: Self.scrollSlop, at: time)
                return [.scrollBegan(startCenter), .scrollMoved(delta)]
            }
            return []
        case .scrolling, .stripScrolling:
            return [.scrollMoved(track(at: time))]
        case .pinching:
            return [.pinchMoved(scale: spread / startSpread, center: center)]
        case .threeFingers:
            guard travel.length > Self.swipeDistance else { return [] }
            state = .finished
            if abs(travel.x) > abs(travel.y) { return [.swipe(travel.x > 0 ? .right : .left)] }
            return [.swipe(travel.y > 0 ? .down : .up)]
        case .idle, .lifting, .finished:
            return []
        }
    }

    mutating func ended(_ ids: [Int], at time: TimeInterval) -> [TouchAction] {
        let location = center
        let fingers = touches.count
        for id in ids { touches[id] = nil }
        guard touches.count < fingers else { return [] }
        defer { if touches.isEmpty { state = .idle } }

        let isQuick = time - startTime < Self.tapDuration
        switch state {
        case .oneFinger:
            state = .finished
            return isQuick ? [.tap(startCenter, fingers: 1)] : []
        case .twoFingers, .threeFingers:
            state = touches.isEmpty ? .finished : .lifting(fingers: fingers)
            return touches.isEmpty && isQuick ? [.tap(startCenter, fingers: fingers)] : []
        case .lifting(let count):
            guard touches.isEmpty else { return [] }
            return isQuick ? [.tap(startCenter, fingers: count)] : []
        case .sliding:
            state = .finished
            return [.slideEnded(velocity: velocity(at: time))]
        case .scrolling, .stripScrolling:
            // Fingers rarely leave together. The first one up ends the scroll, so
            // the other cannot jerk it on the way out.
            state = .finished
            return [.scrollEnded(velocity: velocity(at: time))]
        case .held, .dragging:
            guard touches.isEmpty else {
                lastCenter = center
                return []
            }
            return [.holdEnded(location, moved: state == .dragging)]
        case .pinching:
            state = .finished
            return [.pinchEnded]
        case .idle, .finished:
            return []
        }
    }

    mutating func cancelled() -> [TouchAction] {
        defer {
            state = .idle
            touches = [:]
        }
        switch state {
        case .sliding: return [.slideEnded(velocity: .zero)]
        case .scrolling, .stripScrolling: return [.scrollEnded(velocity: .zero)]
        case .pinching: return [.pinchEnded]
        // Report movement, so an interrupted hold never becomes a right-click.
        case .held, .dragging: return [.holdEnded(center, moved: true)]
        default: return []
        }
    }

    /// Call once `holdDelay` has passed with the finger still down.
    mutating func holdElapsed() -> [TouchAction] {
        guard isWaitingForHold else { return [] }
        state = .held
        lastCenter = center
        return [.holdBegan(center)]
    }

    // MARK: Measurements

    private var center: CGPoint {
        guard !touches.isEmpty else { return lastCenter }
        let sum = touches.values.reduce(CGPoint.zero) { CGPoint(x: $0.x + $1.x, y: $0.y + $1.y) }
        return CGPoint(x: sum.x / CGFloat(touches.count), y: sum.y / CGFloat(touches.count))
    }

    private var spread: CGFloat {
        guard touches.count == 2, let first = touches.values.first else { return 0 }
        return touches.values.map { ($0 - first).length }.max() ?? 0
    }

    /// Starts from where the threshold was crossed. The gesture does not jump, and
    /// a busy phone that delivers several moves at once does not lose any travel.
    private mutating func beginTracking(after slop: CGFloat, at time: TimeInterval) -> CGPoint {
        let travel = center - startCenter
        let kept = max(0, 1 - slop / max(travel.length, slop))
        lastCenter = CGPoint(x: center.x - travel.x * kept, y: center.y - travel.y * kept)
        samples = [(startTime, .zero)]
        return track(at: time)
    }

    private mutating func track(at time: TimeInterval) -> CGPoint {
        let delta = center - lastCenter
        lastCenter = center
        let total = samples.last?.travel ?? .zero
        samples.append((time, CGPoint(x: total.x + delta.x, y: total.y + delta.y)))
        samples.removeAll { time - $0.time > 0.1 }
        return delta
    }

    /// Recent speed, or zero when the fingers rested before lifting.
    private func velocity(at time: TimeInterval) -> CGPoint {
        guard let first = samples.first, let last = samples.last,
              time - last.time < 0.06, last.time - first.time > 0.008 else { return .zero }
        let interval = last.time - first.time
        let travel = last.travel - first.travel
        return CGPoint(x: travel.x / interval, y: travel.y / interval)
    }
}

extension CGPoint {
    static func - (a: CGPoint, b: CGPoint) -> CGPoint { CGPoint(x: a.x - b.x, y: a.y - b.y) }
    var length: CGFloat { hypot(x, y) }
}
