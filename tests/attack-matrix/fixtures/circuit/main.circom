pragma circom 2.1.6;

// TEST FIXTURE ONLY. Same predicates as circuits/eligible_vote v0, with the public
// signal order the contracts expect: [root, nullifier, election_id, vote,
// min_birth_cutoff_days, required_nationality, today_days].
//
// circom orders public signals as outputs first, then public inputs in declaration
// order, so `root` is exposed as an output (copied from a private input). The v0
// circuit has nullifier first and root second; this fixture only adapts the test
// harness and leaves circuits/ untouched. No Merkle membership here: the
// contracts' behavior is what is under test, not the circuit.

include "comparators.circom";

template FixtureEligibleVote() {
    signal input secret;
    signal input birth_days;
    signal input nationality;
    signal input expiry_days;
    signal input root_in;

    signal input election_id;
    signal input vote;
    signal input min_birth_cutoff_days;
    signal input required_nationality;
    signal input today_days;

    signal output root;
    signal output nullifier;

    root <== root_in;

    component age = LessThan(32);
    age.in[0] <== birth_days;
    age.in[1] <== min_birth_cutoff_days + 1;
    age.out === 1;

    component notExpired = LessThan(32);
    notExpired.in[0] <== today_days;
    notExpired.in[1] <== expiry_days;
    notExpired.out === 1;

    nationality === required_nationality;
    vote * (vote - 1) === 0;

    // v0-style placeholder nullifier, not a hash. Deterministic per (secret, election).
    nullifier <== secret * secret + election_id;
}

component main {public [election_id, vote, min_birth_cutoff_days, required_nationality, today_days]} = FixtureEligibleVote();
