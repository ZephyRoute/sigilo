//! Hardened Groth16 verifier over BLS12-381 for the `eligible_vote` circuit.
//!
//! Differences from the Caatinga `zk-starter` template:
//!
//! * The verification key is written once by the constructor and never accepted from a
//!   caller. There is no setter, no admin and no upgrade entrypoint: a different circuit
//!   or key means a new deployment, and the election contract pins the verifier address.
//! * Public signals are 32-byte big-endian values that are checked to be strictly below
//!   the scalar field order `r` BEFORE they are converted to `Fr`. The host reduces
//!   `Fr` values mod `r`, so without this check `n` and `n + r` verify identically
//!   (Caatinga issue #339).
//! * `verify_proof` returns an error for malformed input; an honest-format proof that
//!   does not satisfy the pairing equation returns `Ok(false)`. Callers MUST treat
//!   `false` as a rejection (the election contract turns it into an explicit error).
//!
//! # Byte layout (all big-endian, as in snarkjs-to-Soroban conversions)
//!
//! * `Fr` public signal: 32 bytes, value < r.
//! * G1 point: 96 bytes, `X(48) || Y(48)`, uncompressed, flag bits clear.
//! * G2 point: 192 bytes, `X.c1(48) || X.c0(48) || Y.c1(48) || Y.c0(48)`. snarkjs prints
//!   Fp2 as `[c0, c1]`, so the two halves of each coordinate are swapped.
//! * Proof: `a` (G1), `b` (G2), `c` (G1) from snarkjs `pi_a`, `pi_b`, `pi_c` (affine, z dropped).
//! * VK: `alpha` (G1), `beta`, `gamma`, `delta` (G2), `ic` (G1 list, `n_public + 1` entries).
//! * `vk_hash` = SHA-256 of `alpha || beta || gamma || delta || ic[0] || ... || ic[n]` in the
//!   layouts above, so a deployed key can be compared with the repository artifact.
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype,
    crypto::bls12_381::{
        Bls12381Fr as Fr, Bls12381G1Affine as G1Affine, Bls12381G2Affine as G2Affine,
    },
    vec, Bytes, BytesN, Env, Vec,
};

/// BLS12-381 scalar field order r, big-endian.
pub const FR_MODULUS_BE: [u8; 32] = [
    0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
    0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
];

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;

/// True when the big-endian value is strictly below r (canonical encoding).
pub fn is_canonical_fr(value: &BytesN<32>) -> bool {
    // Big-endian arrays compare lexicographically exactly as the integers do.
    value.to_array() < FR_MODULUS_BE
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VerifierError {
    /// The stored key is unusable (checked at construction, so only seen there).
    MalformedVerifyingKey = 1,
    /// `signals.len() + 1 != ic.len()`.
    BadSignalCount = 2,
    /// A public signal is >= the scalar field order.
    NonCanonicalSignal = 3,
}

#[derive(Clone)]
#[contracttype]
enum DataKey {
    Vk,
}

#[derive(Clone)]
#[contracttype]
pub struct VerificationKey {
    pub alpha: G1Affine,
    pub beta: G2Affine,
    pub gamma: G2Affine,
    pub delta: G2Affine,
    pub ic: Vec<G1Affine>,
}

#[derive(Clone)]
#[contracttype]
pub struct Proof {
    pub a: G1Affine,
    pub b: G2Affine,
    pub c: G1Affine,
}

#[contract]
pub struct Groth16Verifier;

#[contractimpl]
impl Groth16Verifier {
    /// Stores the verification key. Runs once at deployment; the key is validated
    /// (on curve and in the prime-order subgroup) and can never be replaced.
    pub fn __constructor(env: Env, vk: VerificationKey) -> Result<(), VerifierError> {
        let bls = env.crypto().bls12_381();
        if vk.ic.is_empty()
            || !bls.g1_is_in_subgroup(&vk.alpha)
            || !bls.g2_is_in_subgroup(&vk.beta)
            || !bls.g2_is_in_subgroup(&vk.gamma)
            || !bls.g2_is_in_subgroup(&vk.delta)
        {
            return Err(VerifierError::MalformedVerifyingKey);
        }
        for p in vk.ic.iter() {
            if !bls.g1_is_in_subgroup(&p) {
                return Err(VerifierError::MalformedVerifyingKey);
            }
        }
        env.storage().instance().set(&DataKey::Vk, &vk);
        Ok(())
    }

    /// Number of public signals the pinned key expects.
    pub fn signal_count(env: Env) -> u32 {
        Self::vk(&env).ic.len() - 1
    }

    /// SHA-256 of the pinned key in the layout documented at the top of this file.
    pub fn vk_hash(env: Env) -> BytesN<32> {
        let vk = Self::vk(&env);
        let mut buf = Bytes::new(&env);
        buf.append(&vk.alpha.to_bytes().into());
        buf.append(&vk.beta.to_bytes().into());
        buf.append(&vk.gamma.to_bytes().into());
        buf.append(&vk.delta.to_bytes().into());
        for p in vk.ic.iter() {
            buf.append(&p.to_bytes().into());
        }
        env.crypto().sha256(&buf).to_bytes()
    }

    /// Verifies `proof` against the pinned key. `Ok(false)` means the pairing check
    /// failed; any malformed input is an `Err`. Invalid curve points trap in the host.
    pub fn verify_proof(
        env: Env,
        proof: Proof,
        pub_signals: Vec<BytesN<32>>,
    ) -> Result<bool, VerifierError> {
        let vk = Self::vk(&env);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        if pub_signals.len() + 1 != vk.ic.len() {
            return Err(VerifierError::BadSignalCount);
        }
        // Canonical check first, so no non-canonical value is ever turned into an Fr.
        for s in pub_signals.iter() {
            if !is_canonical_fr(&s) {
                return Err(VerifierError::NonCanonicalSignal);
            }
        }

        let bls = env.crypto().bls12_381();
        let mut vk_x = vk.ic.get(0).unwrap();
        for (s, v) in pub_signals.iter().zip(vk.ic.iter().skip(1)) {
            let prod = bls.g1_mul(&v, &Fr::from_bytes(s));
            vk_x = bls.g1_add(&vk_x, &prod);
        }

        let neg_a = -proof.a;
        let vp1 = vec![&env, neg_a, vk.alpha, vk_x, proof.c];
        let vp2 = vec![&env, proof.b, vk.beta, vk.gamma, vk.delta];
        Ok(bls.pairing_check(vp1, vp2))
    }

    fn vk(env: &Env) -> VerificationKey {
        env.storage()
            .instance()
            .get(&DataKey::Vk)
            .expect("verification key is set by the constructor")
    }
}

#[cfg(test)]
mod test;
