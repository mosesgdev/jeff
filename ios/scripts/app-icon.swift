// Draws the app icon: the Jeff mark from the Mac app's collapsed rail (JeffStatic in web/src/ui/ui.tsx),
// white on black, in the style of Grok's icon, 1024 px. Run: swift scripts/app-icon.swift <out.png>
import AppKit
let svg = """
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="-5 -4.8 30 30">
<rect x="-5" y="-4.8" width="30" height="30" fill="#000000"/>
<circle cx="10" cy="13" r="6" fill="#ffffff"/>
<rect x="7.2" y="10.7" width="1.9" height="3.8" rx=".95" fill="#000000"/>
<rect x="10.9" y="10.7" width="1.9" height="3.8" rx=".95" fill="#000000"/>
<path d="M6.2 7.3C3.4 7.4 2.5 4 5 3.5 5.4 1.6 8.1 1.2 9.3 2.4 10.4 1.1 13.4 1.4 13.9 3.3 16.5 3.5 17 6.9 13.8 7.3Z" fill="#000000" stroke="#ffffff" stroke-width="1.1" stroke-linejoin="round"/>
<rect x="6.2" y="6.6" width="7.6" height="1.9" rx=".6" fill="#000000" stroke="#ffffff" stroke-width="1.1"/>
</svg>
"""
guard let img = NSImage(data: Data(svg.utf8)) else { fatalError("svg") }
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1024, pixelsHigh: 1024, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
img.draw(in: NSRect(x: 0, y: 0, width: 1024, height: 1024))
NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
