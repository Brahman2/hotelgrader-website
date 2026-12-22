// Writes outlines.mjs: the letter shapes card.mjs draws with, taken from the site's own IBM Plex Mono files.
// Only needed when the font or the list of characters changes. Runs on a Mac:
//
//   cd netlify/edge-functions/lib && swift outlines.swift > outlines.mjs
//
// Every letter in this font is 600 units wide on a 1000-unit em, so no widths or kerning are stored.
// Letters the font file has no ready-made shape for (ā, ū and the like) are built from the letter and its
// mark when the font has both, which covers Hawaiian and Māori names.

import CoreText
import Foundation

let fonts = [(600, "../../../public/fonts/IBMPlexMono-600.woff2"), (400, "../../../public/fonts/IBMPlexMono-400.woff2")]
let wanted: [UInt32] = Array(0x21...0x7E) + Array(0xA1...0xAC) + Array(0xAE...0x17F)
  + [0x2BB, 0x2BC, 0x2010, 0x2011, 0x2013, 0x2014, 0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x201E, 0x2022, 0x2026, 0x20AC, 0x2122]

/// One shape as relative moves in whole font units: m = start, l = line, q = curve (control point, then end point).
func write(_ path: CGPath) -> String {
  var out = "", x = 0, y = 0
  func put(_ letter: String, _ points: [CGPoint]) {
    out += letter
    var numbers: [Int] = []
    for p in points { let px = Int(p.x.rounded()), py = Int(p.y.rounded()); numbers += [px - x, py - y]; x = px; y = py }
    out += numbers.enumerated().map { ($0.offset > 0 && $0.element >= 0 ? " " : "") + String($0.element) }.joined()
  }
  path.applyWithBlock { e in
    let p = e.pointee.points
    switch e.pointee.type {
    case .moveToPoint: put("m", [p[0]])
    case .addLineToPoint: put("l", [p[0]])
    case .addQuadCurveToPoint: put("q", [p[0], p[1]])
    case .addCurveToPoint: fatalError("the font has cubic curves; card.mjs only draws quadratic ones")
    case .closeSubpath: break
    @unknown default: break
    }
  }
  return out
}

print("// Made by outlines.swift. Don’t edit by hand.")
print("// Letter shapes from IBM Plex Mono, copyright IBM Corp., under the SIL Open Font License 1.1 (https://openfontlicense.org).")
print("export const OUTLINES = {")
for (weight, file) in fonts {
  let data = try! Data(contentsOf: URL(fileURLWithPath: file)) as CFData
  let descriptor = (CTFontManagerCreateFontDescriptorsFromData(data) as! [CTFontDescriptor])[0]
  let font = CTFontCreateWithFontDescriptor(descriptor, 1000, nil)
  let name = CTFontCopyPostScriptName(font) as String
  print("  \(weight): {")
  for code in wanted {
    let text = String(UnicodeScalar(code)!)
    let path = CGMutablePath()
    var units = Array(text.utf16), glyphs = [CGGlyph](repeating: 0, count: units.count)
    if CTFontGetGlyphsForCharacters(font, &units, &glyphs, units.count) {
      if let p = CTFontCreatePathForGlyph(font, glyphs[0], nil) { path.addPath(p) }
    } else {
      // Not in the font as one shape: lay out the letter and its mark, and keep it only if no other font stepped in.
      let parts = NSAttributedString(string: text.decomposedStringWithCanonicalMapping, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font])
      if parts.length < 2 { continue }
      let runs = CTLineGetGlyphRuns(CTLineCreateWithAttributedString(parts)) as! [CTRun]
      if runs.contains(where: { CTFontCopyPostScriptName((CTRunGetAttributes($0) as NSDictionary)[kCTFontAttributeName] as! CTFont) as String != name }) { continue }
      for run in runs {
        let n = CTRunGetGlyphCount(run)
        var ids = [CGGlyph](repeating: 0, count: n), at = [CGPoint](repeating: .zero, count: n)
        CTRunGetGlyphs(run, CFRange(location: 0, length: 0), &ids); CTRunGetPositions(run, CFRange(location: 0, length: 0), &at)
        for i in 0..<n { var move = CGAffineTransform(translationX: at[i].x, y: at[i].y); if let p = CTFontCreatePathForGlyph(font, ids[i], &move) { path.addPath(p) } }
      }
    }
    if path.isEmpty { continue }
    let key = code == 0x27 || code == 0x5C ? "\\" + text : text
    print("    '\(key)': '\(write(path))',")
  }
  print("  },")
}
print("};")
