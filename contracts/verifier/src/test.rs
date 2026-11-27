#![cfg(test)]
extern crate std;

#[path = "../../../tests/attack-matrix/src/support.rs"]
mod support;

use soroban_sdk::{Env, Vec};
use support as fx;

use crate::{
    Groth16Verifier, Groth16VerifierClient, Proof, VerificationKey, VerifierError, FR_MODULUS_BE,
};

const VK: &str = include_str!("../../../tests/attack-matrix/fixtures/vk.json");
const PROOF: &str = include_str!("../../../tests/attack-matrix/fixtures/valid1.proof.json");
const PUBLIC: &str = include_str!("../../../tests/attack-matrix/fixtures/valid1.public.json");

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

fn proof_struct(env: &Env) -> Proof {
    let p = fx::proof(env, &fx::json(PROOF));
    Proof {
        a: p.a,
        b: p.b,
        c: p.c,
    }
}

fn deploy(env: &Env) -> Groth16VerifierClient<'_> {
    let id = env.register(Groth16Verifier {}, (vk_struct(env, VK),));
    Groth16VerifierClient::new(env, &id)
}

#[test]
fn modulus_constant_matches_the_curve() {
    use ark_ff::{BigInteger, PrimeField};
    let r = ark_bls12_381::Fr::MODULUS.to_bytes_be();
    assert_eq!(r.as_slice(), FR_MODULUS_BE.as_slice());
}

#[test]
fn accepts_a_valid_proof_against_the_pinned_key() {
    let env = Env::default();
    let client = deploy(&env);
    let sigs = fx::to_vec(&env, &fx::signals(&fx::json(PUBLIC)));
    assert_eq!(client.signal_count(), 7);
    assert!(client.verify_proof(&proof_struct(&env), &sigs));
}

#[test]
fn returns_false_for_a_tampered_signal() {
    let env = Env::default();
    let client = deploy(&env);
    let mut s = fx::signals(&fx::json(PUBLIC));
    s[3][31] ^= 1; // flip the vote
    assert!(!client.verify_proof(&proof_struct(&env), &fx::to_vec(&env, &s)));
}

#[test]
fn rejects_a_non_canonical_alias_of_a_valid_signal() {
    let env = Env::default();
    let client = deploy(&env);
    let mut s = fx::signals(&fx::json(PUBLIC));
    s[1] = fx::plus_r(&s[1]);
    assert_eq!(
        client.try_verify_proof(&proof_struct(&env), &fx::to_vec(&env, &s)),
        Err(Ok(VerifierError::NonCanonicalSignal))
    );
}

#[test]
fn rejects_the_modulus_and_treats_r_minus_one_as_canonical() {
    let env = Env::default();
    let client = deploy(&env);
    let mut s = fx::signals(&fx::json(PUBLIC));
    s[6] = FR_MODULUS_BE;
    assert_eq!(
        client.try_verify_proof(&proof_struct(&env), &fx::to_vec(&env, &s)),
        Err(Ok(VerifierError::NonCanonicalSignal))
    );
    // r - 1 is canonical: it is not rejected by the range check (the pairing check fails instead).
    s[6] = FR_MODULUS_BE;
    s[6][31] = 0;
    assert_eq!(
        client.try_verify_proof(&proof_struct(&env), &fx::to_vec(&env, &s)),
        Ok(Ok(false))
    );
}

#[test]
fn rejects_wrong_signal_count() {
    let env = Env::default();
    let client = deploy(&env);
    let mut s = fx::signals(&fx::json(PUBLIC)).to_vec();
    s.pop();
    assert_eq!(
        client.try_verify_proof(&proof_struct(&env), &fx::to_vec(&env, &s)),
        Err(Ok(VerifierError::BadSignalCount))
    );
}

#[test]
fn rejects_an_empty_ic_at_construction() {
    let env = Env::default();
    let mut vk = vk_struct(&env, VK);
    vk.ic = Vec::new(&env);
    // A constructor error aborts registration (the test host panics on it).
    let result = std::panic::catch_unwind(core::panic::AssertUnwindSafe(|| {
        env.register(Groth16Verifier {}, (vk,))
    }));
    assert!(result.is_err());
}

#[test]
fn vk_hash_is_stable_and_depends_on_the_key() {
    let env = Env::default();
    let a = deploy(&env);
    let b = deploy(&env);
    assert_eq!(a.vk_hash(), b.vk_hash());

    let other = env.register(
        Groth16Verifier {},
        (vk_struct(
            &env,
            include_str!("../../../tests/attack-matrix/fixtures/attacker.vk.json"),
        ),),
    );
    assert_ne!(
        Groth16VerifierClient::new(&env, &other).vk_hash(),
        a.vk_hash()
    );
}

/// Known vector shared with `tests/web/vk.test.ts`: the SHA-256 that `scripts/vk.ts` computes from
/// the snarkjs JSON of the fixture key must equal what the contract reports for the same key.
#[test]
fn vk_hash_matches_the_known_vector_computed_off_chain() {
    let env = Env::default();
    let expected = "768fd658c66a7d7dedbeec9ee92e2661efaffc43cab387fedd18b2dabc69ec62";
    let got = deploy(&env).vk_hash().to_array();
    let hex: std::string::String = got.iter().map(|b| std::format!("{b:02x}")).collect();
    assert_eq!(hex, expected);
}
