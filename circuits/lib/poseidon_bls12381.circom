pragma circom 2.1.6;

// Poseidon over the BLS12-381 scalar field (x^5 S-box, circom-style sponge).
//
// Constants come from the npm package poseidon-bls12381-circom 1.0.0
// (https://github.com/jmagan/poseidon-bls12381-circom, MIT), generated with
// the reference hadeshash Grain script. circomlib ships BN254 constants only
// and must NOT be used with `-p bls12381`.
//
// Parity with the Soroban host function is checked in tests/poseidon-host via
// soroban-poseidon (poseidon_permutation, field BLS12_381). Vectors:
// circuits/lib/vectors.json.

include "../../node_modules/poseidon-bls12381-circom/circuits/poseidon255.circom";

// Two-to-one hash: Poseidon(a, b), state width t = 3.
template PoseidonBls2() {
    signal input in[2];
    signal output out;
    component h = Poseidon255(2);
    h.in[0] <== in[0];
    h.in[1] <== in[1];
    out <== h.out;
}

// One-input hash: Poseidon(a), state width t = 2.
template PoseidonBls1() {
    signal input in;
    signal output out;
    component h = Poseidon255(1);
    h.in[0] <== in;
    out <== h.out;
}
