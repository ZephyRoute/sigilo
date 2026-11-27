#!/usr/bin/env bash
# Workaround for Caatinga 3.14.0 on Apple silicon: `ctg zk build` has no pinned
# checksum for circom-macos-arm64 and never falls back to PATH
# (CAATINGA_ZK_UNSUPPORTED_PLATFORM). This pins the SHA-256 of the locally
# installed circom (`cargo install --locked --git https://github.com/iden3/circom`)
# in the installed @caatinga/zk dist and seeds the cache with that binary.
# Local-only: node_modules is not committed, rerun after every install.
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(uname -s)-$(uname -m)" = "Darwin-arm64" ] || { echo "not Apple silicon, nothing to do"; exit 0; }
CIRCOM_BIN="${CIRCOM_BIN:-$(command -v circom)}"
SHA="$(shasum -a 256 "$CIRCOM_BIN" | cut -d' ' -f1)"
for f in node_modules/@caatinga/zk/dist/index.js node_modules/@caatinga/zk/dist/index.cjs; do
  grep -q '"circom-macos-arm64"' "$f" || \
    sed -i '' -E "s|(\"circom-macos-amd64\": \"[0-9a-f]+\")|\\1, \"circom-macos-arm64\": \"$SHA\"|" "$f"
done
DEST="$HOME/.caatinga/zk-tools/circom/2.1.9"
mkdir -p "$DEST"
cp "$CIRCOM_BIN" "$DEST/circom-macos-arm64"
chmod 755 "$DEST/circom-macos-arm64"
echo "pinned circom-macos-arm64 = $SHA ($("$CIRCOM_BIN" --version))"
