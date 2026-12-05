"""Shared primitives for the Sigilo architecture diagrams.

Pure Python 3 standard library. Each builder (build_<name>.py) lays out nodes, edges and labels
on a 4 px grid and calls svg_doc(), which writes <slug>.svg and <slug>-dark.svg one level up.

Conventions: 960 wide viewBox, at most 9 nodes per diagram, one accent colour on at most two
focal elements, uppercase mono edge labels, a legend strip at the bottom listing only what the
diagram uses.
"""
import os
import xml.etree.ElementTree as ET

OUT_DIR = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

SK = {
    "light": dict(paper="#F6F7F8", paper2="#ECEEF1", ink="#15181E", muted="#4B515B", soft="#646A73",
                  accent="#15181E", tint="#E48B6C", zone_fill="rgba(21,24,30,0.02)",
                  zone_stroke="rgba(21,24,30,0.14)", user_fill="#ECEEF1", rule="rgba(21,24,30,0.12)",
                  life="rgba(21,24,30,0.22)", act="rgba(21,24,30,0.06)", focal_text="#15181E",
                  focal_sub="#2A303A", frame="rgba(21,24,30,0.02)", frame_stroke="rgba(21,24,30,0.22)"),
    "dark": dict(paper="#0C0E12", paper2="#15181E", ink="#F6F7F8", muted="#B6BBC4", soft="#8B919B",
                 accent="#E48B6C", tint="rgba(228,139,108,0.12)", zone_fill="rgba(246,247,248,0.02)",
                 zone_stroke="rgba(246,247,248,0.14)", user_fill="#15181E", rule="rgba(246,247,248,0.12)",
                 life="rgba(246,247,248,0.22)", act="rgba(246,247,248,0.08)", focal_text="#F6F7F8",
                 focal_sub="#E48B6C", frame="rgba(246,247,248,0.04)", frame_stroke="rgba(246,247,248,0.22)"),
}
SANS = "'Work Sans', system-ui, -apple-system, 'Segoe UI', sans-serif"
MONO = "'Geist Mono', ui-monospace, 'SF Mono', Menlo, monospace"
F_NAME, F_SUB, F_TAG, F_LBL, F_LEG, F_NOTE = 16, 12, 9, 11, 13, 15

_NODES = [0]


def esc(t):
    return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def mono_w(s, size):
    return len(s) * size * 0.60


def sans_w(s, size, weight=400):
    return len(s) * size * (0.60 if weight >= 600 else 0.52)


def node(c, x, y, w, h, tag, name, sub="", kind="default", sub2=""):
    _NODES[0] += 1
    if kind == "focal":
        fill, stroke, sw, dash, tc, sc = c["tint"], c["accent"], 1.4, "", c["focal_text"], c["focal_sub"]
    elif kind == "user":
        fill, stroke, sw, dash, tc, sc = c["user_fill"], c["muted"], 1, "", c["ink"], c["muted"]
    elif kind == "external":
        fill, stroke, sw, dash, tc, sc = c["paper"], c["muted"], 1, ' stroke-dasharray="4,3"', c["ink"], c["muted"]
    else:
        fill, stroke, sw, dash, tc, sc = c["paper"], c["ink"], 1, "", c["ink"], c["muted"]
    for s, f in ((name, "n"), (sub, "m"), (sub2, "m")):
        if s:
            est = sans_w(s, F_NAME, 600) if f == "n" else mono_w(s, F_SUB)
            assert est <= w - 16, f"text too wide for node: {s!r} ({est:.0f} > {w - 16})"
    out = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{c["paper"]}"/>',
           f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{dash}/>']
    if tag:
        tw = max(40, int(len(tag) * 0.62 * F_TAG) + 14)
        out += [f'<rect x="{x + 8}" y="{y + 8}" width="{tw}" height="14" rx="2" fill="none" stroke="{sc}" stroke-opacity="0.5" stroke-width="0.8"/>',
                f'<text x="{x + 8 + tw / 2}" y="{y + 18}" fill="{sc}" font-size="{F_TAG}" font-family="{MONO}" text-anchor="middle" letter-spacing="0.08em">{esc(tag)}</text>']
    cx = x + w / 2
    lines = [s for s in (sub, sub2) if s]
    base = y + h / 2 + (6 if tag else 2) - 9 * (len(lines) - 1)
    if not lines:
        base = y + h / 2 + (10 if tag else 6)
    out.append(f'<text x="{cx}" y="{base}" fill="{tc}" font-size="{F_NAME}" font-weight="600" font-family="{SANS}" text-anchor="middle">{esc(name)}</text>')
    for i, s in enumerate(lines):
        out.append(f'<text x="{cx}" y="{base + 19 + 16 * i}" fill="{sc}" font-size="{F_SUB}" font-family="{MONO}" text-anchor="middle">{esc(s)}</text>')
    return "\n".join(out)


def lw(s, size=F_LBL):
    w = int(len(s) * 0.66 * size) + 12
    return w + (4 - w % 4) % 4


def pill(c, cx, cy, s):
    """Edge label: a 16 px paper-coloured pill centred on (cx, cy)."""
    w = lw(s)
    return (f'<rect x="{cx - w / 2}" y="{cy - 8}" width="{w}" height="16" rx="2" fill="{c["paper"]}"/>'
            f'<text x="{cx}" y="{cy + 4}" fill="{c["soft"]}" font-size="{F_LBL}" font-family="{MONO}" text-anchor="middle" letter-spacing="0.06em">{esc(s)}</text>')


def zone(c, x, y, w, h, s, off=16):
    l = int(len(s) * 0.62 * 10) + 20
    return (f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="{c["zone_fill"]}" stroke="{c["zone_stroke"]}" stroke-width="0.8"/>'
            f'<rect x="{x + off}" y="{y - 8}" width="{l}" height="16" rx="2" fill="{c["paper"]}"/>'
            f'<text x="{x + off + l / 2}" y="{y + 4}" fill="{c["soft"]}" font-size="10" font-family="{MONO}" text-anchor="middle" letter-spacing="0.14em">{esc(s)}</text>')


def text(c, x, y, s, size=F_SUB, fill=None, anchor="start", mono=True, weight=None, italic=False, ls=None):
    w = f' font-weight="{weight}"' if weight else ""
    i = ' font-style="italic"' if italic else ""
    l = f' letter-spacing="{ls}"' if ls else ""
    return (f'<text x="{x}" y="{y}" fill="{fill or c["ink"]}" font-size="{size}"{w}{i}{l} '
            f'font-family="{MONO if mono else SANS}" text-anchor="{anchor}">{esc(s)}</text>')


def note(c, x, y, s):
    assert sans_w(s, F_NOTE) <= 920 - x, f"note too long: {s!r}"
    return text(c, x, y, s, F_NOTE, c["muted"], mono=False, italic=True)


def edge(c, pts, kind="default", dash=False, r=8):
    """Right-angle path through pts with rounded corners and an arrowhead at the last point."""
    col = c["accent"] if kind == "accent" else c["muted"]
    mk = "arrow-accent" if kind == "accent" else "arrow"
    sw = 1.6 if kind == "accent" else 1.2
    d = [f"M{pts[0][0]},{pts[0][1]}"]
    for i in range(1, len(pts) - 1):
        (x0, y0), (x1, y1), (x2, y2) = pts[i - 1], pts[i], pts[i + 1]
        l1 = abs(x1 - x0) + abs(y1 - y0)
        l2 = abs(x2 - x1) + abs(y2 - y1)
        rr = min(r, l1 / 2, l2 / 2)
        sx = (x1 > x0) - (x1 < x0)
        sy = (y1 > y0) - (y1 < y0)
        ex = (x2 > x1) - (x2 < x1)
        ey = (y2 > y1) - (y2 < y1)
        d.append(f"L{x1 - sx * rr},{y1 - sy * rr} Q{x1},{y1} {x1 + ex * rr},{y1 + ey * rr}")
    d.append(f"L{pts[-1][0]},{pts[-1][1]}")
    da = ' stroke-dasharray="5,4"' if dash else ""
    return f'<path d="{" ".join(d)}" fill="none" stroke="{col}" stroke-width="{sw}"{da} marker-end="url(#{mk})"/>'


def defs(c):
    return (f'<defs><marker id="arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="{c["muted"]}"/></marker>'
            f'<marker id="arrow-accent" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="{c["accent"]}"/></marker></defs>')


def startdot(c, x, y):
    return f'<circle cx="{x}" cy="{y}" r="6" fill="{c["ink"]}"/>'


def endmark(c, x, y):
    return (f'<circle cx="{x}" cy="{y}" r="8" fill="none" stroke="{c["ink"]}" stroke-width="1.2"/>'
            f'<circle cx="{x}" cy="{y}" r="5" fill="{c["ink"]}"/>')


def legend(c, y, items, width=960):
    out = [f'<line x1="32" y1="{y - 24}" x2="{width - 32}" y2="{y - 24}" stroke="{c["rule"]}" stroke-width="0.8"/>',
           f'<text x="32" y="{y + 4}" fill="{c["muted"]}" font-size="9" font-family="{MONO}" letter-spacing="0.14em">LEGEND</text>']
    x = 96
    for kind, label in items:
        if kind == "focal":
            sw = f'<rect x="{x}" y="{y - 6}" width="20" height="14" rx="3" fill="{c["tint"]}" stroke="{c["accent"]}" stroke-width="1.2"/>'
        elif kind == "external":
            sw = f'<rect x="{x}" y="{y - 6}" width="20" height="14" rx="3" fill="{c["paper"]}" stroke="{c["muted"]}" stroke-width="1" stroke-dasharray="4,3"/>'
        elif kind == "user":
            sw = f'<rect x="{x}" y="{y - 6}" width="20" height="14" rx="3" fill="{c["user_fill"]}" stroke="{c["muted"]}" stroke-width="1"/>'
        elif kind == "line":
            sw = f'<line x1="{x}" y1="{y + 1}" x2="{x + 20}" y2="{y + 1}" stroke="{c["muted"]}" stroke-width="1.2"/>'
        elif kind == "dashed":
            sw = f'<line x1="{x}" y1="{y + 1}" x2="{x + 20}" y2="{y + 1}" stroke="{c["muted"]}" stroke-width="1.2" stroke-dasharray="5,4"/>'
        elif kind == "accentline":
            sw = f'<line x1="{x}" y1="{y + 1}" x2="{x + 20}" y2="{y + 1}" stroke="{c["accent"]}" stroke-width="1.6"/>'
        elif kind == "can":
            sw = f'<rect x="{x}" y="{y - 6}" width="20" height="14" rx="3" fill="{c["tint"]}" stroke="{c["accent"]}" stroke-width="1"/>'
        elif kind == "cond":
            sw = f'<rect x="{x}" y="{y - 6}" width="20" height="14" rx="3" fill="{c["paper2"]}" stroke="{c["muted"]}" stroke-width="1"/>'
        else:
            sw = f'<rect x="{x}" y="{y - 6}" width="20" height="14" rx="3" fill="{c["paper"]}" stroke="{c["ink"]}" stroke-width="1"/>'
        out += [sw, f'<text x="{x + 28}" y="{y + 6}" fill="{c["ink"]}" font-size="{F_LEG}" font-family="{SANS}">{esc(label)}</text>']
        x += 28 + int(sans_w(label, F_LEG) + 2) + 28
    assert x - 28 <= width - 24, f"legend too wide: {x - 28}"
    return "\n".join(out)


def callout(c, x, y, w, lines):
    """Step note drawn over a lifeline: a paper-filled box with mono lines. Not counted as a node."""
    h = 12 + 16 * len(lines)
    for ln in lines:
        assert mono_w(ln, 11) <= w - 16, f"callout line too wide: {ln!r} ({mono_w(ln, 11):.0f} > {w - 16})"
    out = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="4" fill="{c["paper"]}"/>',
           f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="4" fill="{c["paper2"]}" stroke="{c["frame_stroke"]}" stroke-width="0.8"/>']
    for i, ln in enumerate(lines):
        out.append(f'<text x="{x + 10}" y="{y + 20 + 16 * i}" fill="{c["ink"]}" font-size="11" font-family="{MONO}">{esc(ln)}</text>')
    return "\n".join(out)


def marker(c, y, label):
    """Full-width dashed rule with a mono caption, for a point in time such as a window opening."""
    w = int(len(label) * 7.4) + 24
    return (f'<line x1="32" y1="{y}" x2="928" y2="{y}" stroke="{c["accent"]}" stroke-width="1" stroke-dasharray="6,4"/>'
            f'<rect x="{480 - w / 2}" y="{y - 8}" width="{w}" height="16" rx="2" fill="{c["paper"]}"/>'
            f'<text x="480" y="{y + 4}" fill="{c["focal_sub"]}" font-size="10" font-family="{MONO}" text-anchor="middle" letter-spacing="0.12em">{esc(label)}</text>')


def seq(c, actors, msgs, top, bottom, aw=120, frames=()):
    """Sequence skeleton. actors: [(x, tag, name, sub, kind)]; msgs: [(y, from_x, to_x, text, style)]
    with style call, dashed or accent. Messages may run left to right or right to left; the label sits
    in the gap next to the arrowhead so it never covers a lifeline. frames: [(y, h, op, guard)] full-width fragments."""
    p = []
    for a in actors:
        p.append(f'<line x1="{a[0]}" y1="{top + 56}" x2="{a[0]}" y2="{bottom}" stroke="{c["life"]}" stroke-width="1" stroke-dasharray="3,3"/>')
    for (fy, fh, op, guard) in frames:
        gw = int(len(guard) * 6.4) + 12
        p += [f'<rect x="32" y="{fy}" width="896" height="{fh}" rx="4" fill="{c["frame"]}" stroke="{c["frame_stroke"]}" stroke-width="1"/>',
              f'<rect x="32" y="{fy}" width="44" height="16" rx="2" fill="{c["paper"]}" stroke="{c["frame_stroke"]}" stroke-width="1"/>',
              f'<text x="54" y="{fy + 12}" fill="{c["muted"]}" font-size="8" font-family="{MONO}" text-anchor="middle" letter-spacing="0.12em">{op}</text>',
              f'<rect x="82" y="{fy}" width="{gw}" height="16" rx="2" fill="{c["paper"]}"/>',
              f'<text x="88" y="{fy + 12}" fill="{c["muted"]}" font-size="10" font-family="{MONO}" letter-spacing="0.04em">{esc(guard)}</text>']
    xs = sorted(a[0] for a in actors)
    for (y, a, b, label, style) in msgs:
        if b > a:
            x1, x2 = a + 4, b - 6
            near = max(x for x in xs if x < b)
            gap = (near, b)
        else:
            x1, x2 = a - 4, b + 6
            nxt = min(x for x in xs if x > b)
            gap = (b, nxt)
        if style == "accent":
            p.append(edge(c, [(x1, y), (x2, y)], "accent"))
        else:
            p.append(edge(c, [(x1, y), (x2, y)], dash=(style == "dashed")))
        assert lw(label) <= gap[1] - gap[0] - 8, f"label too wide for the gap: {label}"
        p.append(pill(c, (gap[0] + gap[1]) / 2, y - 14, label))
    for (x, tag, name, sub, kind) in actors:
        p.append(node(c, x - aw / 2, top, aw, 56, tag, name, sub, kind))
    return "\n".join(p)


def svg_doc(slug, title, desc, w, h, body_fn):
    """Write <slug>.svg and <slug>-dark.svg. body_fn(c) returns the SVG body for a palette."""
    for skin in ("light", "dark"):
        c = SK[skin]
        _NODES[0] = 0
        body = body_fn(c)
        assert _NODES[0] <= 9, f"{slug}: {_NODES[0]} nodes, the maximum is 9"
        name = slug + ("-dark" if skin == "dark" else "")
        body = body.replace("url(#arrow", f"url(#{name}-arrow")
        d = defs(c).replace('id="arrow', f'id="{name}-arrow').replace("url(#arrow", f"url(#{name}-arrow")
        style = ("<style>@import url('https://fonts.googleapis.com/css2?family=Work+Sans:wght@400;500;600"
                 "&amp;family=Geist+Mono:wght@400;500&amp;display=swap');</style>")
        svg = (f'<svg viewBox="0 0 {w} {h}" xmlns="http://www.w3.org/2000/svg" role="img" '
               f'aria-labelledby="{name}-title {name}-desc">\n'
               f'<title id="{name}-title">{esc(title)}</title>\n<desc id="{name}-desc">{esc(desc)}</desc>\n'
               f'{style}\n{d}\n<rect width="100%" height="100%" fill="{c["paper"]}"/>\n{body}\n</svg>\n')
        assert chr(0x2014) not in svg, "em dash in svg"
        ET.fromstring(svg)
        with open(os.path.join(OUT_DIR, name + ".svg"), "w") as f:
            f.write(svg)
