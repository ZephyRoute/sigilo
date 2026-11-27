#!/usr/bin/env bash
# Regenerates circuits/lib/vectors.json by computing the Poseidon witness with
# circom + snarkjs over BLS12-381. Needs circom and snarkjs on PATH (or the
# copies Caatinga caches in ~/.caatinga/zk-tools).
set -euo pipefail
cd "$(dirname "$0")/.."
SNARKJS="${SNARKJS:-$(command -v snarkjs || echo "$HOME/.caatinga/zk-tools/snarkjs-0.7.5/node_modules/.bin/snarkjs")}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
R=52435875175126190479447740508185965837690552500527637822603658699938581184513
for n in 1 2; do
  circom "circuits/lib/test/poseidon$n.circom" --wasm -p bls12381 -o "$OUT" >/dev/null
done
node scripts/poseidon-vectors.mjs "$OUT" "$SNARKJS" "$R"
