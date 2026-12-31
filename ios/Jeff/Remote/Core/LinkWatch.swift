// From PinchDesk (MIT, © 2026 PinchDesk contributors), changed for Jeff. See ios/THIRD_PARTY_NOTICES.md.
import Foundation

/// Notices a screen that should have answered and did not.
///
/// A server only sends a picture when asked, and only once per request. If one
/// request gets lost, both sides wait for each other forever: clicks still
/// arrive, but the picture never changes. So when something was done and no
/// pixels follow, ask for changes once more, which costs nothing, and then for
/// a small piece of the screen that the server has to send. No answer to that
/// means the link is dead.
struct LinkWatch {
    enum Step: Equatable { case wait, nudge, probe, giveUp }

    static let patience: TimeInterval = 1
    static let limit: TimeInterval = 8

    private var waitingSince: TimeInterval?
    private var nudgedAt: TimeInterval?
    private var probedAt: TimeInterval?
    private(set) var lastHeard: TimeInterval = 0
    /// There and back. A slow way is not silence.
    var delay: TimeInterval = 0

    /// Something was done that could change the picture.
    mutating func acted(at time: TimeInterval) {
        if waitingSince == nil { waitingSince = time }
    }

    /// Bytes came in. A big picture on a slow link takes a while, and that is fine.
    mutating func heard(at time: TimeInterval) { lastHeard = time }

    /// A whole update with pixels in it came in.
    mutating func pictureArrived() {
        waitingSince = nil
        nudgedAt = nil
        probedAt = nil
    }

    mutating func check(at time: TimeInterval) -> Step {
        guard let waitingSince else { return .wait }
        if let probedAt {
            return time - max(probedAt, lastHeard) >= Self.limit ? .giveUp : .wait
        }
        let patience = max(Self.patience, 4 * delay)
        guard let nudgedAt else {
            guard time - max(waitingSince, lastHeard) >= patience else { return .wait }
            nudgedAt = time
            return .nudge
        }
        guard time - max(nudgedAt, lastHeard) >= patience else { return .wait }
        probedAt = time
        return .probe
    }
}
