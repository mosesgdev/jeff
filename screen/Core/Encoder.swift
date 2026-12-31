// Pictures into HEVC (or H.264 where the Mac has no HEVC encoder), in hardware, one at a time and without waiting for later ones.
#if canImport(Jeff) // in the app's own tests (ios/JeffTests)
@testable import Jeff
#endif
import CoreMedia
import Foundation
import VideoToolbox

/// Used on the server's queue only.
final class Encoder: @unchecked Sendable {
  struct Frame { let key: Bool; let data: Data; let hevc: Bool; let sets: [Data] }
  let width: Int, height: Int, hevc: Bool
  private let session: VTCompressionSession
  private var rate = 0.0, count: Int64 = 0

  init?(width: Int, height: Int, rate: Double, hevc wanted: Bool = true) {
    self.width = width; self.height = height
    var made: VTCompressionSession?, kind = false
    // Low latency, always in hardware: every picture comes out at once and stays near the rate, no single one far over it.
    let quick = [kVTVideoEncoderSpecification_EnableLowLatencyRateControl: true] as CFDictionary
    for (h, spec) in [(true, quick), (false, quick), (false, nil)] where wanted || !h {
      if VTCompressionSessionCreate(allocator: nil, width: Int32(width), height: Int32(height), codecType: h ? kCMVideoCodecType_HEVC : kCMVideoCodecType_H264,
        encoderSpecification: spec, imageBufferAttributes: nil, compressedDataAllocator: nil, outputCallback: nil, refcon: nil, compressionSessionOut: &made) == noErr, made != nil { kind = h; break }
    }
    guard let made else { return nil }
    session = made; hevc = kind
    let set = { (k: CFString, v: Any) in _ = VTSessionSetProperty(made, key: k, value: v as CFTypeRef) }
    set(kVTCompressionPropertyKey_RealTime, true)
    set(kVTCompressionPropertyKey_AllowFrameReordering, false)
    set(kVTCompressionPropertyKey_MaxFrameDelayCount, 0)
    set(kVTCompressionPropertyKey_ProfileLevel, kind ? kVTProfileLevel_HEVC_Main_AutoLevel : kVTProfileLevel_H264_High_AutoLevel)
    set(kVTCompressionPropertyKey_ExpectedFrameRate, 30)
    // TCP loses nothing: a whole picture only at the start and when asked for.
    set(kVTCompressionPropertyKey_MaxKeyFrameInterval, 1_000_000)
    set(kVTCompressionPropertyKey_ColorPrimaries, kCMFormatDescriptionColorPrimaries_ITU_R_709_2)
    set(kVTCompressionPropertyKey_TransferFunction, kCMFormatDescriptionTransferFunction_sRGB)
    set(kVTCompressionPropertyKey_YCbCrMatrix, kCMFormatDescriptionYCbCrMatrix_ITU_R_709_2)
    aim(rate)
    VTCompressionSessionPrepareToEncodeFrames(made)
  }
  deinit { VTCompressionSessionInvalidate(session) }

  func aim(_ r: Double) {
    guard abs(r - rate) > 1 else { return }
    rate = r
    VTSessionSetProperty(session, key: kVTCompressionPropertyKey_AverageBitRate, value: Int(r) as CFNumber)
  }

  /// `done` on any thread; nil when the encoder left this one out or failed.
  /// The time it is told is always a thirtieth on: by the real time it would make one huge picture whenever a few had to be left out,
  /// and that one would hold up all the next.
  func encode(_ p: CVPixelBuffer, key: Bool, _ done: @escaping @Sendable (Frame?) -> Void) {
    let hevc = hevc
    count += 1
    let s = VTCompressionSessionEncodeFrame(session, imageBuffer: p, presentationTimeStamp: CMTime(value: count, timescale: 30), duration: .invalid,
      frameProperties: key ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary : nil, infoFlagsOut: nil) { status, _, b in
      guard status == noErr, let b, let f = Self.read(b, hevc) else { return done(nil) }
      done(f)
    }
    if s != noErr { done(nil) }
    #if targetEnvironment(simulator)
    // Its encoder holds each picture back until it is told that no more come.
    VTCompressionSessionCompleteFrames(session, untilPresentationTimeStamp: .invalid)
    #endif
  }

  private static func read(_ b: CMSampleBuffer, _ hevc: Bool) -> Frame? {
    guard let block = CMSampleBufferGetDataBuffer(b), let format = CMSampleBufferGetFormatDescription(b) else { return nil }
    let n = CMBlockBufferGetDataLength(block)
    var data = Data(count: n)
    guard n > 0, data.withUnsafeMutableBytes({ CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: n, destination: $0.baseAddress!) }) == noErr else { return nil }
    let info = (CMSampleBufferGetSampleAttachmentsArray(b, createIfNecessary: false) as? [[CFString: Any]])?.first
    let key = !(info?[kCMSampleAttachmentKey_NotSync] as? Bool ?? false)
    var sets: [Data] = []
    for i in 0..<(hevc ? 3 : 2) {
      var p: UnsafePointer<UInt8>?, size = 0
      let s = hevc ? CMVideoFormatDescriptionGetHEVCParameterSetAtIndex(format, parameterSetIndex: i, parameterSetPointerOut: &p, parameterSetSizeOut: &size, parameterSetCountOut: nil, nalUnitHeaderLengthOut: nil)
        : CMVideoFormatDescriptionGetH264ParameterSetAtIndex(format, parameterSetIndex: i, parameterSetPointerOut: &p, parameterSetSizeOut: &size, parameterSetCountOut: nil, nalUnitHeaderLengthOut: nil)
      guard s == noErr, let p else { return nil }
      sets.append(Data(bytes: p, count: size))
    }
    return Frame(key: key, data: data, hevc: hevc, sets: sets)
  }
}
