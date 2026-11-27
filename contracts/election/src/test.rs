//! Direct unit tests of the election contract. No Groth16 proofs are needed: the verifier is a mock that
//! returns a fixed answer, so these tests cover the election's own logic (window, nullifier, auth, params).
//! Real proofs against the real verifier are covered in `tests/attack-matrix`.
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{storage::Persistent as _, Address as _, Ledger, MockAuth, MockAuthInvoke},
    vec, Env, IntoVal,
};

const KEY_HASH: [u8; 32] = [0xab; 32];

#[contract]
struct AcceptVerifier;
#[contractimpl]
impl AcceptVerifier {
    pub fn verify_proof(_env: Env, _proof: Proof, _pub_signals: Vec<BytesN<32>>) -> bool {
        true
    }
    pub fn signal_count(_env: Env) -> u32 {
        SIGNAL_COUNT
    }
    pub fn vk_hash(env: Env) -> BytesN<32> {
        BytesN::from_array(&env, &KEY_HASH)
    }
}

/// A verifier pinned to a key with a different number of public signals.
#[contract]
struct SixSignalVerifier;
#[contractimpl]
impl SixSignalVerifier {
    pub fn verify_proof(_env: Env, _proof: Proof, _pub_signals: Vec<BytesN<32>>) -> bool {
        true
    }
    pub fn signal_count(_env: Env) -> u32 {
        SIGNAL_COUNT - 1
    }
    pub fn vk_hash(env: Env) -> BytesN<32> {
        BytesN::from_array(&env, &KEY_HASH)
    }
}

#[contract]
struct RejectVerifier;
#[contractimpl]
impl RejectVerifier {
    pub fn verify_proof(_env: Env, _proof: Proof, _pub_signals: Vec<BytesN<32>>) -> bool {
        false
    }
    pub fn signal_count(_env: Env) -> u32 {
        SIGNAL_COUNT
    }
    pub fn vk_hash(env: Env) -> BytesN<32> {
        BytesN::from_array(&env, &KEY_HASH)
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
                BytesN::from_array(&env, &KEY_HASH),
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

    /// Posts a root as the registrar one second before the window opens, then restores the ledger time.
    fn post_root(&self, root: &BytesN<32>) {
        let restore = self.env.ledger().timestamp();
        self.at(OPENS - 1);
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
        self.at(restore);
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
    w.at(OPENS - 1);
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

#[test]
fn set_root_is_accepted_up_to_the_last_second_before_opens_at_and_frozen_from_opens_at() {
    let w = World::new(true);
    let first = root_of(&w.env, 5);
    let late = root_of(&w.env, 6);
    let auth = |root: &BytesN<32>| {
        w.env.mock_auths(&[MockAuth {
            address: &w.registrar,
            invoke: &MockAuthInvoke {
                contract: &w.election,
                fn_name: "set_root",
                args: (root.clone(),).into_val(&w.env),
                sub_invokes: &[],
            },
        }]);
    };
    w.at(OPENS - 1);
    auth(&first);
    w.client().set_root(&first);
    assert_eq!(w.client().root_count(), 1);

    for t in [OPENS, OPENS + 1, CLOSES - 1, CLOSES, CLOSES + 1_000_000] {
        w.at(t);
        auth(&late);
        assert_eq!(
            w.client().try_set_root(&late),
            Err(Ok(ElectionError::RootsFrozen)),
            "t = {t}"
        );
    }
    assert_eq!(w.client().root_count(), 1);
    assert_eq!(w.client().current_root(), Some(first));
    assert!(!w.client().is_known_root(&late));
}

/// Registers the election and returns the host error text of the failed constructor.
fn constructor_error(
    env: &Env,
    verifier: &Address,
    expected_hash: [u8; 32],
) -> std::string::String {
    let registrar = Address::generate(env);
    let hash = BytesN::from_array(env, &expected_hash);
    let result = std::panic::catch_unwind(core::panic::AssertUnwindSafe(|| {
        env.register(
            Election,
            (
                registrar,
                verifier.clone(),
                hash,
                ELECTION_ID,
                OPENS,
                CLOSES,
                NATIONALITY,
                CUTOFF,
                2u32,
            ),
        )
    }));
    let payload = result.expect_err("the constructor must fail");
    std::format!("{:?}", payload.downcast_ref::<std::string::String>())
}

#[test]
fn constructor_requires_a_verifier_with_seven_signals() {
    let env = Env::default();
    let six = env.register(SixSignalVerifier, ());
    let msg = constructor_error(&env, &six, KEY_HASH);
    assert!(
        msg.contains("Error(Contract, #17)"),
        "expected VerifierSignalCountMismatch (17), got {msg}"
    );
    assert_eq!(ElectionError::VerifierSignalCountMismatch as u32, 17);
}

#[test]
fn constructor_requires_the_expected_vk_hash() {
    let env = Env::default();
    let verifier = env.register(AcceptVerifier, ());
    let msg = constructor_error(&env, &verifier, [0xcd; 32]);
    assert!(
        msg.contains("Error(Contract, #18)"),
        "expected VerifierKeyMismatch (18), got {msg}"
    );
    assert_eq!(ElectionError::VerifierKeyMismatch as u32, 18);
}

/// Registers an election with the given parameters; `Err` carries the host error text.
fn constructor_with_params(
    nationality: u32,
    cutoff: u32,
    choices: u32,
) -> Result<(), std::string::String> {
    let env = Env::default();
    let registrar = Address::generate(&env);
    let verifier = env.register(AcceptVerifier, ());
    let hash = BytesN::from_array(&env, &KEY_HASH);
    std::panic::catch_unwind(core::panic::AssertUnwindSafe(|| {
        env.register(
            Election,
            (
                registrar,
                verifier,
                hash,
                ELECTION_ID,
                OPENS,
                CLOSES,
                nationality,
                cutoff,
                choices,
            ),
        )
    }))
    .map(|_| ())
    .map_err(|p| std::format!("{:?}", p.downcast_ref::<std::string::String>()))
}

#[test]
fn constructor_accepts_at_most_eight_choices() {
    assert_eq!(constructor_with_params(NATIONALITY, CUTOFF, 8), Ok(()));
    let msg = constructor_with_params(NATIONALITY, CUTOFF, 9).unwrap_err();
    assert!(msg.contains("Error(Contract, #20)"), "got {msg}");
    assert_eq!(ElectionError::TooManyChoices as u32, 20);
    let msg = constructor_with_params(NATIONALITY, CUTOFF, u32::MAX).unwrap_err();
    assert!(msg.contains("Error(Contract, #20)"), "got {msg}");
}

#[test]
fn constructor_still_requires_two_choices() {
    let msg = constructor_with_params(NATIONALITY, CUTOFF, 1).unwrap_err();
    assert!(msg.contains("Error(Contract, #2)"), "got {msg}");
    assert_eq!(constructor_with_params(NATIONALITY, CUTOFF, 2), Ok(()));
}

#[test]
fn constructor_requires_nationality_below_2_pow_16() {
    assert_eq!(constructor_with_params(65_535, CUTOFF, 2), Ok(()));
    assert_eq!(constructor_with_params(0, CUTOFF, 2), Ok(()));
    let msg = constructor_with_params(65_536, CUTOFF, 2).unwrap_err();
    assert!(msg.contains("Error(Contract, #21)"), "got {msg}");
    assert_eq!(ElectionError::NationalityOutOfRange as u32, 21);
    let msg = constructor_with_params(u32::MAX, CUTOFF, 2).unwrap_err();
    assert!(msg.contains("Error(Contract, #21)"), "got {msg}");
}

#[test]
fn constructor_accepts_any_u32_cutoff() {
    // The circuit range-checks the cutoff to 32 bits, so every u32 is representable.
    assert_eq!(constructor_with_params(NATIONALITY, 0, 2), Ok(()));
    assert_eq!(constructor_with_params(NATIONALITY, u32::MAX, 2), Ok(()));
}

fn key_ttl(w: &World, key: &DataKey) -> u32 {
    w.env
        .as_contract(&w.election, || w.env.storage().persistent().get_ttl(key))
}

fn jump_days(w: &World, days: u32) {
    w.env
        .ledger()
        .with_mut(|l| l.sequence_number += days * DAY_IN_LEDGERS);
}

/// `cast_vote` must renew the root entry it reads. The root is written only before `opens_at`
/// (`set_root`), so without this a root posted more than 60 days before the last vote would
/// archive and block voting.
///
/// The SDK test environment restores an archived entry on access instead of failing, so a vote
/// after the jump cannot fail without the fix. The reproducible assertion is on `get_ttl`:
/// with the fix the root entry is back at `TTL_EXTEND_TO` after a vote, without it the value
/// keeps shrinking (20 days left after the first jump below).
#[test]
fn cast_vote_renews_the_root_ttl() {
    let w = World::new(true);
    let root = root_of(&w.env, 5);
    w.post_root(&root);
    let root_key = DataKey::KnownRoot(root.clone());
    assert_eq!(key_ttl(&w, &root_key), TTL_EXTEND_TO);

    // 40 days idle: 20 days left, below the 30 day threshold.
    jump_days(&w, 40);
    assert_eq!(key_ttl(&w, &root_key), TTL_EXTEND_TO - 40 * DAY_IN_LEDGERS);
    w.client().cast_vote(&w.proof(), &w.signals(&root, 1, 1));
    assert_eq!(key_ttl(&w, &root_key), TTL_EXTEND_TO);

    // Another 45 days: more than 60 days after the root was posted. Voting still works and
    // the entry is renewed again.
    jump_days(&w, 45);
    w.client().cast_vote(&w.proof(), &w.signals(&root, 2, 0));
    assert_eq!(key_ttl(&w, &root_key), TTL_EXTEND_TO);
    assert_eq!(w.client().tally(&1), 1);
    assert_eq!(w.client().tally(&0), 1);
    assert!(w.client().is_known_root(&root));
}

/// A rejected vote must not renew anything: only a vote that passes every check extends the root.
#[test]
fn a_rejected_vote_does_not_renew_the_root_ttl() {
    let w = World::new(false);
    let root = root_of(&w.env, 5);
    w.post_root(&root);
    let root_key = DataKey::KnownRoot(root.clone());
    jump_days(&w, 40);
    assert_eq!(
        w.client()
            .try_cast_vote(&w.proof(), &w.signals(&root, 1, 1)),
        Err(Ok(ElectionError::InvalidProof))
    );
    assert_eq!(key_ttl(&w, &root_key), TTL_EXTEND_TO - 40 * DAY_IN_LEDGERS);
}

/// The circuit proves `today_days < expiry`. A credential expiring on the ledger day must not
/// vote, which requires `today_days >= ledger_day`. Boundary: day before, day of, day after,
/// two days after.
#[test]
fn today_days_must_be_the_ledger_day_or_the_next_one() {
    let w = World::new(true);
    let root = root_of(&w.env, 5);
    w.post_root(&root);
    let ledger_day = OPENS / SECONDS_PER_DAY + DAYS_1900_TO_UNIX_EPOCH;
    let with_today = |nullifier: u64, today: u64| {
        let mut s = w.signals(&root, nullifier, 1);
        s.set(SIG_TODAY, u64_to_be32(&w.env, today));
        s
    };
    let try_with = |nullifier, today| {
        w.client()
            .try_cast_vote(&w.proof(), &with_today(nullifier, today))
    };

    assert_eq!(
        try_with(1, ledger_day - 1),
        Err(Ok(ElectionError::TodayMismatch))
    );
    assert_eq!(try_with(2, 0), Err(Ok(ElectionError::TodayMismatch)));
    assert_eq!(
        try_with(3, ledger_day + 2),
        Err(Ok(ElectionError::TodayMismatch))
    );
    assert_eq!(w.client().tally(&1), 0);
    assert_eq!(try_with(4, ledger_day), Ok(Ok(())));
    assert_eq!(try_with(5, ledger_day + TODAY_TOLERANCE_DAYS), Ok(Ok(())));
    assert_eq!(w.client().tally(&1), 2);
}
