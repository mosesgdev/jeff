import CoreGraphics
import Foundation
@testable import Jeff

@MainActor func Self_client(_ port: UInt16, _ low: Bool, _ eye: Eye) -> RFBClient {
  RFBClient(address: "127.0.0.1", port: port, saving: low ? .on : .auto, glass: CGSize(width: 2752, height: 2064), onEvent: { if case .failed(let f) = $0 { eye.failed = "\(f)" } },
            onPicture: { eye.picture = $0; eye.count += 1 }, onCursor: { _ in })
}
