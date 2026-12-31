// From PinchDesk (MIT, © 2026 PinchDesk contributors), changed for Jeff. See ios/THIRD_PARTY_NOTICES.md.
import Foundation

/// Notices a screen that should have answered and did not.
///
/// A server only sends a picture when asked, and only once per request. If one
/// request gets lost, both sides wait for each other forever: clicks still
/// arrive, but the picture never changes. So when something was done and no
/// pixels follow, ask for a small piece of the screen that the server has to
/// send. No answer to that means the link is dead.
struct LinkWatch {
    enum Step: Equatable { case wait, probe, giveUp }

    static let patience: TimeInterval = 1
    static let limit: TimeInterval = 8

    private var waitingSince: TimeInterval?
    private var probedAt: TimeInterval?
    private var lastHeard: TimeInterval = 0

    /// Something was done that could change the picture.
    mutating func acted(at time: TimeInterval) {
        if waitingSince == nil { waitingSince = time }
    }

    /// Bytes came in. A big picture on a slow link takes a while, and that is fine.
    mutating func heard(at time: TimeInterval) { lastHeard = time }

    /// A whole update with pixels in it came in.
    mutating func pictureArrived() {
        waitingSince = nil
        probedAt = nil
    }

    mutating func check(at time: TimeInterval) -> Step {
        guard let waitingSince else { return .wait }
        if let probedAt {
            return time - max(probedAt, lastHeard) >= Self.limit ? .giveUp : .wait
        }
        guard time - max(waitingSince, lastHeard) >= Self.patience else { return .wait }
        probedAt = time
        return .probe
    }
}
