// The Mac's frames back into pictures, in hardware. Whatever does not fit is an error, never a guess.
import CoreGraphics
import CoreMedia
import Foundation
import VideoToolbox

final class StreamDecoder {
  struct Unreadable: Error {}
  private var session: VTDecompressionSession?
  private var description: CMVideoFormatDescription?
  private var sets: [Data] = [], size = (0, 0)
  deinit { if let session { VTDecompressionSessionInvalidate(session) } }

  /// The same format again (only another part of the screen) keeps the decoder and its pictures.
  func use(_ f: StreamFormat) throws {
    guard f.sets != sets || size != (f.width, f.height) || session == nil else { return }
    if let session { VTDecompressionSessionInvalidate(session) }
    session = nil; description = nil
    let arrays = f.sets.map { [UInt8]($0) }
    var d: CMVideoFormatDescription?
    // The pointers live as long as the arrays do.
    func with(_ i: Int, _ p: [UnsafePointer<UInt8>]) -> OSStatus {
      if i < arrays.count { return arrays[i].withUnsafeBufferPointer { with(i + 1, p + [$0.baseAddress!]) } }
      let sizes = arrays.map(\.count)
      return f.hevc
        ? CMVideoFormatDescriptionCreateFromHEVCParameterSets(allocator: nil, parameterSetCount: p.count, parameterSetPointers: p, parameterSetSizes: sizes, nalUnitHeaderLength: 4, extensions: nil, formatDescriptionOut: &d)
        : CMVideoFormatDescriptionCreateFromH264ParameterSets(allocator: nil, parameterSetCount: p.count, parameterSetPointers: p, parameterSetSizes: sizes, nalUnitHeaderLength: 4, formatDescriptionOut: &d)
    }
    guard with(0, []) == noErr, let d else { throw Unreadable() }
    let real = CMVideoFormatDescriptionGetDimensions(d)
    guard Int(real.width) == f.width, Int(real.height) == f.height else { throw Unreadable() }
    var s: VTDecompressionSession?
    let out = [kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_32BGRA, kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary] as [CFString: Any]
    guard VTDecompressionSessionCreate(allocator: nil, formatDescription: d, decoderSpecification: nil, imageBufferAttributes: out as CFDictionary, outputCallback: nil, decompressionSessionOut: &s) == noErr, let s else { throw Unreadable() }
    VTSessionSetProperty(s, key: kVTDecompressionPropertyKey_RealTime, value: kCFBooleanTrue)
    session = s; description = d; sets = f.sets; size = (f.width, f.height)
  }

  /// Waits for the picture: one at a time, on the caller's own queue.
  func picture(_ data: Data) throws -> CGImage {
    guard let session, let description, !data.isEmpty else { throw Unreadable() }
    var block: CMBlockBuffer?
    guard CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: data.count, blockAllocator: nil, customBlockSource: nil, offsetToData: 0, dataLength: data.count, flags: 0, blockBufferOut: &block) == noErr, let block,
      data.withUnsafeBytes({ CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: data.count) }) == noErr else { throw Unreadable() }
    var sample: CMSampleBuffer?, size = data.count
    guard CMSampleBufferCreateReady(allocator: nil, dataBuffer: block, formatDescription: description, sampleCount: 1, sampleTimingEntryCount: 0, sampleTimingArray: nil, sampleSizeEntryCount: 1, sampleSizeArray: &size, sampleBufferOut: &sample) == noErr, let sample else { throw Unreadable() }
    // Without the asynchronous flag the closure runs before the call returns.
    nonisolated(unsafe) var image: CGImage?
    let s = VTDecompressionSessionDecodeFrame(session, sampleBuffer: sample, flags: [], infoFlagsOut: nil) { status, _, p, _, _ in
      if status == noErr, let p { VTCreateCGImageFromCVPixelBuffer(p, options: nil, imageOut: &image) }
    }
    guard s == noErr, let image else { throw Unreadable() }
    return image
  }
}
