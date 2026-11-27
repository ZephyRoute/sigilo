pragma circom 2.1.6;

// eligible_vote v0 (BLS12-381 scalar field, Groth16).
//
// v0 SCOPE: age, nationality, expiry and vote-range predicates only.
// NOT YET IMPLEMENTED: Merkle membership (`root` is a declared public
// signal but is not constrained beyond a dummy square) and a real nullifier.
// The v0 nullifier below is NOT a hash and is NOT secure or unlinkable; it
// exists only so the public-signal layout (7 signals) is final. It is replaced
// by Poseidon(secret, election_id) once circuits/lib/poseidon_bls12381 is wired.
//
// Public signals, in snarkjs order (outputs first, then inputs in declaration order):
//   0 nullifier (output)
//   1 root
//   2 election_id
//   3 vote
//   4 min_birth_cutoff_days   (birth_days must be <= this)
//   5 required_nationality
//   6 today_days              (expiry_days must be > this)

include "../../node_modules/circomlib/circuits/comparators.circom";

template EligibleVoteV0() {
    // private
    signal input secret;
    signal input birth_days;      // days since 1900-01-01, fits in 32 bits
    signal input nationality;     // numeric country code
    signal input expiry_days;

    // public
    signal input root;
    signal input election_id;
    signal input vote;            // 0 or 1 in v0
    signal input min_birth_cutoff_days;
    signal input required_nationality;
    signal input today_days;

    signal output nullifier;

    // age: birth_days <= cutoff  <=>  birth_days < cutoff + 1
    component age = LessThan(32);
    age.in[0] <== birth_days;
    age.in[1] <== min_birth_cutoff_days + 1;
    age.out === 1;

    // unexpired: today < expiry
    component notExpired = LessThan(32);
    notExpired.in[0] <== today_days;
    notExpired.in[1] <== expiry_days;
    notExpired.out === 1;

    // nationality match
    nationality === required_nationality;

    // vote in {0,1}
    vote * (vote - 1) === 0;

    // v0 placeholder: binds `root` into the proof so it is a real public input.
    signal root_sq;
    root_sq <== root * root;

    // v0 placeholder nullifier (NOT a hash, see header).
    nullifier <== secret * secret + election_id;
}

component main {public [root, election_id, vote, min_birth_cutoff_days, required_nationality, today_days]} = EligibleVoteV0();
