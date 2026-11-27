#!/usr/bin/env bash
# Regenerates the proof fixtures used by tests/attack-matrix. Requires circom 2.x,
# snarkjs 0.7.x and circomlib (CIRCOMLIB_DIR=<...>/node_modules/circomlib/circuits).
# Dev-only trusted setups with fixed public entropy: NOT secure, test data only.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
lib=${CIRCOMLIB_DIR:?set CIRCOMLIB_DIR to circomlib/circuits}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

circom "$here/circuit/main.circom" --r1cs --wasm -p bls12381 -l "$lib" -o "$work" >/dev/null

setup() { # tag
  local t=$1
  snarkjs powersoftau new bls12381 8 "$work/p0_$t.ptau" >/dev/null
  snarkjs powersoftau contribute "$work/p0_$t.ptau" "$work/p1_$t.ptau" -e="ptau $t" >/dev/null
  snarkjs powersoftau prepare phase2 "$work/p1_$t.ptau" "$work/pf_$t.ptau" >/dev/null
  snarkjs groth16 setup "$work/main.r1cs" "$work/pf_$t.ptau" "$work/z0_$t.zkey" >/dev/null
  snarkjs zkey contribute "$work/z0_$t.zkey" "$work/z_$t.zkey" -e="zkey $t" >/dev/null
  snarkjs zkey export verificationkey "$work/z_$t.zkey" "$work/vk_$t.json" >/dev/null
}
prove() { # tag name input-json
  local t=$1 n=$2
  echo "$3" > "$work/in_$n.json"
  node "$work/main_js/generate_witness.js" "$work/main_js/main.wasm" "$work/in_$n.json" "$work/w_$n.wtns"
  snarkjs groth16 prove "$work/z_$t.zkey" "$work/w_$n.wtns" "$here/$n.proof.json" "$here/$n.public.json" >/dev/null
}

setup real
setup attacker
cp "$work/vk_real.json" "$here/vk.json"
cp "$work/vk_attacker.json" "$here/attacker.vk.json"

base='"birth_days":"30000","nationality":"76","expiry_days":"50000","root_in":"123456789012345678901234567890","election_id":"7","min_birth_cutoff_days":"33000","required_nationality":"76","today_days":"46000"'
prove real valid1 "{\"secret\":\"123456789\",\"vote\":\"1\",$base}"
prove real valid2 "{\"secret\":\"987654321\",\"vote\":\"0\",$base}"
prove attacker attacker "{\"secret\":\"123456789\",\"vote\":\"1\",$base}"
echo done
