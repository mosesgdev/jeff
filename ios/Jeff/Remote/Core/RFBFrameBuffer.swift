// From PinchDesk (MIT, © 2026 PinchDesk contributors), changed for Jeff. See ios/THIRD_PARTY_NOTICES.md.
import CoreGraphics
import Foundation

enum RFBFrameBufferError: LocalizedError, Equatable {
    case invalidDimensions
    case rectangleOutOfBounds
    case invalidPixelData

    var errorDescription: String? {
        switch self {
        case .invalidDimensions:
            return "The server reported invalid display dimensions."
        case .rectangleOutOfBounds:
            return "The server sent a framebuffer rectangle outside the display."
        case .invalidPixelData:
            return "The server sent incomplete framebuffer data."
        }
    }
}

struct RFBFrameBuffer {
    /// 200 MB. The server chooses the size, so it must not be able to choose more memory than the app may have.
    static let maximumPixels = 50_000_000

    private(set) var width: Int
    private(set) var height: Int
    private(set) var rgba: Data

    init(width: Int, height: Int) throws {
        guard width > 0, height > 0, width <= 16_384, height <= 16_384,
              width * height <= Self.maximumPixels else {
            throw RFBFrameBufferError.invalidDimensions
        }
        self.width = width
        self.height = height
        self.rgba = Data(repeating: 0, count: width * height * 4)
    }

    mutating func resize(width: Int, height: Int) throws {
        self = try RFBFrameBuffer(width: width, height: height)
    }

    /// The same picture in another size, within the same limits.
    mutating func rescale(width: Int, height: Int) throws {
        guard width != self.width || height != self.height else { return }
        var next = try RFBFrameBuffer(width: width, height: height)
        if let image = makeImage() {
            next.rgba.withUnsafeMutableBytes { bytes in
                let context = CGContext(
                    data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
                )
                context?.interpolationQuality = .low
                context?.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            }
        }
        self = next
    }

    mutating func applyRGBA(
        x: Int,
        y: Int,
        width rectangleWidth: Int,
        height rectangleHeight: Int,
        pixels: Data
    ) throws {
        guard x >= 0, y >= 0,
              rectangleWidth >= 0, rectangleHeight >= 0,
              x + rectangleWidth <= width,
              y + rectangleHeight <= height else {
            throw RFBFrameBufferError.rectangleOutOfBounds
        }
        guard pixels.count == rectangleWidth * rectangleHeight * 4 else {
            throw RFBFrameBufferError.invalidPixelData
        }

        rgba.withUnsafeMutableBytes { destinationBytes in
            pixels.withUnsafeBytes { sourceBytes in
                guard let destination = destinationBytes.bindMemory(to: UInt8.self).baseAddress,
                      let source = sourceBytes.bindMemory(to: UInt8.self).baseAddress else {
                    return
                }
                let bytesPerRectangleRow = rectangleWidth * 4
                for row in 0..<rectangleHeight {
                    let sourceRow = source.advanced(by: row * bytesPerRectangleRow)
                    let destinationRow = destination.advanced(
                        by: ((y + row) * width + x) * 4
                    )
                    destinationRow.update(from: sourceRow, count: bytesPerRectangleRow)
                }
            }
        }
    }

    mutating func applyCopyRect(
        sourceX: Int,
        sourceY: Int,
        destinationX: Int,
        destinationY: Int,
        width rectangleWidth: Int,
        height rectangleHeight: Int
    ) throws {
        guard sourceX >= 0, sourceY >= 0,
              destinationX >= 0, destinationY >= 0,
              rectangleWidth >= 0, rectangleHeight >= 0,
              sourceX + rectangleWidth <= width,
              sourceY + rectangleHeight <= height,
              destinationX + rectangleWidth <= width,
              destinationY + rectangleHeight <= height else {
            throw RFBFrameBufferError.rectangleOutOfBounds
        }

        let bytesPerRow = rectangleWidth * 4
        var copiedPixels = Data(repeating: 0, count: bytesPerRow * rectangleHeight)
        copiedPixels.withUnsafeMutableBytes { destinationBytes in
            rgba.withUnsafeBytes { sourceBytes in
                guard let destination = destinationBytes.bindMemory(to: UInt8.self).baseAddress,
                      let source = sourceBytes.bindMemory(to: UInt8.self).baseAddress else {
                    return
                }
                for row in 0..<rectangleHeight {
                    let sourceRow = source.advanced(
                        by: ((sourceY + row) * width + sourceX) * 4
                    )
                    destination.advanced(by: row * bytesPerRow)
                        .update(from: sourceRow, count: bytesPerRow)
                }
            }
        }
        try applyRGBA(
            x: destinationX,
            y: destinationY,
            width: rectangleWidth,
            height: rectangleHeight,
            pixels: copiedPixels
        )
    }

    /// A copy of part of the screen, or nil where it does not fit.
    func pixels(in area: CGRect) -> Data? {
        let x = Int(area.minX), y = Int(area.minY), columns = Int(area.width), rows = Int(area.height)
        guard x >= 0, y >= 0, columns > 0, rows > 0, x + columns <= width, y + rows <= height else { return nil }
        var copy = Data(capacity: columns * rows * 4)
        for row in y..<(y + rows) {
            let start = (row * width + x) * 4
            copy.append(rgba[start..<(start + columns * 4)])
        }
        return copy
    }

    func makeImage() -> CGImage? {
        Self.makeImage(rgba: rgba, width: width, height: height, hasAlpha: false)
    }

    static func makeImage(rgba: Data, width: Int, height: Int, hasAlpha: Bool) -> CGImage? {
        guard let provider = CGDataProvider(data: rgba as CFData) else {
            return nil
        }
        let alpha: CGImageAlphaInfo = hasAlpha ? .last : .noneSkipLast
        return CGImage(
            width: width,
            height: height,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo(rawValue: alpha.rawValue),
            provider: provider,
            decode: nil,
            shouldInterpolate: true,
            intent: .defaultIntent
        )
    }
}
