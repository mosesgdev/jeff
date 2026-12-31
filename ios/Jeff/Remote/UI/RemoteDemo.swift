#if DEBUG
// A made-up Mac with two screens, for pictures and for trying the controls without a Mac: `-JeffOpenMenu mac -JeffMacDemo YES`.
// Nothing is connected; what is typed goes nowhere.
import UIKit

extension RemoteSession {
  static var demoWanted: Bool { UserDefaults.standard.bool(forKey: "JeffMacDemo") }
  func demoDesk() {
    let left = CGRect(x: 0, y: 218, width: 1512, height: 982), right = CGRect(x: 1512, y: 0, width: 3840, height: 1200)
    let f = UIGraphicsImageRendererFormat(); f.scale = 1; f.opaque = true
    let i = UIGraphicsImageRenderer(size: CGSize(width: 5352, height: 1200), format: f).image { c in
      UIColor.black.setFill(); c.fill(CGRect(x: 0, y: 0, width: 5352, height: 1200))
      for (n, r) in [left, right].enumerated() {
        UIColor(red: 0.20, green: 0.30 + 0.08 * CGFloat(n), blue: 0.45, alpha: 1).setFill(); c.fill(r)
        UIColor(white: 1, alpha: 0.85).setFill(); c.fill(CGRect(x: r.minX, y: r.minY, width: r.width, height: 30))
        ("Finder   Ablage   Bearbeiten   Darstellung" as NSString).draw(at: CGPoint(x: r.minX + 16, y: r.minY + 5), withAttributes: [.font: UIFont.systemFont(ofSize: 16, weight: .medium)])
        let w = CGRect(x: r.minX + 180, y: r.minY + 130, width: 900, height: 640)
        UIColor.white.setFill(); UIBezierPath(roundedRect: w, cornerRadius: 14).fill()
        for l in 0..<15 { ("Zeile \(l + 1): Text zum Lesen am Bildschirm \(n + 1)" as NSString).draw(at: CGPoint(x: w.minX + 24, y: w.minY + 30 + CGFloat(l) * 38), withAttributes: [.font: UIFont.systemFont(ofSize: 22)]) }
      }
    }
    demo(.connected, .init(image: i.cgImage!, size: i.size), screens: [.init(name: "Links", area: left), .init(name: "Rechts", area: right)],
         reading: RemoteReading(delay: 0.148, bytes: 210_000, pictures: 6.5, sent: CGSize(width: 1784, height: 400), whole: i.size, saving: true))
  }
}
#endif
