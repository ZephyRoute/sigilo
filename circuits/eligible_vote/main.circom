pragma circom 2.1.6;

// eligible_vote v1 (BLS12-381 scalar field, Groth16). See docs/circuit.md.
//
// Public signals, exactly 7, in snarkjs order (public inputs in declaration order):
//   0 root                    Merkle root of the registrar's credential tree
//   1 nullifier               Poseidon(secret, election_id)
//   2 election_id
//   3 vote                    0 .. 2^VOTE_BITS - 1
//   4 min_birth_cutoff_days   birth_days <= this
//   5 required_nationality    0 means "any nationality"
//   6 today_days              expiry > this
//
// Hashing (all Poseidon over BLS12-381, circuits/lib/poseidon_bls12381.circom):
//   c         = Poseidon1(secret)                              t = 2
//   leaf      = Poseidon4(c, birth_days, nationality, expiry)  t = 5
//   node      = Poseidon2(left, right)                         t = 3
//   nullifier = Poseidon2(secret, election_id)                 t = 3
// Different arities use different state widths, which separates the leaf,
// node, commitment and nullifier hashes from one another.

include "../../node_modules/circomlib/circuits/comparators.circom";
include "../../node_modules/circomlib/circuits/bitify.circom";
include "../lib/poseidon_bls12381.circom";

// One Merkle level: Poseidon2 over (left, right) ordered by `bit`
// (bit = 1 means the current node is the right child).
template MerkleLevel() {
    signal input cur;
    signal input sibling;
    signal input bit;
    signal output out;

    bit * (bit - 1) === 0;
    signal diff <== bit * (sibling - cur);
    component h = PoseidonBls2();
    h.in[0] <== cur + diff;       // bit=0: cur,     bit=1: sibling
    h.in[1] <== sibling - diff;   // bit=0: sibling, bit=1: cur
    out <== h.out;
}

template EligibleVote(DEPTH, VOTE_BITS) {
    // public, in the fixed order of the interface
    signal input root;
    signal input nullifier;
    signal input election_id;
    signal input vote;
    signal input min_birth_cutoff_days;
    signal input required_nationality;
    signal input today_days;

    // private
    signal input secret;
    signal input birth_days;      // days since 1900-01-01, < 2^32
    signal input nationality;     // ISO 3166-1 numeric, < 2^16
    signal input expiry;          // days since 1900-01-01, < 2^32
    signal input path_siblings[DEPTH];
    signal input path_index[DEPTH];

    // Range checks. LessThan(n) is only sound when both inputs are < 2^n, so
    // every compared value is forced into 32 bits first (no field wraparound).
    component bBits = Num2Bits(32);  bBits.in <== birth_days;
    component eBits = Num2Bits(32);  eBits.in <== expiry;
    component cBits = Num2Bits(32);  cBits.in <== min_birth_cutoff_days;
    component tBits = Num2Bits(32);  tBits.in <== today_days;
    component nBits = Num2Bits(16);  nBits.in <== nationality;
    component rBits = Num2Bits(16);  rBits.in <== required_nationality;
    component vBits = Num2Bits(VOTE_BITS); vBits.in <== vote;

    // birth_days <= min_birth_cutoff_days
    component age = LessEqThan(33);
    age.in[0] <== birth_days;
    age.in[1] <== min_birth_cutoff_days;
    age.out === 1;

    // today_days < expiry
    component fresh = LessThan(33);
    fresh.in[0] <== today_days;
    fresh.in[1] <== expiry;
    fresh.out === 1;

    // required_nationality == 0 (any) OR nationality == required_nationality
    required_nationality * (nationality - required_nationality) === 0;

    // vote_sq is an unused intermediate signal. The vote range check is the
    // Num2Bits(VOTE_BITS) above; this product adds one constraint and does not
    // strengthen it. Kept as is so the compiled circuit and verification key do
    // not change.
    signal vote_sq <== vote * vote;

    // credential leaf
    component commit = PoseidonBls1();
    commit.in <== secret;
    component leafH = Poseidon255(4);
    leafH.in[0] <== commit.out;
    leafH.in[1] <== birth_days;
    leafH.in[2] <== nationality;
    leafH.in[3] <== expiry;

    // membership
    component lvl[DEPTH];
    for (var i = 0; i < DEPTH; i++) {
        lvl[i] = MerkleLevel();
        lvl[i].cur <== i == 0 ? leafH.out : lvl[i - 1].out;
        lvl[i].sibling <== path_siblings[i];
        lvl[i].bit <== path_index[i];
    }
    lvl[DEPTH - 1].out === root;

    // nullifier
    component nul = PoseidonBls2();
    nul.in[0] <== secret;
    nul.in[1] <== election_id;
    nul.out === nullifier;
}

component main {public [root, nullifier, election_id, vote, min_birth_cutoff_days, required_nationality, today_days]} = EligibleVote(10, 3);
