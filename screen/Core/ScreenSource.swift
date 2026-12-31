// The Mac's real screens, over ScreenCaptureKit. It needs "Bildschirmaufnahme", which Alex allows himself; nothing here is called
// before he has. Pictures go straight to the encoder and are kept nowhere.
import AppKit
@preconcurrency import ScreenCaptureKit

final class ScreenSource: NSObject, PictureSource, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
  enum Ended: Sendable { case byHim, failed }
  private struct Want { let n: Int; let screen: UInt32; let part: CGRect; let size: CGSize; let picture: @Sendable (CVPixelBuffer, CGRect) -> Void }
  private let q = DispatchQueue(label: "dev.mosesgdev.jeff.screen.capture", qos: .userInteractive), lock = NSLock()
  // Under the lock.
  private var want: Want?, live: Want?, count = 0, working = false, seen = 0, names: [UInt32: String] = [:], shape: Data?, pointer: FromMac?, news = false, hides: Set<CGWindowID> = []
  // The worker's own: one at a time.
  private var stream: SCStream?, filter: SCContentFilter?, shows: UInt32 = 0
  /// Capture stopped by itself, or he ended it in the menu bar. On any thread.
  var onEnd: @Sendable (Ended) -> Void = { _ in }

  /// The sign that the screen is being shown is for whoever sits at the Mac, not for the picture.
  @MainActor func hide(_ w: NSWindow) { let n = CGWindowID(max(0, w.windowNumber)); lock.withLock { _ = hides.insert(n) } }

  @MainActor func watchScreens() {
    let read = { @MainActor [weak self] in
      let n = Dictionary(NSScreen.screens.compactMap { s in (s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber).map { ($0.uint32Value, s.localizedName) } }, uniquingKeysWith: { a, _ in a })
      self?.lock.withLock { self?.names = n }
    }
    read()
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in MainActor.assumeIsolated { read() } }
    // The pointer's shape is only to be had by asking. Without it the device shows its own arrow.
    Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.readPointer() } }
  }

  var screens: [StreamScreen] {
    var ids = [CGDirectDisplayID](repeating: 0, count: 16), n: UInt32 = 0
    guard CGGetActiveDisplayList(16, &ids, &n) == .success else { return [] }
    let names = lock.withLock { self.names }
    return ids.prefix(Int(n)).filter { CGDisplayMirrorsDisplay($0) == 0 }.compactMap { id in
      guard let m = CGDisplayCopyDisplayMode(id), m.pixelWidth > 0, m.pixelHeight > 0 else { return nil }
      let turned = CGDisplayRotation(id).truncatingRemainder(dividingBy: 180) != 0
      return StreamScreen(id: id, name: names[id] ?? "Bildschirm", width: turned ? m.pixelHeight : m.pixelWidth, height: turned ? m.pixelWidth : m.pixelHeight, isMain: CGDisplayIsMain(id) != 0)
    }
  }

  func show(_ screen: UInt32, part: CGRect, size: CGSize, picture: @escaping @Sendable (CVPixelBuffer, CGRect) -> Void) {
    lock.withLock { count += 1; want = Want(n: count, screen: screen, part: part, size: size, picture: picture) }
    work()
  }
  func stop() { lock.withLock { want = nil; live = nil }; work() }

  /// One change after the other, always towards the newest wish.
  private func work() {
    guard lock.withLock({ () -> Bool in defer { working = true }; return !working }) else { return }
    Task.detached(priority: .userInitiated) { [self] in
      while true {
        let (w, done) = lock.withLock { () -> (Want?, Bool) in
          let same = want?.n == live?.n && (want != nil || stream == nil)
          if same { working = false }
          return (want, same)
        }
        if done { return }
        do { try await apply(w) } catch {
          stream = nil; filter = nil
          let stale = lock.withLock { () -> Bool in defer { if want?.n == w?.n { want = nil; live = nil } }; return want?.n != w?.n }
          if !stale { onEnd(.failed) }
        }
      }
    }
  }

  private func apply(_ w: Want?) async throws {
    lock.withLock { live = nil }
    guard let w else { let s = stream; stream = nil; filter = nil; try? await s?.stopCapture(); return }
    let bounds = CGDisplayBounds(w.screen), mine = screens.first { $0.id == w.screen }
    guard let mine, bounds.width > 0 else { throw CancellationError() }
    let k = bounds.width / CGFloat(mine.width)
    nonisolated(unsafe) let c = SCStreamConfiguration()
    c.sourceRect = CGRect(x: w.part.minX * k, y: w.part.minY * k, width: w.part.width * k, height: w.part.height * k)
    c.width = Int(w.size.width); c.height = Int(w.size.height)
    c.scalesToFit = true; c.preservesAspectRatio = false
    c.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
    c.colorSpaceName = CGColorSpace.sRGB; c.colorMatrix = CGDisplayStream.yCbCrMatrix_ITU_R_709_2
    c.minimumFrameInterval = CMTime(value: 1, timescale: 60)
    c.queueDepth = 6
    c.showsCursor = false; c.capturesAudio = false
    c.captureResolution = .best
    if let stream, shows == w.screen { try await stream.updateConfiguration(c) } else {
      let old = stream
      stream = nil; try? await old?.stopCapture()
      let all = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
      guard let d = all.displays.first(where: { $0.displayID == w.screen }) else { throw CancellationError() }
      let hides = lock.withLock { self.hides }
      let f = SCContentFilter(display: d, excludingWindows: all.windows.filter { hides.contains($0.windowID) })
      let s = SCStream(filter: f, configuration: c, delegate: self)
      try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: q)
      try await s.startCapture()
      stream = s; filter = f; shows = w.screen
    }
    let before = lock.withLock { () -> Int in live = w; return seen }
    // A still screen gives no new picture by itself, and the one after a change can slip through before `live` is set.
    q.asyncAfter(deadline: .now() + 0.12) { [self] in
      guard let filter, lock.withLock({ seen == before && live?.n == w.n }) else { return }
      SCScreenshotManager.captureSampleBuffer(contentFilter: filter, configuration: c) { [self] b, _ in
        guard let p = b?.imageBuffer else { return }
        nonisolated(unsafe) let picture = p
        q.async { [self] in if lock.withLock({ seen == before && live?.n == w.n }) { w.picture(picture, w.part) } }
      }
    }
  }

  func stream(_ s: SCStream, didOutputSampleBuffer b: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .screen, let p = b.imageBuffer,
      let info = (CMSampleBufferGetSampleAttachmentsArray(b, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]])?.first,
      let raw = info[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete else { return }
    let w = lock.withLock { () -> Want? in
      // One still on its way in the size of before.
      guard let l = live, Int(l.size.width) == CVPixelBufferGetWidth(p), Int(l.size.height) == CVPixelBufferGetHeight(p) else { return nil }
      seen += 1
      return l
    }
    w?.picture(p, w!.part)
  }

  func stream(_ s: SCStream, didStopWithError error: Error) {
    let his = (error as NSError).code == SCStreamError.Code.userStopped.rawValue
    let mine = lock.withLock { () -> Bool in defer { want = nil; live = nil }; return want != nil }
    work()
    if mine { onEnd(his ? .byHim : .failed) }
  }

  // MARK: The pointer's shape

  func cursor(fresh: Bool) -> FromMac? { lock.withLock { defer { news = false }; return news || fresh ? pointer : nil } }

  @MainActor private var followed: Bool { lock.withLock { live != nil } }
  @MainActor private func readPointer() {
    guard followed, let c = NSCursor.currentSystem, let i = c.image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return }
    // In the pixels of the screen it is on.
    let at = NSEvent.mouseLocation, k = NSScreen.screens.first { $0.frame.contains(at) }?.backingScaleFactor ?? 2
    let w = min(256, Int((c.image.size.width * k).rounded())), h = min(256, Int((c.image.size.height * k).rounded()))
    guard w > 0, h > 0 else { return }
    var d = Data(count: w * h * 4)
    let drawn = d.withUnsafeMutableBytes { b -> Bool in
      guard let g = CGContext(data: b.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
      g.interpolationQuality = .high
      g.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h)); return true
    }
    guard drawn else { return }
    lock.withLock {
      guard d != shape else { return }
      shape = d; news = true
      pointer = .cursor(width: w, height: h, hotX: max(0, Int(c.hotSpot.x * k)), hotY: max(0, Int(c.hotSpot.y * k)), rgba: d)
    }
  }
}
