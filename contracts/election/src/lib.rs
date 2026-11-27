//! One election, one verifier, one registrar.
//!
//! `cast_vote` is permissionless (anyone, including a relayer, may submit a proof) and
//! checks, in this order: voting window, signal count, canonical encoding of EVERY signal,
//! known Merkle root, election id, eligibility parameters, vote range, date consistency
//! with ledger time, nullifier freshness, then the Groth16 proof through the pinned
//! verifier. State (nullifier, tally) is written only after all of that passes.
//!
//! Public signal order (fixed interface with the circuit), each a 32-byte big-endian
//! scalar below the BLS12-381 scalar field order r:
//!
//! | idx | signal                  | checked against                         |
//! |-----|-------------------------|-----------------------------------------|
//! | 0   | root                    | known root history                      |
//! | 1   | nullifier               | nullifier set                           |
//! | 2   | election_id             | stored election id                      |
//! | 3   | vote                    | `0 <= vote < choices`                   |
//! | 4   | min_birth_cutoff_days   | stored parameter                        |
//! | 5   | required_nationality    | stored parameter                        |
//! | 6   | today_days              | ledger day, `[day, day + 1]`            |
//!
//! Dates are days since 1900-01-01, the unit used by the circuit.
//!
//! Root governance: the registrar posts roots with `set_root` only before `opens_at`; the
//! root set is fixed once voting opens. Roots can never be removed or revoked. The
//! `election_id` is a stored parameter, not derived from the contract address: another
//! deployment configured with the same id, root and verifier key accepts the same proof.
#![no_std]
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    crypto::bls12_381::{Bls12381G1Affine as G1Affine, Bls12381G2Affine as G2Affine},
    Address, BytesN, Env, Vec,
};

pub const SIGNAL_COUNT: u32 = 7;
pub const SIG_ROOT: u32 = 0;
pub const SIG_NULLIFIER: u32 = 1;
pub const SIG_ELECTION_ID: u32 = 2;
pub const SIG_VOTE: u32 = 3;
pub const SIG_MIN_BIRTH_CUTOFF: u32 = 4;
pub const SIG_NATIONALITY: u32 = 5;
pub const SIG_TODAY: u32 = 6;

/// Days between 1900-01-01 and 1970-01-01 (the Unix epoch).
pub const DAYS_1900_TO_UNIX_EPOCH: u64 = 25_567;
const SECONDS_PER_DAY: u64 = 86_400;
/// How many days AFTER the ledger day the proven `today_days` may lie. It may never lie before
/// it: the circuit proves `today_days < expiry`, so an earlier `today_days` would let a credential
/// that expires on the ledger day (or earlier) vote. A later value is strictly harder to satisfy,
/// so the tolerance only absorbs a proof built a moment before a day boundary or a fast client clock.
pub const TODAY_TOLERANCE_DAYS: u64 = 1;
/// Largest number of choices the circuit supports: `main.circom` instantiates `VOTE_BITS = 3`.
pub const MAX_CHOICES: u32 = 1 << 3;
/// Exclusive bound on `required_nationality`: the circuit range-checks it to 16 bits.
pub const NATIONALITY_BOUND: u32 = 1 << 16;

/// BLS12-381 scalar field order r, big-endian.
pub const FR_MODULUS_BE: [u8; 32] = [
    0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8, 0x05,
    0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01,
];

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 60 * DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum ElectionError {
    InvalidWindow = 1,
    InvalidChoices = 2,
    /// `set_root` called with a value that is not below r.
    NonCanonicalRoot = 3,
    VotingNotOpen = 4,
    VotingClosed = 5,
    BadSignalCount = 6,
    /// A public signal is >= the scalar field order.
    NonCanonicalSignal = 7,
    UnknownRoot = 8,
    ElectionIdMismatch = 9,
    CutoffMismatch = 10,
    NationalityMismatch = 11,
    /// The vote signal is not a valid choice index.
    InvalidChoice = 12,
    /// `today_days` is before the ledger day or more than the tolerance after it.
    TodayMismatch = 13,
    NullifierUsed = 14,
    /// The verifier returned `false`.
    InvalidProof = 15,
    /// The verifier call failed (malformed point, wrong signal count, ...).
    VerifierFailed = 16,
    /// Constructor: the verifier does not expect exactly `SIGNAL_COUNT` public signals.
    VerifierSignalCountMismatch = 17,
    /// Constructor: the verifier's `vk_hash()` differs from the expected key hash.
    VerifierKeyMismatch = 18,
    /// `set_root` at or after `opens_at`: roots must be posted before voting opens.
    RootsFrozen = 19,
    /// Constructor: `choices` exceeds `2^VOTE_BITS` (8), the largest vote the circuit range-checks.
    TooManyChoices = 20,
    /// Constructor: `required_nationality` is not below `2^16`, the circuit's range check.
    NationalityOutOfRange = 21,
}

#[derive(Clone)]
#[contracttype]
pub struct Proof {
    pub a: G1Affine,
    pub b: G2Affine,
    pub c: G1Affine,
}

/// Cross-contract interface of the hardened verifier.
#[contractclient(name = "VerifierClient")]
pub trait VerifierInterface {
    fn verify_proof(env: Env, proof: Proof, pub_signals: Vec<BytesN<32>>) -> bool;
    fn signal_count(env: Env) -> u32;
    fn vk_hash(env: Env) -> BytesN<32>;
}

/// Emitted by `set_root`.
#[contractevent(topics = ["root_set"])]
pub struct RootSet {
    #[topic]
    pub election_id: u64,
    pub index: u32,
    pub root: BytesN<32>,
}

/// Emitted by `cast_vote` once the nullifier and tally are recorded.
#[contractevent(topics = ["vote_cast"])]
pub struct VoteCast {
    #[topic]
    pub election_id: u64,
    pub nullifier: BytesN<32>,
    pub choice: u32,
}

#[derive(Clone)]
#[contracttype]
pub struct Params {
    pub registrar: Address,
    pub verifier: Address,
    pub election_id: u64,
    pub opens_at: u64,
    pub closes_at: u64,
    pub required_nationality: u32,
    pub min_birth_cutoff_days: u32,
    pub choices: u32,
}

#[derive(Clone)]
#[contracttype]
enum DataKey {
    Params,
    CurrentRoot,
    RootCount,
    /// Root history: index -> root.
    RootAt(u32),
    /// Membership of a root in the history.
    KnownRoot(BytesN<32>),
    Nullifier(BytesN<32>),
    Tally(u32),
}

#[contract]
pub struct Election;

#[contractimpl]
impl Election {
    /// `closes_at` and `opens_at` are ledger timestamps in seconds. The window is
    /// `[opens_at, closes_at)`. Parameters and the verifier address are immutable.
    ///
    /// The verifier is checked once, here: it must expect `SIGNAL_COUNT` public signals
    /// and its `vk_hash()` must equal `expected_vk_hash`, so an election cannot be
    /// deployed against a verifier pinned to a different circuit or key.
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        registrar: Address,
        verifier: Address,
        expected_vk_hash: BytesN<32>,
        election_id: u64,
        opens_at: u64,
        closes_at: u64,
        required_nationality: u32,
        min_birth_cutoff_days: u32,
        choices: u32,
    ) -> Result<(), ElectionError> {
        if opens_at >= closes_at {
            return Err(ElectionError::InvalidWindow);
        }
        if choices < 2 {
            return Err(ElectionError::InvalidChoices);
        }
        if choices > MAX_CHOICES {
            return Err(ElectionError::TooManyChoices);
        }
        if required_nationality >= NATIONALITY_BOUND {
            return Err(ElectionError::NationalityOutOfRange);
        }
        // `min_birth_cutoff_days` is range-checked to 32 bits in the circuit, and a u32 always
        // fits, so no guard is needed for it.
        let pinned = VerifierClient::new(&env, &verifier);
        if pinned.signal_count() != SIGNAL_COUNT {
            return Err(ElectionError::VerifierSignalCountMismatch);
        }
        if pinned.vk_hash() != expected_vk_hash {
            return Err(ElectionError::VerifierKeyMismatch);
        }
        env.storage().instance().set(
            &DataKey::Params,
            &Params {
                registrar,
                verifier,
                election_id,
                opens_at,
                closes_at,
                required_nationality,
                min_birth_cutoff_days,
                choices,
            },
        );
        Ok(())
    }

    pub fn params(env: Env) -> Params {
        Self::load_params(&env)
    }

    pub fn current_root(env: Env) -> Option<BytesN<32>> {
        env.storage().instance().get(&DataKey::CurrentRoot)
    }

    pub fn root_count(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::RootCount)
            .unwrap_or(0)
    }

    pub fn root_at(env: Env, index: u32) -> Option<BytesN<32>> {
        env.storage().persistent().get(&DataKey::RootAt(index))
    }

    pub fn is_known_root(env: Env, root: BytesN<32>) -> bool {
        env.storage().persistent().has(&DataKey::KnownRoot(root))
    }

    pub fn nullifier_used(env: Env, nullifier: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::Nullifier(nullifier))
    }

    pub fn tally(env: Env, choice: u32) -> u32 {
        env.storage()
            .persistent()
            .get(&DataKey::Tally(choice))
            .unwrap_or(0)
    }

    /// Registrar only, and only before voting opens (`ledger time < opens_at`). Makes
    /// `root` the current root and appends it to the history; proofs against any root in
    /// the history stay valid. There is no way to remove or revoke a root: a registrar
    /// that posted a wrong root must deploy a new election.
    pub fn set_root(env: Env, root: BytesN<32>) -> Result<(), ElectionError> {
        let params = Self::load_params(&env);
        params.registrar.require_auth();
        if env.ledger().timestamp() >= params.opens_at {
            return Err(ElectionError::RootsFrozen);
        }
        if !is_canonical(&root) {
            return Err(ElectionError::NonCanonicalRoot);
        }
        let count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::RootCount)
            .unwrap_or(0);
        let store = env.storage().persistent();
        store.set(&DataKey::RootAt(count), &root);
        store.set(&DataKey::KnownRoot(root.clone()), &true);
        for key in [DataKey::RootAt(count), DataKey::KnownRoot(root.clone())] {
            store.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        }
        env.storage().instance().set(&DataKey::CurrentRoot, &root);
        env.storage()
            .instance()
            .set(&DataKey::RootCount, &(count + 1));
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        RootSet {
            election_id: params.election_id,
            index: count,
            root,
        }
        .publish(&env);
        Ok(())
    }

    /// Permissionless. See the module documentation for the order of checks.
    pub fn cast_vote(
        env: Env,
        proof: Proof,
        public_signals: Vec<BytesN<32>>,
    ) -> Result<(), ElectionError> {
        let params = Self::load_params(&env);

        let now = env.ledger().timestamp();
        if now < params.opens_at {
            return Err(ElectionError::VotingNotOpen);
        }
        if now >= params.closes_at {
            return Err(ElectionError::VotingClosed);
        }

        if public_signals.len() != SIGNAL_COUNT {
            return Err(ElectionError::BadSignalCount);
        }
        // Every signal must be canonical BEFORE anything is converted to a field element:
        // the host reduces mod r, so n and n + r would otherwise verify as the same value
        // while being different nullifier keys.
        for s in public_signals.iter() {
            if !is_canonical(&s) {
                return Err(ElectionError::NonCanonicalSignal);
            }
        }

        let root = public_signals.get(SIG_ROOT).unwrap();
        let root_key = DataKey::KnownRoot(root);
        if !env.storage().persistent().has(&root_key) {
            return Err(ElectionError::UnknownRoot);
        }
        let sig = |i: u32| public_signals.get(i).unwrap();
        if sig(SIG_ELECTION_ID) != u64_to_be32(&env, params.election_id) {
            return Err(ElectionError::ElectionIdMismatch);
        }
        if sig(SIG_MIN_BIRTH_CUTOFF) != u64_to_be32(&env, params.min_birth_cutoff_days.into()) {
            return Err(ElectionError::CutoffMismatch);
        }
        if sig(SIG_NATIONALITY) != u64_to_be32(&env, params.required_nationality.into()) {
            return Err(ElectionError::NationalityMismatch);
        }
        let choice = match be32_to_u64(&sig(SIG_VOTE)) {
            Some(v) if v < u64::from(params.choices) => v as u32,
            _ => return Err(ElectionError::InvalidChoice),
        };
        let today = be32_to_u64(&sig(SIG_TODAY)).ok_or(ElectionError::TodayMismatch)?;
        let ledger_day = now / SECONDS_PER_DAY + DAYS_1900_TO_UNIX_EPOCH;
        if today < ledger_day || today - ledger_day > TODAY_TOLERANCE_DAYS {
            return Err(ElectionError::TodayMismatch);
        }

        let nullifier = sig(SIG_NULLIFIER);
        let nullifier_key = DataKey::Nullifier(nullifier.clone());
        if env.storage().persistent().has(&nullifier_key) {
            return Err(ElectionError::NullifierUsed);
        }

        // Cross-contract proof check. `false` and every failure mode are errors.
        let verifier = VerifierClient::new(&env, &params.verifier);
        match verifier.try_verify_proof(&proof, &public_signals) {
            Ok(Ok(true)) => {}
            Ok(Ok(false)) => return Err(ElectionError::InvalidProof),
            _ => return Err(ElectionError::VerifierFailed),
        }

        let store = env.storage().persistent();
        // The root entry is only written before voting opens, so voting must keep it alive itself.
        store.extend_ttl(&root_key, TTL_THRESHOLD, TTL_EXTEND_TO);
        store.set(&nullifier_key, &true);
        store.extend_ttl(&nullifier_key, TTL_THRESHOLD, TTL_EXTEND_TO);
        let tally_key = DataKey::Tally(choice);
        let count: u32 = store.get(&tally_key).unwrap_or(0);
        store.set(&tally_key, &(count + 1));
        store.extend_ttl(&tally_key, TTL_THRESHOLD, TTL_EXTEND_TO);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);

        VoteCast {
            election_id: params.election_id,
            nullifier,
            choice,
        }
        .publish(&env);
        Ok(())
    }

    fn load_params(env: &Env) -> Params {
        env.storage()
            .instance()
            .get(&DataKey::Params)
            .expect("params are set by the constructor")
    }
}

fn is_canonical(value: &BytesN<32>) -> bool {
    value.to_array() < FR_MODULUS_BE
}

fn u64_to_be32(env: &Env, v: u64) -> BytesN<32> {
    let mut out = [0u8; 32];
    out[24..].copy_from_slice(&v.to_be_bytes());
    BytesN::from_array(env, &out)
}

/// Returns `None` when the value does not fit in 64 bits.
fn be32_to_u64(v: &BytesN<32>) -> Option<u64> {
    let a = v.to_array();
    if a[..24].iter().any(|b| *b != 0) {
        return None;
    }
    let mut lo = [0u8; 8];
    lo.copy_from_slice(&a[24..]);
    Some(u64::from_be_bytes(lo))
}

#[cfg(test)]
mod test;
