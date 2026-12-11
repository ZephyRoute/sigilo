"""Sigilo logo: the mark (ballot slot over a half-sealed ring) and the wordmark lockup, light and dark."""
import sys
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

# usage: python3 docs/brand/build.py <dir holding fonts/WorkSans.ttf> docs/brand   (needs fonttools)
# Work Sans (SIL OFL) is outlined to paths so the wordmark renders the same where web fonts are blocked.
S = sys.argv[1]; OUT = sys.argv[2]
font = instantiateVariableFont(TTFont(f"{S}/fonts/WorkSans.ttf"), {"wght": 600})
gs = font.getGlyphSet(); cmap = font.getBestCmap(); upm = font["head"].unitsPerEm

def text_path(s, x, baseline, size, track=0):
    sc = size / upm
    pen = SVGPathPen(gs)
    cx = x
    for ch in s:
        g = cmap[ord(ch)]
        tp = TransformPen(pen, (sc, 0, 0, -sc, cx, baseline))
        gs[g].draw(tp)
        cx += gs[g].width * sc + track
    return pen.getCommands(), cx - track

PAL = {
  "light": dict(tile="#8A2D1F", glyph="#FBF8F1", ink="#15181E", muted="#4B515B"),
  "dark":  dict(tile="#E48B6C", glyph="#1A1410", ink="#F6F7F8", muted="#B6BBC4"),
}

def mark(c, x=0, y=0, s=1.0):
    # 64-unit tile: a ballot slot above a seal whose left half is filled. The slot is where the vote goes in; the
    # half-filled seal is the proof: one property shown, the rest of the credential kept sealed.
    t = f'translate({x},{y}) scale({s})'
    return (f'<g transform="{t}">'
            f'<rect width="64" height="64" rx="15" fill="{c["tile"]}"/>'
            f'<rect x="19" y="15" width="26" height="5" rx="2.5" fill="{c["glyph"]}"/>'
            f'<circle cx="32" cy="39" r="11.5" fill="none" stroke="{c["glyph"]}" stroke-width="4"/>'
            f'<path d="M32 27.5 A11.5 11.5 0 0 0 32 50.5 Z" fill="{c["glyph"]}"/>'
            f'</g>')

def write(name, body, w, h, title):
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-labelledby="t">'
           f'<title id="t">{title}</title>{body}</svg>\n')
    open(f"{OUT}/{name}", "w").write(svg)

for skin, c in PAL.items():
    suf = "" if skin == "light" else "-dark"
    write(f"mark{suf}.svg", mark(c), 64, 64, "Sigilo")
    # Lockup: mark + wordmark, sized for a README header.
    d, end = text_path("Sigilo", 88, 52, 46, track=-0.6)
    body = mark(c, 0, 4, 1.0) + f'<path d="{d}" fill="{c["ink"]}"/>'
    write(f"logo{suf}.svg", body, int(end) + 4, 72, "Sigilo")
print("ok")
