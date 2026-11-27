//! Attack matrix: every case runs a real proof (or a mutation of one) through the
//! deployed hardened verifier and election contracts and asserts the exact error.
extern crate std;

use crate::support as fx;
use election::{Election, ElectionClient, ElectionError, Proof as ElProof};
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
    Address, BytesN, Env, IntoVal, Vec,
};
use verifier::{Groth16Verifier, Groth16VerifierClient, VerificationKey};

const VK: &str = include_str!("../fixtures/vk.json");
const ATTACKER_VK: &str = include_str!("../fixtures/attacker.vk.json");
const PROOF1: &str = include_str!("../fixtures/valid1.proof.json");
const PUBLIC1: &str = include_str!("../fixtures/valid1.public.json");
const PROOF2: &str = include_str!("../fixtures/valid2.proof.json");
const PUBLIC2: &str = include_str!("../fixtures/valid2.public.json");
const ATTACKER_PROOF: &str = include_str!("../fixtures/attacker.proof.json");

const ELECTION_ID: u64 = 7;
const TODAY_DAYS: u64 = 46_000;
const NOON: u64 = (TODAY_DAYS - election::DAYS_1900_TO_UNIX_EPOCH) * 86_400 + 43_200;
const OPENS: u64 = NOON - 3_600;
const CLOSES: u64 = NOON + 3_600;

struct World {
    env: Env,
    registrar: Address,
    verifier: Address,
    election: Address,
}

fn vk_struct(env: &Env, json: &str) -> VerificationKey {
    let p = fx::vk(env, &fx::json(json));
    VerificationKey {
        alpha: p.alpha,
        beta: p.beta,
        gamma: p.gamma,
        delta: p.delta,
        ic: Vec::from_slice(env, &p.ic),
    }
}

fn el_proof(env: &Env, json: &str) -> ElProof {
    let p = fx::proof(env, &fx::json(json));
    ElProof {
        a: p.a,
        b: p.b,
        c: p.c,
    }
}

/// Election pinned to `verifier` and to the `vk_hash()` that verifier reports.
fn deploy_election(env: &Env, registrar: &Address, verifier: &Address, id: u64) -> Address {
    let hash = Groth16VerifierClient::new(env, verifier).vk_hash();
    deploy_election_expecting(env, registrar, verifier, hash, id)
}

fn deploy_election_expecting(
    env: &Env,
    registrar: &Address,
    verifier: &Address,
    expected_vk_hash: BytesN<32>,
    id: u64,
) -> Address {
    env.register(
        Election {},
        (
            registrar.clone(),
            verifier.clone(),
            expected_vk_hash,
            id,
            OPENS,
            CLOSES,
            76u32,
            33_000u32,
            2u32,
        ),
    )
}

fn world_with_vk(vk_json: &str) -> World {
    let env = Env::default();
    env.ledger().set_timestamp(NOON);
    let registrar = Address::generate(&env);
    let verifier = env.register(Groth16Verifier {}, (vk_struct(&env, vk_json),));
    let election = deploy_election(&env, &registrar, &verifier, ELECTION_ID);
    World {
        env,
        registrar,
        verifier,
        election,
    }
}

/// Roots are accepted only before `opens_at`; voting happens at `NOON`, inside the window.
fn pre_open(env: &Env) {
    env.ledger().set_timestamp(OPENS - 1);
}
fn during_voting(env: &Env) {
    env.ledger().set_timestamp(NOON);
}

/// World with the real key and the fixture root registered before the window opened.
fn world() -> World {
    let w = world_with_vk(VK);
    w.env.mock_all_auths();
    pre_open(&w.env);
    w.client().set_root(&BytesN::from_array(
        &w.env,
        &fx::signals(&fx::json(PUBLIC1))[0],
    ));
    during_voting(&w.env);
    w
}

impl World {
    fn client(&self) -> ElectionClient<'_> {
        ElectionClient::new(&self.env, &self.election)
    }
    fn vote(
        &self,
        proof_json: &str,
        sigs: &[[u8; 32]],
    ) -> Result<(), Result<ElectionError, soroban_sdk::InvokeError>> {
        match self.client().try_cast_vote(
            &el_proof(&self.env, proof_json),
            &fx::to_vec(&self.env, sigs),
        ) {
            Ok(Ok(())) => Ok(()),
            Ok(Err(e)) => panic!("unexpected conversion error {e:?}"),
            Err(e) => Err(e),
        }
    }
    fn assert_untouched(&self, nullifier: &[u8; 32]) {
        let c = self.client();
        assert!(!c.nullifier_used(&BytesN::from_array(&self.env, nullifier)));
        assert_eq!(c.tally(&0) + c.tally(&1), 0);
    }
}

fn s1() -> [[u8; 32]; 7] {
    fx::signals(&fx::json(PUBLIC1))
}

fn be(v: u64) -> [u8; 32] {
    let mut o = [0u8; 32];
    o[24..].copy_from_slice(&v.to_be_bytes());
    o
}

// ---- positive ------------------------------------------------------------------

#[test]
fn valid_proof_is_accepted_and_recorded() {
    let w = world();
    let s = s1();
    assert_eq!(w.vote(PROOF1, &s), Ok(()));
    let c = w.client();
    assert!(c.nullifier_used(&BytesN::from_array(&w.env, &s[1])));
    assert_eq!((c.tally(&0), c.tally(&1)), (0, 1));
}

#[test]
fn two_distinct_voters_both_count() {
    let w = world();
    assert_eq!(w.vote(PROOF1, &s1()), Ok(()));
    assert_eq!(w.vote(PROOF2, &fx::signals(&fx::json(PUBLIC2))), Ok(()));
    assert_eq!((w.client().tally(&0), w.client().tally(&1)), (1, 1));
}

#[test]
fn set_root_and_vote_emit_events() {
    let w = world_with_vk(VK);
    w.env.mock_all_auths();
    let s = s1();
    pre_open(&w.env);
    w.client().set_root(&BytesN::from_array(&w.env, &s[0]));
    during_voting(&w.env);
    let ev = w.env.events().all().filter_by_contract(&w.election);
    assert_eq!(ev.events().len(), 1);
    assert!(std::format!("{:?}", ev.events()[0]).contains("root_set"));

    assert_eq!(w.vote(PROOF1, &s), Ok(()));
    let ev = w.env.events().all().filter_by_contract(&w.election);
    assert_eq!(ev.events().len(), 1);
    assert!(std::format!("{:?}", ev.events()[0]).contains("vote_cast"));
}

#[test]
fn root_history_keeps_old_roots_valid() {
    let w = world();
    let c = w.client();
    let newer = BytesN::from_array(&w.env, &be(99));
    pre_open(&w.env);
    c.set_root(&newer);
    during_voting(&w.env);
    assert_eq!(c.root_count(), 2);
    assert_eq!(c.current_root(), Some(newer));
    // The proof was made against the first root, which is still known.
    assert_eq!(w.vote(PROOF1, &s1()), Ok(()));
}

// ---- proof and signal tampering -----------------------------------------------

#[test]
fn garbled_proof_points_are_rejected_with_an_error() {
    let w = world();
    let s = s1();
    // a and c swapped: both are valid G1 points, the pairing equation fails.
    let good = el_proof(&w.env, PROOF1);
    let swapped = ElProof {
        a: good.c.clone(),
        b: good.b.clone(),
        c: good.a.clone(),
    };
    assert_eq!(
        w.client().try_cast_vote(&swapped, &fx::to_vec(&w.env, &s)),
        Err(Ok(ElectionError::InvalidProof))
    );
    // Bytes that are not a curve point: the verifier call fails and is reported as such.
    let junk = ElProof {
        a: soroban_sdk::crypto::bls12_381::Bls12381G1Affine::from_array(&w.env, &[0x11; 96]),
        b: good.b.clone(),
        c: good.c.clone(),
    };
    assert_eq!(
        w.client().try_cast_vote(&junk, &fx::to_vec(&w.env, &s)),
        Err(Ok(ElectionError::VerifierFailed))
    );
    w.assert_untouched(&s[1]);
}

#[test]
fn tampered_signals_fail_the_proof_and_record_nothing() {
    let w = world();
    let c = w.client();
    // Register the tampered root so the election-level checks pass and the
    // proof itself is what rejects it.
    pre_open(&w.env);
    c.set_root(&BytesN::from_array(&w.env, &be(5)));
    during_voting(&w.env);
    let base = s1();
    let cases: [(usize, [u8; 32]); 4] = [
        (0, be(5)),              // root
        (1, be(31337)),          // nullifier
        (3, be(0)),              // vote 1 -> 0 (a valid choice)
        (6, be(TODAY_DAYS + 1)), // today, inside the one-day tolerance
    ];
    for (i, v) in cases {
        let mut s = base;
        s[i] = v;
        assert_eq!(
            w.vote(PROOF1, &s),
            Err(Ok(ElectionError::InvalidProof)),
            "signal {i}"
        );
        w.assert_untouched(&s[1]);
    }
}

#[test]
fn signals_that_disagree_with_the_election_fail_before_the_proof() {
    let w = world();
    let base = s1();
    let cases: [(usize, [u8; 32], ElectionError); 6] = [
        (0, be(5), ElectionError::UnknownRoot),
        (2, be(8), ElectionError::ElectionIdMismatch),
        (3, be(2), ElectionError::InvalidChoice),
        (4, be(33_001), ElectionError::CutoffMismatch),
        (5, be(55), ElectionError::NationalityMismatch),
        (6, be(TODAY_DAYS + 5), ElectionError::TodayMismatch),
    ];
    for (i, v, e) in cases {
        let mut s = base;
        s[i] = v;
        assert_eq!(w.vote(PROOF1, &s), Err(Ok(e)), "signal {i}");
    }
    let mut s = base;
    s[3] = [0u8; 32]; // vote wider than 64 bits is also an invalid choice
    s[3][0] = 1;
    assert_eq!(w.vote(PROOF1, &s), Err(Ok(ElectionError::InvalidChoice)));
    assert_eq!(
        w.vote(PROOF1, &base[..6]),
        Err(Ok(ElectionError::BadSignalCount))
    );
    w.assert_untouched(&base[1]);
}

#[test]
fn a_proof_for_one_election_does_not_replay_in_another() {
    let w = world();
    let other = deploy_election(&w.env, &w.registrar, &w.verifier, 8);
    let oc = ElectionClient::new(&w.env, &other);
    pre_open(&w.env);
    oc.set_root(&BytesN::from_array(&w.env, &s1()[0]));
    during_voting(&w.env);
    let mut s = s1();
    s[2] = be(8); // pass the id check of election 8; the proof was made for 7
    assert_eq!(
        oc.try_cast_vote(&el_proof(&w.env, PROOF1), &fx::to_vec(&w.env, &s)),
        Err(Ok(ElectionError::InvalidProof))
    );
}

// ---- double voting and the non-canonical alias --------------------------------

#[test]
fn nullifier_reuse_is_rejected() {
    let w = world();
    let s = s1();
    assert_eq!(w.vote(PROOF1, &s), Ok(()));
    assert_eq!(w.vote(PROOF1, &s), Err(Ok(ElectionError::NullifierUsed)));
    assert_eq!((w.client().tally(&0), w.client().tally(&1)), (0, 1));
}

#[test]
fn non_canonical_nullifier_alias_cannot_bypass_the_double_vote_check() {
    let w = world();
    let s = s1();
    assert_eq!(w.vote(PROOF1, &s), Ok(()));
    let mut alias = s;
    alias[1] = fx::plus_r(&s[1]);
    assert_eq!(
        w.vote(PROOF1, &alias),
        Err(Ok(ElectionError::NonCanonicalSignal))
    );
    assert_eq!((w.client().tally(&0), w.client().tally(&1)), (0, 1));
}

#[test]
fn every_signal_position_is_range_checked() {
    let w = world();
    for i in 0..7 {
        let mut s = s1();
        s[i] = fx::plus_r(&s[i]);
        assert_eq!(
            w.vote(PROOF1, &s),
            Err(Ok(ElectionError::NonCanonicalSignal)),
            "signal {i}"
        );
    }
    let mut s = s1();
    s[2] = [0xff; 32];
    assert_eq!(
        w.vote(PROOF1, &s),
        Err(Ok(ElectionError::NonCanonicalSignal))
    );
}

#[test]
fn negative_control_template_verifier_accepts_the_alias() {
    // The unmodified Caatinga template reduces signals mod r: the alias n + r verifies
    // exactly like n, and as a different byte string it would be a different nullifier key.
    use soroban_sdk::crypto::bls12_381::Bls12381Fr as Fr;
    use template_verifier::{
        Groth16Verifier as Template, Groth16VerifierClient as TemplateClient, Proof,
        VerificationKey,
    };
    let env = Env::default();
    let admin = Address::generate(&env);
    let client = TemplateClient::new(&env, &env.register(Template {}, (admin,)));
    let p = fx::vk(&env, &fx::json(VK));
    let vk = VerificationKey {
        alpha: p.alpha,
        beta: p.beta,
        gamma: p.gamma,
        delta: p.delta,
        ic: Vec::from_slice(&env, &p.ic),
    };
    let pr = fx::proof(&env, &fx::json(PROOF1));
    let proof = Proof {
        a: pr.a,
        b: pr.b,
        c: pr.c,
    };
    let fr = |s: &[[u8; 32]; 7]| -> Vec<Fr> {
        let mut v = Vec::new(&env);
        for x in s {
            v.push_back(Fr::from_bytes(BytesN::from_array(&env, x)));
        }
        v
    };
    let honest = s1();
    let mut alias = honest;
    alias[1] = fx::plus_r(&honest[1]);
    assert_ne!(honest[1], alias[1]);
    assert!(client.verify_proof(&vk, &proof, &fr(&honest)));
    assert!(
        client.verify_proof(&vk, &proof, &fr(&alias)),
        "template accepts n + r"
    );
}

// ---- verification key ---------------------------------------------------------

#[test]
fn wrong_vk_proof_is_rejected_by_the_pinned_verifier() {
    let w = world();
    let s = s1();
    assert_eq!(
        w.vote(ATTACKER_PROOF, &s),
        Err(Ok(ElectionError::InvalidProof))
    );
    w.assert_untouched(&s[1]);
    // The verifier alone also says false, not an error and not true.
    let v = Groth16VerifierClient::new(&w.env, &w.verifier);
    let pr = fx::proof(&w.env, &fx::json(ATTACKER_PROOF));
    let proof = verifier::Proof {
        a: pr.a,
        b: pr.b,
        c: pr.c,
    };
    assert!(!v.verify_proof(&proof, &fx::to_vec(&w.env, &s)));
}

#[test]
fn negative_control_template_accepts_a_proof_under_an_attacker_supplied_vk() {
    use soroban_sdk::crypto::bls12_381::Bls12381Fr as Fr;
    use template_verifier::{
        Groth16Verifier as Template, Groth16VerifierClient as TemplateClient, Proof,
        VerificationKey,
    };
    let env = Env::default();
    let client = TemplateClient::new(&env, &env.register(Template {}, (Address::generate(&env),)));
    let p = fx::vk(&env, &fx::json(ATTACKER_VK));
    let vk = VerificationKey {
        alpha: p.alpha,
        beta: p.beta,
        gamma: p.gamma,
        delta: p.delta,
        ic: Vec::from_slice(&env, &p.ic),
    };
    let pr = fx::proof(&env, &fx::json(ATTACKER_PROOF));
    let proof = Proof {
        a: pr.a,
        b: pr.b,
        c: pr.c,
    };
    let mut sigs = Vec::new(&env);
    for x in s1() {
        sigs.push_back(Fr::from_bytes(BytesN::from_array(&env, &x)));
    }
    assert!(
        client.verify_proof(&vk, &proof, &sigs),
        "template trusts the caller's key"
    );
}

#[test]
fn the_pinned_key_is_identifiable_on_chain() {
    let w = world();
    let real = Groth16VerifierClient::new(&w.env, &w.verifier).vk_hash();
    let other = w
        .env
        .register(Groth16Verifier {}, (vk_struct(&w.env, ATTACKER_VK),));
    assert_ne!(real, Groth16VerifierClient::new(&w.env, &other).vk_hash());
}

// ---- access control and window ------------------------------------------------

#[test]
fn set_root_requires_the_registrar() {
    let w = world_with_vk(VK);
    let attacker = Address::generate(&w.env);
    let root = BytesN::from_array(&w.env, &be(5));
    // Unsigned.
    assert!(w.client().try_set_root(&root).is_err());
    // Signed by someone else.
    w.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &w.election,
            fn_name: "set_root",
            args: (root.clone(),).into_val(&w.env),
            sub_invokes: &[],
        },
    }]);
    let err = w.client().try_set_root(&root).unwrap_err();
    assert_eq!(
        err,
        Err(soroban_sdk::InvokeError::Abort),
        "auth failure is a host error, not a contract error"
    );
    assert_eq!(w.client().root_count(), 0);
    // The registrar can, before the window opens.
    pre_open(&w.env);
    w.env.mock_auths(&[MockAuth {
        address: &w.registrar,
        invoke: &MockAuthInvoke {
            contract: &w.election,
            fn_name: "set_root",
            args: (root.clone(),).into_val(&w.env),
            sub_invokes: &[],
        },
    }]);
    w.client().set_root(&root);
    assert_eq!(w.client().root_count(), 1);
}

#[test]
fn set_root_rejects_a_non_canonical_root() {
    let w = world_with_vk(VK);
    w.env.mock_all_auths();
    pre_open(&w.env);
    assert_eq!(
        w.client()
            .try_set_root(&BytesN::from_array(&w.env, &fx::FR_R_BE)),
        Err(Ok(ElectionError::NonCanonicalRoot))
    );
}

#[test]
fn votes_outside_the_window_are_rejected() {
    let w = world();
    let s = s1();
    w.env.ledger().set_timestamp(OPENS - 1);
    assert_eq!(w.vote(PROOF1, &s), Err(Ok(ElectionError::VotingNotOpen)));
    w.env.ledger().set_timestamp(CLOSES);
    assert_eq!(w.vote(PROOF1, &s), Err(Ok(ElectionError::VotingClosed)));
    w.assert_untouched(&s[1]);
    w.env.ledger().set_timestamp(OPENS);
    assert_eq!(w.vote(PROOF1, &s), Ok(()));
}

#[test]
fn the_date_signal_follows_ledger_time() {
    let w = world();
    let s = s1();
    // Ledger moves two days ahead (window widened by deploying a fresh election): the proven
    // today_days is now stale.
    let env = &w.env;
    let late = NOON + 2 * 86_400;
    let long = env.register(
        Election {},
        (
            w.registrar.clone(),
            w.verifier.clone(),
            Groth16VerifierClient::new(env, &w.verifier).vk_hash(),
            ELECTION_ID,
            OPENS,
            late + 10,
            76u32,
            33_000u32,
            2u32,
        ),
    );
    let lc = ElectionClient::new(env, &long);
    pre_open(env);
    lc.set_root(&BytesN::from_array(env, &s[0]));
    env.ledger().set_timestamp(late);
    assert_eq!(
        lc.try_cast_vote(&el_proof(env, PROOF1), &fx::to_vec(env, &s)),
        Err(Ok(ElectionError::TodayMismatch))
    );
    // A proof dated before the ledger day is stale even by one day: the circuit proves
    // `today_days < expiry`, so an earlier date would let a credential expiring today vote.
    env.ledger().set_timestamp(NOON + 86_400);
    assert_eq!(
        lc.try_cast_vote(&el_proof(env, PROOF1), &fx::to_vec(env, &s)),
        Err(Ok(ElectionError::TodayMismatch))
    );
    // Same ledger day as the proven date: accepted.
    env.ledger().set_timestamp(NOON);
    assert_eq!(
        lc.try_cast_vote(&el_proof(env, PROOF1), &fx::to_vec(env, &s)),
        Ok(Ok(()))
    );
}

#[test]
fn constructor_rejects_bad_parameters() {
    let env = Env::default();
    let a = Address::generate(&env);
    let hash = BytesN::from_array(&env, &[0u8; 32]);
    for (o, c, ch) in [(10u64, 10u64, 2u32), (11, 10, 2), (10, 20, 1)] {
        let r = std::panic::catch_unwind(core::panic::AssertUnwindSafe(|| {
            env.register(
                Election {},
                (
                    a.clone(),
                    a.clone(),
                    hash.clone(),
                    1u64,
                    o,
                    c,
                    76u32,
                    1u32,
                    ch,
                ),
            )
        }));
        assert!(r.is_err(), "({o},{c},{ch})");
    }
}

// ---- constructor pins the verifier --------------------------------------------

/// Deploys an election and returns the host error text of the failed constructor.
fn deploy_failure(
    env: &Env,
    registrar: &Address,
    verifier: &Address,
    expected_vk_hash: BytesN<32>,
) -> std::string::String {
    let r = std::panic::catch_unwind(core::panic::AssertUnwindSafe(|| {
        deploy_election_expecting(env, registrar, verifier, expected_vk_hash, ELECTION_ID)
    }));
    let payload = r.expect_err("the constructor must fail");
    std::format!("{:?}", payload.downcast_ref::<std::string::String>())
}

#[test]
fn election_deploys_against_the_verifier_whose_hash_it_expects() {
    let w = world_with_vk(VK);
    let expected = Groth16VerifierClient::new(&w.env, &w.verifier).vk_hash();
    let id = deploy_election_expecting(&w.env, &w.registrar, &w.verifier, expected, 9);
    assert_eq!(ElectionClient::new(&w.env, &id).params().election_id, 9);
}

#[test]
fn election_refuses_a_verifier_with_the_wrong_key() {
    let w = world_with_vk(VK);
    let real_hash = Groth16VerifierClient::new(&w.env, &w.verifier).vk_hash();
    // Same shape (7 signals), different key: another setup of the same circuit, or an attacker's.
    let attacker = w
        .env
        .register(Groth16Verifier {}, (vk_struct(&w.env, ATTACKER_VK),));
    let msg = deploy_failure(&w.env, &w.registrar, &attacker, real_hash);
    assert!(
        msg.contains("Error(Contract, #18)"),
        "expected VerifierKeyMismatch (18), got {msg}"
    );
    assert_eq!(ElectionError::VerifierKeyMismatch as u32, 18);
}

#[test]
fn election_refuses_a_verifier_with_the_wrong_signal_count() {
    let w = world_with_vk(VK);
    let hash = Groth16VerifierClient::new(&w.env, &w.verifier).vk_hash();
    for ic_len in [7usize, 9] {
        // ic has n + 1 entries: 7 entries is 6 signals, 9 entries is 8 signals.
        let mut vk = vk_struct(&w.env, VK);
        let first = vk.ic.get(0).unwrap();
        while (vk.ic.len() as usize) < ic_len {
            vk.ic.push_back(first.clone());
        }
        while (vk.ic.len() as usize) > ic_len {
            vk.ic.pop_back();
        }
        let verifier = w.env.register(Groth16Verifier {}, (vk,));
        assert_eq!(
            Groth16VerifierClient::new(&w.env, &verifier).signal_count() as usize,
            ic_len - 1
        );
        let msg = deploy_failure(&w.env, &w.registrar, &verifier, hash.clone());
        assert!(
            msg.contains("Error(Contract, #17)"),
            "ic_len {ic_len}: expected VerifierSignalCountMismatch (17), got {msg}"
        );
    }
    assert_eq!(ElectionError::VerifierSignalCountMismatch as u32, 17);
}

// ---- root governance ----------------------------------------------------------

#[test]
fn roots_are_frozen_once_voting_opens() {
    let w = world();
    let late = BytesN::from_array(&w.env, &be(1234));
    for t in [OPENS, NOON, CLOSES - 1, CLOSES, CLOSES + 86_400] {
        w.env.ledger().set_timestamp(t);
        assert_eq!(
            w.client().try_set_root(&late),
            Err(Ok(ElectionError::RootsFrozen)),
            "t = {t}"
        );
    }
    assert_eq!(w.client().root_count(), 1);
    assert!(!w.client().is_known_root(&late));
    // The last second before the window is still open for roots.
    pre_open(&w.env);
    w.client().set_root(&late);
    assert_eq!(w.client().root_count(), 2);
    // Voting with the first root is unaffected.
    during_voting(&w.env);
    assert_eq!(w.vote(PROOF1, &s1()), Ok(()));
}
