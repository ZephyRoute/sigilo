#!/usr/bin/env bash
# Local workaround for Caatinga 3.14.0 on Apple silicon (docs/friction-log.md, entry 1).
#
# `ctg zk build` has no pinned SHA-256 for circom-macos-arm64 and never falls back to the circom on PATH
# (CAATINGA_ZK_UNSUPPORTED_PLATFORM). This script pins the SHA-256 of your locally installed circom and seeds
# Caatinga's tool cache with that binary.
#
# Only needed on Apple silicon. On Linux and Intel macOS it prints a message and exits 0.
# Install circom first:  cargo install --locked --git https://github.com/iden3/circom
# Rerun after every `bun install` (node_modules is not committed).
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$(uname -s)-$(uname -m)" != "Darwin-arm64" ]; then
  echo "enable-macos-arm64: not Apple silicon ($(uname -s)-$(uname -m)); Caatinga ships its own circom here, nothing to do."
  exit 0
fi

FILES=(node_modules/@caatinga/zk/dist/index.js node_modules/@caatinga/zk/dist/index.cjs)

cat <<BANNER
==================================================================================
 enable-macos-arm64: this script MODIFIES installed files outside the repo history
   - ${FILES[0]}
   - ${FILES[1]}
       (adds a SHA-256 for "circom-macos-arm64" to the checksum table)
   - ~/.caatinga/zk-tools/circom/<pinned version>/circom-macos-arm64
       (copies your local circom there)
 Nothing tracked by git changes. Undo: rm -rf node_modules && bun install, and delete the cache dir above.
==================================================================================
BANNER

CIRCOM_BIN="${CIRCOM_BIN:-$(command -v circom || true)}"
if [ -z "$CIRCOM_BIN" ] || [ ! -x "$CIRCOM_BIN" ]; then
  echo "error: circom not found. Install it with:" >&2
  echo "  cargo install --locked --git https://github.com/iden3/circom" >&2
  exit 1
fi
for f in "${FILES[@]}"; do
  [ -f "$f" ] || { echo "error: $f missing; run 'bun install' first" >&2; exit 1; }
done

# Caatinga names a cache directory after the circom version it expects (2.1.9 in @caatinga/zk 3.14.0).
EXPECTED="$(grep -oE 'CIRCOM_VERSION = "[0-9.]+"' "${FILES[0]}" | head -1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' || true)"
[ -n "$EXPECTED" ] || { echo "error: cannot read CIRCOM_VERSION from ${FILES[0]}; the package layout changed, refusing to guess" >&2; exit 1; }
HAVE="$("$CIRCOM_BIN" --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1 || true)"
[ -n "$HAVE" ] || { echo "error: cannot parse '$CIRCOM_BIN --version'" >&2; exit 1; }
echo "circom on disk: $HAVE ($CIRCOM_BIN); Caatinga cache label: $EXPECTED"

# The circuits in this repo compile with circom 2.1.9 and 2.2.x (validated with 2.2.3). Older or other majors are refused.
if [ "$HAVE" != "$EXPECTED" ]; then
  HMAJ="${HAVE%%.*}"; REST="${HAVE#*.}"; HMIN="${REST%%.*}"
  EMIN="$(echo "$EXPECTED" | cut -d. -f2)"
  if [ "$HMAJ" != "2" ] || [ "$HMIN" -lt "$EMIN" ]; then
    echo "error: circom $HAVE is not supported (need 2.$EMIN.x or newer 2.x). Install with:" >&2
    echo "  cargo install --locked --git https://github.com/iden3/circom" >&2
    exit 1
  fi
  echo "note: circom $HAVE differs from the $EXPECTED label Caatinga expects. The binary is stored under the $EXPECTED"
  echo "      cache directory because Caatinga looks it up there; it is still $HAVE and that is what compiles the circuit."
fi

SHA="$(shasum -a 256 "$CIRCOM_BIN" | cut -d' ' -f1)"
for f in "${FILES[@]}"; do
  if grep -q '"circom-macos-arm64"' "$f"; then
    # Replace any existing arm64 entry so a stale hash cannot linger.
    perl -pi -e "s/(\"circom-macos-arm64\": \")[0-9a-f]+(\")/\${1}$SHA\${2}/" "$f"
  else
    perl -pi -e "s/(\"circom-macos-amd64\": \"[0-9a-f]+\")/\$1, \"circom-macos-arm64\": \"$SHA\"/" "$f"
  fi
  grep -q "\"circom-macos-arm64\": \"$SHA\"" "$f" || {
    echo "error: patch did not take effect in $f (the checksum table format changed). Do not continue; see docs/friction-log.md entry 1." >&2
    exit 1
  }
done

DEST="$HOME/.caatinga/zk-tools/circom/$EXPECTED"
mkdir -p "$DEST"
cp "$CIRCOM_BIN" "$DEST/circom-macos-arm64"
chmod 755 "$DEST/circom-macos-arm64"
[ "$(shasum -a 256 "$DEST/circom-macos-arm64" | cut -d' ' -f1)" = "$SHA" ] || { echo "error: cache copy checksum mismatch" >&2; exit 1; }

echo "OK: circom-macos-arm64 pinned to $SHA ($HAVE), cache seeded at $DEST"
