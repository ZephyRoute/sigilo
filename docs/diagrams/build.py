#!/usr/bin/env python3
"""Regenerate every diagram SVG in docs/diagrams/ (light and dark).

    python3 docs/diagrams/build.py            rebuild all
    python3 docs/diagrams/build.py --check    rebuild into memory and fail if a committed SVG differs

Needs only Python 3. Rendering to PNG for a visual check is optional (rsvg-convert or a browser).
"""
import glob
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "source")


def read_all():
    return {p: open(p, "rb").read() for p in sorted(glob.glob(os.path.join(HERE, "*.svg")))}


def main():
    check = "--check" in sys.argv
    before = read_all()
    for b in sorted(glob.glob(os.path.join(SRC, "build_*.py"))):
        r = subprocess.run([sys.executable, "-B", b], cwd=SRC)
        if r.returncode:
            sys.exit(f"{os.path.basename(b)} failed")
    after = read_all()
    for p, data in after.items():
        s = data.decode()
        if chr(0x2014) in s:
            sys.exit(f"em dash in {p}")
    if check:
        stale = [os.path.basename(p) for p in after if before.get(p) != after[p]]
        if stale:
            sys.exit("stale diagrams, run docs/diagrams/build.py: " + ", ".join(stale))
        print("diagrams are up to date")
    else:
        print(f"wrote {len(after)} SVG files")


if __name__ == "__main__":
    main()
