// Draws the app icon in Grok's style: Jeff's head close up, a shaded white sphere with his two slanted
// eyes, cropped by the corner, on black (Alex's reference, 5 Dec 2026). 1024 px, full bleed, no alpha.
// Run: swift scripts/app-icon.swift <out.png>
import AppKit

let S: CGFloat = 1024, k = S / 512
let g = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
// Work in the reference's coordinates (512, y down).
g.translateBy(x: 0, y: S); g.scaleBy(x: k, y: -k)
let rgb = CGColorSpaceCreateDeviceRGB()
func c(_ w: CGFloat) -> CGColor { CGColor(red: w, green: w, blue: w, alpha: 1) }

// Ground: near-black with a soft lift at the top.
g.drawLinearGradient(CGGradient(colorsSpace: rgb, colors: [c(0.10), c(0.04)] as CFArray, locations: [0, 1])!, start: CGPoint(x: 0, y: 0), end: CGPoint(x: 0, y: 512), options: [])

// Head: a sphere lit from the upper middle.
let center = CGPoint(x: 216, y: 385), r: CGFloat = 294
g.saveGState()
g.addEllipse(in: CGRect(x: center.x - r, y: center.y - r, width: 2 * r, height: 2 * r))
g.clip()
let light = CGPoint(x: 318, y: 268)
g.drawRadialGradient(CGGradient(colorsSpace: rgb, colors: [c(1.0), c(0.93), c(0.74), c(0.52)] as CFArray, locations: [0, 0.25, 0.7, 1])!, startCenter: light, startRadius: 0, endCenter: center, endRadius: r + 40, options: [.drawsAfterEndLocation])
g.restoreGState()

// Eyes: two rounded pills, slanted, the right one a little higher and shorter (the head is turned).
func eye(_ a: CGPoint, _ b: CGPoint, _ w: CGFloat) {
  g.setStrokeColor(c(0.07)); g.setLineWidth(w); g.setLineCap(.round)
  g.move(to: a); g.addLine(to: b); g.strokePath()
}
eye(CGPoint(x: 200, y: 262), CGPoint(x: 268, y: 348), 58)
eye(CGPoint(x: 345, y: 195), CGPoint(x: 400, y: 280), 50)

let rep = NSBitmapImageRep(cgImage: g.makeImage()!)
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
