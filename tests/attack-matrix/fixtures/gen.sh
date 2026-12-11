#!/usr/bin/env bash
# Regenerates the proof fixtures used by tests/attack-matrix from the REAL circuit in
# circuits/eligible_vote (v1): the same r1cs, proving key and verification key that
# `ctg zk build eligible_vote` produces and that the deployed verifier pins.
#
# Prerequisites (run from the repository root first):
#   bun install                                      # on Apple silicon, circom must be on PATH
#   npx ctg zk build eligible_vote
# Requires bun and snarkjs 0.7.x on PATH. Dev-only single-party setup: test data only.
#
# vk.json            the real verification key
# valid1/valid2      real proofs of two eligible holders of one tree (votes 1 and 0)
# attacker.*         a proof under a DIFFERENT key (the real zkey plus one extra contribution)
# tests/deployed/manifest.json is rewritten at the end (circuit source hashes + fixture hashes).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
art="$root/.artifacts/zk/eligible_vote"
[ -f "$art/circuit_final.zkey" ] || { echo "run: npx ctg zk build eligible_vote" >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

bun "$root/registrar/fixture-inputs.ts" "$work"
cp "$art/verification_key.json" "$here/vk.json"
snarkjs zkey contribute "$art/circuit_final.zkey" "$work/attacker.zkey" -e="attacker key" >/dev/null
snarkjs zkey export verificationkey "$work/attacker.zkey" "$here/attacker.vk.json" >/dev/null

# The repository package.json is "type": "module"; the generated witness code is CommonJS.
cp -R "$art/main_js" "$work/main_js"
echo '{"type":"commonjs"}' > "$work/main_js/package.json"
prove() { # name zkey
  node "$work/main_js/generate_witness.js" "$work/main_js/main.wasm" "$work/$1.input.json" "$work/$1.wtns"
  snarkjs groth16 prove "$2" "$work/$1.wtns" "$here/$1.proof.json" "$here/$1.public.json" >/dev/null
}
prove valid1 "$art/circuit_final.zkey"
prove valid2 "$art/circuit_final.zkey"
prove attacker "$work/attacker.zkey"
# Pin the circuit sources and every committed fixture in tests/deployed/manifest.json (checked in CI).
bun "$root/scripts/circuit-manifest.ts"
echo done
