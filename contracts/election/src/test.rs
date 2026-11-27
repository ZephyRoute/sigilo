//! Direct unit tests of the election contract. No Groth16 proofs are needed: the verifier is a mock that
//! returns a fixed answer, so these tests cover the election's own logic (window, nullifier, auth, params).
//! Real proofs against the real verifier are covered in `tests/attack-matrix`.
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    vec, Env, IntoVal,
};

#[contract]
struct AcceptVerifier;
#[contractimpl]
impl AcceptVerifier {
    pub fn verify_proof(_env: Env, _proof: Proof, _pub_signals: Vec<BytesN<32>>) -> bool {
        true
    }
}

#[contract]
struct RejectVerifier;
#[contractimpl]
impl RejectVerifier {
    pub fn verify_proof(_env: Env, _proof: Proof, _pub_signals: Vec<BytesN<32>>) -> bool {
        false
    }
}

const OPENS: u64 = 1_000_000;
const CLOSES: u64 = 1_100_000;
const ELECTION_ID: u64 = 7;
const NATIONALITY: u32 = 76;
const CUTOFF: u32 = 39_776;

struct World {
    env: Env,
    registrar: Address,
    election: Address,
}

impl World {
    fn new(accept: bool) -> Self {
        let env = Env::default();
        env.ledger().set_timestamp(OPENS);
        let registrar = Address::generate(&env);
        let verifier = if accept {
            env.register(AcceptVerifier, ())
        } else {
            env.register(RejectVerifier, ())
        };
        let election = env.register(
            Election,
            (
                registrar.clone(),
                verifier,
                ELECTION_ID,
                OPENS,
                CLOSES,
                NATIONALITY,
                CUTOFF,
                2u32,
            ),
        );
        World {
            env,
            registrar,
            election,
        }
    }

    fn client(&self) -> ElectionClient<'_> {
        ElectionClient::new(&self.env, &self.election)
    }

    fn post_root(&self, root: &BytesN<32>) {
        self.env.mock_auths(&[MockAuth {
            address: &self.registrar,
            invoke: &MockAuthInvoke {
                contract: &self.election,
                fn_name: "set_root",
                args: (root.clone(),).into_val(&self.env),
                sub_invokes: &[],
            },
        }]);
        self.client().set_root(root);
    }

    fn at(&self, timestamp: u64) {
        self.env.ledger().set_timestamp(timestamp);
    }

    fn proof(&self) -> Proof {
        Proof {
            a: G1Affine::from_array(&self.env, &[0u8; 96]),
            b: G2Affine::from_array(&self.env, &[0u8; 192]),
            c: G1Affine::from_array(&self.env, &[0u8; 96]),
        }
    }

    /// Public signals consistent with the election parameters and the current ledger day.
    fn signals(&self, root: &BytesN<32>, nullifier: u64, vote: u64) -> Vec<BytesN<32>> {
        let env = &self.env;
        let today = env.ledger().timestamp() / SECONDS_PER_DAY + DAYS_1900_TO_UNIX_EPOCH;
        vec![
            env,
            root.clone(),
            u64_to_be32(env, nullifier),
            u64_to_be32(env, ELECTION_ID),
            u64_to_be32(env, vote),
            u64_to_be32(env, CUTOFF.into()),
            u64_to_be32(env, NATIONALITY.into()),
            u64_to_be32(env, today),
        ]
    }
}

fn root_of(env: &Env, n: u64) -> BytesN<32> {
    u64_to_be32(env, n)
}

#[test]
fn params_getter_returns_the_constructor_values() {
    let w = World::new(true);
    let p = w.client().params();
    assert_eq!(p.registrar, w.registrar);
    assert_eq!(p.election_id, ELECTION_ID);
    assert_eq!(p.opens_at, OPENS);
    assert_eq!(p.closes_at, CLOSES);
    assert_eq!(p.required_nationality, NATIONALITY);
    assert_eq!(p.min_birth_cutoff_days, CUTOFF);
    assert_eq!(p.choices, 2);
    assert_eq!(w.client().root_count(), 0);
    assert_eq!(w.client().current_root(), None);
}

#[test]
fn voting_window_is_open_at_opens_at_and_closed_at_closes_at() {
    let w = World::new(true);
    let root = root_of(&w.env, 5);
    w.post_root(&root);
    // Empty signals: any error other than the window ones proves the window check passed.
    let empty: Vec<BytesN<32>> = Vec::new(&w.env);
    let try_vote = |w: &World| w.client().try_cast_vote(&w.proof(), &empty);

    w.at(OPENS - 1);
    assert_eq!(try_vote(&w), Err(Ok(ElectionError::VotingNotOpen)));
    w.at(OPENS);
    assert_eq!(try_vote(&w), Err(Ok(ElectionError::BadSignalCount)));
    w.at(CLOSES - 1);
    assert_eq!(try_vote(&w), Err(Ok(ElectionError::BadSignalCount)));
    w.at(CLOSES);
    assert_eq!(try_vote(&w), Err(Ok(ElectionError::VotingClosed)));
    w.at(CLOSES + 1);
    assert_eq!(try_vote(&w), Err(Ok(ElectionError::VotingClosed)));
}

#[test]
fn a_nullifier_is_recorded_once_and_the_replay_changes_nothing() {
    let w = World::new(true);
    let root = root_of(&w.env, 5);
    w.post_root(&root);
    let sigs = w.signals(&root, 1234, 1);
    let nullifier = sigs.get(SIG_NULLIFIER).unwrap();
    assert!(!w.client().nullifier_used(&nullifier));

    w.client().cast_vote(&w.proof(), &sigs);
    assert!(w.client().nullifier_used(&nullifier));
    assert_eq!(w.client().tally(&1), 1);

    // Same nullifier again, even for the other choice: rejected, tally unchanged.
    let replay = w.signals(&root, 1234, 0);
    assert_eq!(
        w.client().try_cast_vote(&w.proof(), &replay),
        Err(Ok(ElectionError::NullifierUsed))
    );
    assert_eq!(w.client().tally(&1), 1);
    assert_eq!(w.client().tally(&0), 0);

    // A different nullifier is a different voter.
    w.client().cast_vote(&w.proof(), &w.signals(&root, 99, 0));
    assert_eq!(w.client().tally(&0), 1);
}

#[test]
fn a_rejected_proof_leaves_no_nullifier_and_no_tally() {
    let w = World::new(false);
    let root = root_of(&w.env, 5);
    w.post_root(&root);
    let sigs = w.signals(&root, 1234, 1);
    assert_eq!(
        w.client().try_cast_vote(&w.proof(), &sigs),
        Err(Ok(ElectionError::InvalidProof))
    );
    assert!(!w.client().nullifier_used(&sigs.get(SIG_NULLIFIER).unwrap()));
    assert_eq!(w.client().tally(&1), 0);
}

#[test]
fn set_root_needs_the_registrar_signature_and_a_canonical_root() {
    let w = World::new(true);
    let root = root_of(&w.env, 5);
    // No authorization at all.
    assert!(w.client().try_set_root(&root).is_err());
    // Authorized by someone else.
    let other = Address::generate(&w.env);
    w.env.mock_auths(&[MockAuth {
        address: &other,
        invoke: &MockAuthInvoke {
            contract: &w.election,
            fn_name: "set_root",
            args: (root.clone(),).into_val(&w.env),
            sub_invokes: &[],
        },
    }]);
    assert!(w.client().try_set_root(&root).is_err());
    assert_eq!(w.client().root_count(), 0);

    // The registrar succeeds and the root becomes current and known.
    w.post_root(&root);
    assert_eq!(w.client().root_count(), 1);
    assert_eq!(w.client().current_root(), Some(root.clone()));
    assert!(w.client().is_known_root(&root));

    // A value at or above the field order is refused even with the right signature.
    let bad = BytesN::from_array(&w.env, &FR_MODULUS_BE);
    w.env.mock_auths(&[MockAuth {
        address: &w.registrar,
        invoke: &MockAuthInvoke {
            contract: &w.election,
            fn_name: "set_root",
            args: (bad.clone(),).into_val(&w.env),
            sub_invokes: &[],
        },
    }]);
    assert_eq!(
        w.client().try_set_root(&bad),
        Err(Ok(ElectionError::NonCanonicalRoot))
    );
    assert_eq!(w.client().root_count(), 1);
}
