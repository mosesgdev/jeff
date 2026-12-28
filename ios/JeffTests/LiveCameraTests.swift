// The camera in a GPT Live call (Core/LiveCamera.swift): opens only on a tap, back first; ends on a tap, hanging up and
// in the background; one still per delegation only while it is on.
import AVFoundation
import XCTest
@preconcurrency import WebRTC
@testable import Jeff

@MainActor private final class FakeEye: CameraEye {
  var ok = true
  var broken = false
  var log: [String] = []
  var picture: Data? = Data("bild".utf8)
  var hold: CheckedContinuation<Void, Never>?
  var waits = false
  var session: AVCaptureSession? { nil }
  func allowed() async -> Bool { ok }
  func open(front: Bool) async throws {
    if waits { await withCheckedContinuation { hold = $0 } }
    if broken { throw URLError(.unknown) }
    log.append(front ? "vorn" : "hinten")
  }
  func close() { log.append("zu") }
  func still() async -> Data? { picture }
}

@MainActor final class LiveCameraTests: XCTestCase {
  private func make() -> (LiveCamera, FakeEye, () -> [Bool]) {
    let c = LiveCamera(), e = FakeEye()
    final class Box { var told: [Bool] = [] }
    let b = Box()
    c.ready(e) { b.told.append($0) }
    return (c, e, { b.told })
  }

  func testStartsWithoutAPictureAndWithoutVideoThereIsNoButton() async {
    let c = LiveCamera()
    XCTAssertEqual(c.state, .none)
    await c.toggle()
    XCTAssertEqual(c.state, .none)
    let (d, e, _) = make()
    XCTAssertEqual(d.state, .off)
    let still = await d.still()
    XCTAssertNil(still)
    XCTAssertEqual(e.log, [])
  }

  func testOpenFlipCloseAndTheVoiceKnows() async {
    let (c, e, told) = make()
    await c.toggle()
    XCTAssertEqual(c.state, .on); XCTAssertFalse(c.front)
    await c.flip()
    XCTAssertTrue(c.front)
    await c.toggle()
    XCTAssertEqual(c.state, .off)
    await c.toggle()
    XCTAssertFalse(c.front) // the back camera first, every time
    XCTAssertEqual(e.log, ["hinten", "vorn", "zu", "hinten"])
    XCTAssertEqual(told(), [true, false, true])
  }

  func testRefusedAndBrokenLeaveANoteAndTheCall() async {
    let (c, e, told) = make()
    e.ok = false
    await c.toggle()
    XCTAssertEqual(c.state, .off); XCTAssertEqual(c.note?.settings, true)
    e.ok = true; e.broken = true
    await c.toggle()
    XCTAssertEqual(c.note, .init(text: LiveCamera.failed))
    XCTAssertEqual(told(), [])
    e.broken = false
    await c.toggle()
    XCTAssertNil(c.note)
    e.broken = true
    await c.flip()
    XCTAssertEqual(c.state, .off); XCTAssertEqual(told(), [true, false])
  }

  func testHungUpWhileItOpensClosesIt() async {
    let (c, e, told) = make()
    e.waits = true
    let t = Task { await c.toggle() }
    while e.hold == nil { await Task.yield() }
    c.end()
    e.hold?.resume()
    await t.value
    XCTAssertEqual(c.state, .none)
    XCTAssertEqual(e.log.last, "zu")
    XCTAssertEqual(told(), [])
  }

  func testTheBackgroundTurnsItOffTheCallGoesOn() async {
    let (c, e, told) = make()
    await c.toggle()
    c.stop() // GPTLive calls it on didEnterBackground
    XCTAssertEqual(c.state, .off); XCTAssertEqual(e.log.last, "zu"); XCTAssertEqual(told(), [true, false])
  }

  func testOneStillWhileOnAndNoneWhenItFails() async throws {
    let (c, e, _) = make()
    await c.toggle()
    let u = await c.still()
    XCTAssertEqual(u?.name, "Kamerabild.jpg")
    XCTAssertEqual(u?.json["optional"] as? Bool, true)
    e.picture = nil
    let none = await c.still()
    XCTAssertNil(none)
    c.end()
    let after = await c.still()
    XCTAssertNil(after)
  }

  func testTakesVideo() {
    let sdp = { (m: String) in "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n" + m }
    XCTAssertTrue(LiveCamera.takesVideo(sdp("m=video 9 UDP/TLS/RTP/SAVPF 108\r\na=rtpmap:108 H264/90000\r\na=recvonly\r\n")))
    XCTAssertFalse(LiveCamera.takesVideo(sdp("m=video 0 UDP/TLS/RTP/SAVPF 108\r\na=rtpmap:108 H264/90000\r\n")))
    XCTAssertFalse(LiveCamera.takesVideo(sdp("m=video 9 UDP/TLS/RTP/SAVPF 108\r\na=rtpmap:108 H264/90000\r\na=inactive\r\n")))
    XCTAssertFalse(LiveCamera.takesVideo(sdp("m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=rtpmap:96 VP8/90000\r\na=recvonly\r\n")))
    XCTAssertFalse(LiveCamera.takesVideo(sdp("")))
  }

  /// The device part without a camera: its pictures reach the other side as H.264 (Full HD in, 1280x720 out: more
  /// than level 3.1 iOS does not encode at all), and the still stands upright in Full HD.
  func testPicturesReachTheOtherSide() async throws {
    let f = RTCPeerConnectionFactory()
    let none = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
    let a = Side(), b = Side()
    let pa = try XCTUnwrap(f.peerConnection(with: RTCConfiguration(), constraints: none, delegate: a))
    let pb = try XCTUnwrap(f.peerConnection(with: RTCConfiguration(), constraints: none, delegate: b))
    defer { pa.close(); pb.close() }
    let line = try XCTUnwrap(LiveVideo.line(pa))
    let offer = try await pa.offer(for: none)
    XCTAssertTrue(offer.sdp.contains("H264/90000"))
    XCTAssertFalse(offer.sdp.contains("video-orientation"))
    try await pa.setLocalDescription(offer)
    while pa.iceGatheringState != .complete { try await Task.sleep(for: .milliseconds(50)) }
    try await pb.setRemoteDescription(try XCTUnwrap(pa.localDescription))
    try await pb.setLocalDescription(try await pb.answer(for: none))
    while pb.iceGatheringState != .complete { try await Task.sleep(for: .milliseconds(50)) }
    let answer = try XCTUnwrap(pb.localDescription)
    try await pa.setRemoteDescription(answer)
    for _ in 0..<100 where pa.connectionState != .connected { try await Task.sleep(for: .milliseconds(100)) }
    XCTAssertEqual(pa.connectionState, .connected)
    XCTAssertTrue(LiveCamera.takesVideo(answer.sdp))

    let source = f.videoSource()
    LiveVideo.fit(source)
    let tap = FrameTap(source), cam = RTCVideoCapturer(delegate: tap)
    let early = await tap.jpeg()
    XCTAssertNil(early)
    line.sender.track = f.videoTrack(with: source, trackId: "camera")
    LiveVideo.detail(line.sender)
    var px: CVPixelBuffer?
    CVPixelBufferCreate(nil, 1920, 1080, kCVPixelFormatType_420YpCbCr8BiPlanarFullRange, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &px)
    let buffer = RTCCVPixelBuffer(pixelBuffer: try XCTUnwrap(px))
    var sent = (0.0, 0.0, 0.0)
    for _ in 0..<100 where sent.0 < 3 {
      tap.capturer(cam, didCapture: RTCVideoFrame(buffer: buffer, rotation: ._90, timeStampNs: Int64(DispatchTime.now().uptimeNanoseconds)))
      try await Task.sleep(for: .milliseconds(100))
      let r = await pa.statistics()
      for s in r.statistics.values where s.type == "outbound-rtp" {
        let v = { (k: String) in (s.values[k] as? NSNumber)?.doubleValue ?? 0 }
        sent = (v("framesEncoded"), v("frameWidth"), v("frameHeight"))
      }
    }
    XCTAssertGreaterThanOrEqual(sent.0, 3)
    XCTAssertEqual([sent.1, sent.2], [720, 1280], "upright pixels, not a sideways picture with a note")
    let jpg = await tap.jpeg()
    let still = try XCTUnwrap(jpg.flatMap(UIImage.init(data:)))
    XCTAssertEqual(still.size.width * still.scale, 1080)
    XCTAssertEqual(still.size.height * still.scale, 1920)
  }
}

private final class Side: NSObject, RTCPeerConnectionDelegate, @unchecked Sendable {
  func peerConnection(_ p: RTCPeerConnection, didGenerate c: RTCIceCandidate) {}
  func peerConnection(_ p: RTCPeerConnection, didChange s: RTCSignalingState) {}
  func peerConnection(_ p: RTCPeerConnection, didAdd s: RTCMediaStream) {}
  func peerConnection(_ p: RTCPeerConnection, didRemove s: RTCMediaStream) {}
  func peerConnectionShouldNegotiate(_ p: RTCPeerConnection) {}
  func peerConnection(_ p: RTCPeerConnection, didChange s: RTCIceConnectionState) {}
  func peerConnection(_ p: RTCPeerConnection, didChange s: RTCIceGatheringState) {}
  func peerConnection(_ p: RTCPeerConnection, didRemove c: [RTCIceCandidate]) {}
  func peerConnection(_ p: RTCPeerConnection, didOpen d: RTCDataChannel) {}
}
