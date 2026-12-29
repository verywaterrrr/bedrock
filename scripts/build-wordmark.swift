import Foundation
import CoreText
import CoreGraphics

// Outline the wordmark so its rendering does not depend on browser fonts.
let font = CTFontCreateWithName("AvenirNextCondensed-Heavy" as CFString, 40, nil)
let line = CTLineCreateWithAttributedString(NSAttributedString(string: "Bedrock", attributes: [
    NSAttributedString.Key(kCTFontAttributeName as String): font,
    NSAttributedString.Key(kCTKernAttributeName as String): -0.4
]))
let outline = CGMutablePath()
for run in CTLineGetGlyphRuns(line) as! [CTRun] {
    let count = CTRunGetGlyphCount(run)
    var glyphs = [CGGlyph](repeating: 0, count: count)
    var positions = [CGPoint](repeating: .zero, count: count)
    CTRunGetGlyphs(run, CFRange(location: 0, length: 0), &glyphs)
    CTRunGetPositions(run, CFRange(location: 0, length: 0), &positions)
    for i in 0..<count {
        if let glyph = CTFontCreatePathForGlyph(font, glyphs[i], nil) {
            outline.addPath(glyph, transform: CGAffineTransform(translationX: positions[i].x, y: positions[i].y))
        }
    }
}
let bounds = outline.boundingBoxOfPath
var transform = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: -bounds.minX + 1, ty: bounds.maxY + 1)
let path = outline.copy(using: &transform)!
func point(_ p: CGPoint) -> String { String(format: "%.3f %.3f", Double(p.x), Double(p.y)) }
var commands = [String]()
path.applyWithBlock { element in
    let e = element.pointee
    switch e.type {
    case .moveToPoint: commands.append("M" + point(e.points[0]))
    case .addLineToPoint: commands.append("L" + point(e.points[0]))
    case .addQuadCurveToPoint: commands.append("Q" + point(e.points[0]) + " " + point(e.points[1]))
    case .addCurveToPoint: commands.append("C" + point(e.points[0]) + " " + point(e.points[1]) + " " + point(e.points[2]))
    case .closeSubpath: commands.append("Z")
    @unknown default: break
    }
}
let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 \(bounds.width + 2) \(bounds.height + 2)\" role=\"img\" aria-label=\"Bedrock\"><title>Bedrock</title><path fill=\"#e3e5e4\" d=\"\(commands.joined(separator: " "))\"/></svg>\n"
try svg.write(toFile: CommandLine.arguments[1], atomically: true, encoding: .utf8)
