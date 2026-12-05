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
let center = CGPoint(x: 236, y: 462), r: CGFloat = 250
let light = CGPoint(x: 305, y: 355)
func shade(_ path: CGPath, light: CGPoint, from: CGPoint, radius: CGFloat) {
  g.saveGState(); g.addPath(path); g.clip()
  g.drawRadialGradient(CGGradient(colorsSpace: rgb, colors: [c(1.0), c(0.93), c(0.74), c(0.52)] as CFArray, locations: [0, 0.25, 0.7, 1])!, startCenter: light, startRadius: 0, endCenter: from, endRadius: radius, options: [.drawsAfterEndLocation])
  g.restoreGState()
}
shade(CGPath(ellipseIn: CGRect(x: center.x - r, y: center.y - r, width: 2 * r, height: 2 * r), transform: nil), light: light, from: center, radius: r + 40)

// Eyes: two rounded pills, slanted, the right one a little higher and shorter (the head is turned).
func eye(_ a: CGPoint, _ b: CGPoint, _ w: CGFloat) {
  g.setStrokeColor(c(0.07)); g.setLineWidth(w); g.setLineCap(.round)
  g.move(to: a); g.addLine(to: b); g.strokePath()
}
eye(CGPoint(x: 220, y: 362), CGPoint(x: 276, y: 434), 50)
eye(CGPoint(x: 345, y: 306), CGPoint(x: 392, y: 378), 43)

// Hat: the white chef hat of the 3D Jeff, on the crown and tilted with the head; a dark rim keeps it apart
// from the head and the ground.
let tilt: CGFloat = 0.2
let t = CGAffineTransform(translationX: center.x, y: center.y).rotated(by: tilt).translatedBy(x: 0, y: -r + 22).scaledBy(x: 0.8, y: 0.8)
let hat = CGMutablePath()
hat.addRoundedRect(in: CGRect(x: -112, y: -70, width: 224, height: 78), cornerWidth: 14, cornerHeight: 14, transform: t)
hat.addEllipse(in: CGRect(x: -170, y: -190, width: 140, height: 140), transform: t)
hat.addEllipse(in: CGRect(x: -88, y: -232, width: 176, height: 176), transform: t)
hat.addEllipse(in: CGRect(x: 30, y: -190, width: 140, height: 140), transform: t)
hat.addRect(CGRect(x: -112, y: -130, width: 224, height: 80), transform: t)
g.addPath(hat); g.setStrokeColor(c(0.05)); g.setLineWidth(18); g.setLineJoin(.round); g.strokePath()
let hatTop = CGPoint(x: 0, y: -150).applying(t)
shade(hat, light: CGPoint(x: hatTop.x - 20, y: hatTop.y - 10), from: hatTop, radius: 260)
// Two short pleat ticks on the puff, as on the 3D Jeff.
g.setStrokeColor(c(0.55)); g.setLineWidth(6); g.setLineCap(.round)
for (a, b) in [(CGPoint(x: -40, y: -150), CGPoint(x: -34, y: -108)), (CGPoint(x: 70, y: -128), CGPoint(x: 50, y: -100))] {
  g.move(to: a.applying(t)); g.addLine(to: b.applying(t)); g.strokePath()
}

let rep = NSBitmapImageRep(cgImage: g.makeImage()!)
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
