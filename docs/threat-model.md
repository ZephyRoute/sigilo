# Threat model (draft): verifier and election contracts

Scope: `contracts/verifier` and `contracts/election`. The circuit, the registrar and the web client are covered
elsewhere. Status: draft, reviewed by tests only; no external audit.

## Components and what each one guarantees

| Component | Guarantee | Enforced by |
|---|---|---|
| `verifier` | A proof verifies only against the verification key written by the constructor. No entrypoint accepts a key, there is no setter, no admin and no upgrade. | `contracts/verifier/src/lib.rs`, tests `wrong_vk_proof_is_rejected_by_the_pinned_verifier`, `the_pinned_key_is_identifiable_on_chain` |
| `verifier` | Every public signal is a canonical scalar (< r) before conversion to `Fr`. | `is_canonical_fr`, test `rejects_a_non_canonical_alias_of_a_valid_signal` |
| `election` | Each nullifier counts at most once; a vote is recorded only after window, signal, root, parameter, date and proof checks pass; a `false` from the verifier is the error `InvalidProof`. | `cast_vote`, attack matrix in `tests/attack-matrix` |
| `election` | Only the registrar can change the root set (`require_auth`). | test `set_root_requires_the_registrar` |

## Trusted

- **Registrar.** Decides who is eligible by choosing the Merkle roots it posts. It can add ineligible voters
  (include them in a root) or exclude eligible ones (post a root without them). It is not trusted for anonymity
  in the design (it never sees the voter secret), which is a property of the circuit and issuance protocol, not
  of these contracts.
- **Setup of the proving system.** The Groth16 key is from a single-party development setup. Whoever holds its
  toxic waste can forge proofs that this verifier accepts. Production use needs a multi-party ceremony.
- **Deployer at deployment time.** The key and the election parameters are fixed by whoever deploys. The verifier
  exposes `vk_hash()` (SHA-256 of the key in the documented byte layout) so anyone can compare it with the
  repository artifact. The election exposes `params()` including the verifier address.
- **Soroban host cryptography.** Pairing, subgroup and curve checks are done by the host (CAP-0059). The contracts
  assume the host rejects off-curve and out-of-subgroup points; the test with random bytes as a proof point
  confirms the call fails (`VerifierFailed`).
- **Ledger time.** The window and the `today_days` consistency check use ledger close time, which validators can
  skew by a small amount; the one-day tolerance absorbs it.

## Not trusted

- **The submitter of `cast_vote`.** Anyone, including a relayer, can submit. The call has no authentication on
  purpose; everything is checked from the proof and signals.
- **Every public signal and proof byte.** Signals are 32-byte values checked for canonical encoding first. The
  scalar check closes the aliasing attack where `n` and `n + r` are the same field element for the verifier but
  different keys in the nullifier set (Caatinga issue #339). The check exists in both contracts: the election
  because it keys state on the bytes, the verifier because it is a public contract callable by others.
- **Cross-election replay.** `election_id` is a public signal checked against the stored id and bound by the
  proof. A proof for election 7 fails as `InvalidProof` in election 8.
- **Stale or future dates.** `today_days` (days since 1900-01-01) must be within one day of the ledger day.

## Attacks and responses

| Attack | Response |
|---|---|
| Replay the same proof | `NullifierUsed` |
| Same proof with nullifier `n + r` | `NonCanonicalSignal` before any state or `Fr` conversion |
| Tamper root, nullifier, vote or date | known-root, range and parameter checks, then `InvalidProof` |
| Proof from an attacker's own setup | `InvalidProof` (pinned key). The unmodified Caatinga template accepts it; kept as the test-only negative control `tests/template-verifier` |
| Vote outside the window | `VotingNotOpen` / `VotingClosed` |
| Non-registrar `set_root` | host auth failure, state unchanged |
| Garbled proof | `InvalidProof` (valid points) or `VerifierFailed` (invalid encoding) |

State is never written on a failed vote: the nullifier and tally writes come after the verifier call.

## Known limits and open risks

- **No upgrade path.** A circuit or key change means a new verifier and a new election deployment. This removes
  the admin-swaps-the-key risk (the template's `upgrade` could replace the WASM and with it the key) at the cost
  of redeployment.
- **Registrar key compromise** lets an attacker post a root of their own and vote without being eligible. There
  is no root revocation and no delay between `set_root` and use. Root history only grows (no pruning).
- **Vote choice is public** (signal 3). Anonymity comes only from the anonymity set of eligible voters.
- **Network metadata.** The submitting account and ledger timing can deanonymize a voter unless a relayer is used.
- **Date granularity.** `today_days` is a voter-chosen value inside a three-day band around the ledger day; the
  circuit's expiry predicate is evaluated against it, so expiry is accurate to about one day.
- **Resource limits.** One vote costs about 69M CPU instructions for the verification alone (`docs/costs.md`,
  measured for the template verifier at 7 signals); the election adds storage writes and a cross-contract call.
  The full transaction cost of the new contracts is not yet measured on testnet.
- **Storage expiry.** Nullifier, root and tally entries are persistent and their TTL is extended on write. An archived
  entry must be restored before the election can read it; liveness depends on someone doing that.
- **Out of scope:** coercion and receipt-freeness, denial of service, the circuit's Merkle membership and
  nullifier derivation, the registrar's passive authentication of source documents.

## Byte layout (as implemented)

All values are big-endian. Public signal: 32 bytes, value < r (r = `0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001`).
G1: 96 bytes `X || Y`. G2: 192 bytes `X.c1 || X.c0 || Y.c1 || Y.c0`; snarkjs prints Fp2 as `[c0, c1]`, so halves are
swapped. Proof `a`, `b`, `c` are snarkjs `pi_a`, `pi_b`, `pi_c` with the projective `z` dropped. The conversion used
by the tests is `tests/attack-matrix/src/support.rs`.

Public signals, in order: `[0] root, [1] nullifier, [2] election_id, [3] vote, [4] min_birth_cutoff_days,
[5] required_nationality, [6] today_days`.
