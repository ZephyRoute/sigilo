# Threat model (draft): verifier and election contracts

Scope: `contracts/verifier` and `contracts/election`. The circuit, the registrar and the web client are covered
elsewhere. Status: draft, reviewed by tests only; no external audit.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/trust-model-dark.svg">
  <img alt="Trust model: the registrar, the ceremony contributors and the deployer are trusted and not proven; the proof, the election and the verifier enforce eligibility, one vote per nullifier and a pinned key; the funding account, timing and network address of a vote stay linkable." src="diagrams/trust-model.svg">
</picture>

## Components and what each one guarantees

| Component | Guarantee | Enforced by |
|---|---|---|
| `verifier` | A proof verifies only against the verification key written by the constructor. No entrypoint accepts a key, there is no setter, no admin and no upgrade. | `contracts/verifier/src/lib.rs`, tests `wrong_vk_proof_is_rejected_by_the_pinned_verifier`, `the_pinned_key_is_identifiable_on_chain` |
| `verifier` | Every public signal is a canonical scalar (< r) before conversion to `Fr`. | `is_canonical_fr`, test `rejects_a_non_canonical_alias_of_a_valid_signal` |
| `election` | Each nullifier counts at most once; a vote is recorded only after window, signal, root, parameter, date and proof checks pass; a `false` from the verifier is the error `InvalidProof`. | `cast_vote`, attack matrix in `tests/attack-matrix` |
| `election` | Only the registrar can change the root set (`require_auth`), and only before `opens_at`: `set_root` at or after `opens_at` fails with `RootsFrozen` (19). | tests `set_root_requires_the_registrar`, `roots_are_frozen_once_voting_opens` |
| `election` | The constructor refuses a verifier that does not expect exactly 7 signals (`VerifierSignalCountMismatch`, 17) or whose `vk_hash()` differs from the `expected_vk_hash` argument (`VerifierKeyMismatch`, 18). | tests `election_refuses_a_verifier_with_the_wrong_key`, `election_refuses_a_verifier_with_the_wrong_signal_count` |

## Trusted

- **Registrar.** Decides who is eligible by choosing the Merkle roots it posts. It can add ineligible voters
  (include them in a root) or exclude eligible ones (post a root without them). It is not trusted for anonymity
  in the design (it never sees the voter secret), which is a property of the circuit and issuance protocol, not
  of these contracts.
- **Setup of the proving system.** The deployed Groth16 key comes from a two-phase ceremony
  ([`ceremony.md`](ceremony.md)): two contributions per phase, each phase closed by the hash of a Stellar testnet ledger
  announced on chain before it closed. Whoever holds the toxic waste of every contribution can forge proofs this verifier
  accepts. All contributions so far come from one team member, so the key still trusts that person; the beacons only
  stop a contributor from choosing the final key. More independent contributors are the remaining step.
- **Deployer at deployment time.** The key and the election parameters are fixed by whoever deploys. The verifier
  exposes `vk_hash()` (SHA-256 of the key in the documented byte layout) so anyone can compare it with the
  repository artifact. The election exposes `params()` including the verifier address.
- **Soroban host cryptography.** Pairing, subgroup and curve checks are done by the host (CAP-0059). The contracts
  assume the host rejects off-curve and out-of-subgroup points; the test with random bytes as a proof point
  confirms the call fails (`VerifierFailed`).
- **Ledger time.** The window and the `today_days` consistency check use ledger close time, which validators can
  skew by a small amount; the forward tolerance of one day (see the date rule below) absorbs it.

## Not trusted

- **The submitter of `cast_vote`.** Anyone, including a relayer, can submit. The call has no authentication on
  purpose; everything is checked from the proof and signals.
- **Every public signal and proof byte.** Signals are 32-byte values checked for canonical encoding first. The
  scalar check closes the aliasing attack where `n` and `n + r` are the same field element for the verifier but
  different keys in the nullifier set (Caatinga issue #339). The check exists in both contracts: the election
  because it keys state on the bytes, the verifier because it is a public contract callable by others.
- **Cross-election replay.** `election_id` is a public signal checked against the stored id and bound by the
  proof. A proof for election 7 fails as `InvalidProof` in election 8.
- **Stale or future dates.** `today_days` (days since 1900-01-01) must lie in `[ledger_day, ledger_day + 1]`, where
  `ledger_day = ledger_time / 86400 + 25567`. The circuit proves `today_days < expiry` and cannot see the ledger, so the
  contract is the only place that binds `today_days` to real time. A value before the ledger day is rejected because it
  would let a credential that expires on the ledger day (or earlier) vote; a value after it is strictly harder to satisfy,
  so one day of forward tolerance only absorbs a proof built just before midnight UTC or a fast client clock. Effective
  rule: a credential votes at ledger day `d` only if `expiry > d`, matching the registrar, which refuses `expiry <= today`.
  Boundary tests: `today_days_must_be_the_ledger_day_or_the_next_one`. (Before this rule the window was `ledger_day +- 1`,
  which let a credential expiring on the ledger day vote with `today_days = ledger_day - 1`.)

## Attacks and responses

| Attack | Response |
|---|---|
| Replay the same proof | `NullifierUsed` |
| Same proof with nullifier `n + r` | `NonCanonicalSignal` before any state or `Fr` conversion |
| Tamper root, nullifier, vote or date | known-root, range and parameter checks, then `InvalidProof` |
| Proof from an attacker's own setup | `InvalidProof` (pinned key). The unmodified Caatinga template accepts it; kept as the test-only negative control `tests/template-verifier` |
| Vote outside the window | `VotingNotOpen` / `VotingClosed` |
| Non-registrar `set_root` | host auth failure, state unchanged |
| `set_root` after voting opened (registrar or a stolen registrar key) | `RootsFrozen`, state unchanged |
| Election deployed against a verifier with another key or signal count | constructor fails with `VerifierKeyMismatch` or `VerifierSignalCountMismatch` |
| Garbled proof | `InvalidProof` (valid points) or `VerifierFailed` (invalid encoding) |

State is never written on a failed vote: the nullifier and tally writes come after the verifier call.

## Known limits and open risks

- **No upgrade path.** A circuit or key change means a new verifier and a new election deployment. This removes
  the admin-swaps-the-key risk (the template's `upgrade` could replace the WASM and with it the key) at the cost
  of redeployment.
- **Registrar key compromise** before `opens_at` lets an attacker post a root of their own and vote without being
  eligible. After `opens_at` the root set is frozen, so a later compromise cannot add roots. There is no root
  revocation or removal at all: a wrong root posted earlier stays valid, and the remedy is a new election. Root
  history only grows (no pruning).
- **One person, several leaves.** The nullifier is `Poseidon2(secret, election_id)`, so it stops double voting per
  secret, not per person. Anyone who holds several leaves with several secrets can vote several times unless the
  registrar refuses to issue more than one leaf per source document.
- **Registrar sees the commitment.** The registrar learns `c = H(secret)` together with the full attribute tuple. If a
  voter picks a low-entropy secret, the registrar can enumerate secrets, recompute nullifiers for a given election and
  link votes to people. Secrets must be generated with full entropy on the voter's side.
- **Root control.** `set_root` is callable only by the single registrar key and only before `opens_at`. Roots cannot
  be removed or revoked, and every posted root stays valid for the whole election. The registrar can still post
  several roots before the window opens, so the final eligible set is whatever the union of them admits.
- **The verifier pin is self-attested.** The election compares the `vk_hash()` that the verifier address returns with
  `expected_vk_hash`. Any contract can return any value, so a malicious verifier that accepts every proof and reports the
  expected hash passes the constructor (the test `AcceptVerifier` does exactly that). Soroban offers no contract-side way
  to read another contract's WASM hash (checked in soroban-sdk 28: the deployer API can upload, deploy and update, not
  inspect), so this cannot be closed on chain. The pin protects against an honest deployer pointing at the wrong
  circuit or key by mistake. Against a dishonest deployer the protection is off chain: an auditor reads the verifier
  address from `params()`, fetches that contract's WASM hash from the ledger, and compares it with a build of
  `contracts/verifier` made from source, and compares `vk_hash()` with the hash of the committed key. `scripts/audit-election.ts`
  does the reads (simulation only, no key, no transaction) and prints them next to the repository expectations. WASM
  builds are only byte-identical under the same toolchain and paths, so a mismatch needs a rebuild with the CI toolchain
  before it is read as tampering.
- **Expected key hash is supplied by the deployer.** The constructor proves the verifier matches the hash the deployer
  passes, not that the hash is the one of the audited circuit. The deployment script compares it with the hash computed
  from `verification_key.json` (`docs/deploy.md`); the hash is per trusted setup and changes when the dev ceremony reruns.
- **`election_id` is not bound to the contract address.** The proof binds the numeric id, not the deployment. A second
  election deployment that uses the same id, the same verifier key and the same root history would accept a proof made
  for the first one (nullifiers are tracked per deployment).
- **Vote choice is public** (signal 3). Anonymity comes only from the anonymity set of eligible voters.
- **Submission metadata.** The web app submits each vote from a fresh one-time account, so the voter's own wallet is not the
  transaction source. Still linkable: the funding transaction that created that account (friendbot on testnet) and its timing
  relative to the vote, the network address seen by the RPC node and the faucet, and the public vote content. A user who opts
  into submitting with a connected wallet publicly links that wallet to the vote. A production deployment needs a fee-bump
  relayer, designed in `docs/web.md` and not built.
- **Date granularity.** `today_days` is a voter-chosen value in `[ledger_day, ledger_day + 1]`; the circuit's expiry
  predicate is evaluated against it, so a credential is never accepted on or after its expiry day, and may be refused
  one day early when the voter picks the later value.
- **Resource limits.** Measured on testnet (`docs/costs.md`): one `cast_vote` simulates at about 70.2M CPU
  instructions (17.6% of the 400M per-transaction limit) with 236 write bytes, and costs 0.035 XLM in steady state. The
  first vote after a deploy also pays rent to extend the instance TTLs of the election and the verifier, which was
  0.24 XLM in one run and 7.65 XLM in another the same day, so budget for a range. No mainnet transaction was run.
- **Anonymity set.** A vote is anonymous only among the leaves of the posted root that satisfy the election predicates.
  The circuit tree has depth 10, so it holds at most 1,024 leaves (a hard cap; a larger electorate needs a deeper
  circuit and a new verifier). The demo tree has 5 leaves, of which 2 satisfy the predicates (the others are under 18,
  another nationality, or expired), so in the demo the effective anonymity set is 2. This is a demo size, not a privacy claim.
- **Storage expiry.** Nullifier, root and tally entries are persistent. Roots are written only before `opens_at`, so
  `cast_vote` also extends the `KnownRoot` entry it reads (to 60 days when under 30) after a vote passes; the nullifier,
  tally and instance (parameters) are extended there too. Reproducibility: the SDK test environment restores archived
  entries instead of failing, so the test `cast_vote_renews_the_root_ttl` asserts `get_ttl` after ledger-sequence jumps.
  The `RootAt` history entries are views only and are not renewed by votes. An entry that archives anyway (no vote for
  60 days) must be restored before the election can read it; liveness then depends on someone doing that.
- **Out of scope:** coercion and receipt-freeness, denial of service, the circuit's Merkle membership and
  nullifier derivation, the registrar's passive authentication of source documents.

## Byte layout (as implemented)

All values are big-endian. Public signal: 32 bytes, value < r (r = `0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001`).
G1: 96 bytes `X || Y`. G2: 192 bytes `X.c1 || X.c0 || Y.c1 || Y.c0`; snarkjs prints Fp2 as `[c0, c1]`, so halves are
swapped. Proof `a`, `b`, `c` are snarkjs `pi_a`, `pi_b`, `pi_c` with the projective `z` dropped. The conversion used
by the tests is `tests/attack-matrix/src/support.rs`.

Public signals, in order: `[0] root, [1] nullifier, [2] election_id, [3] vote, [4] min_birth_cutoff_days,
[5] required_nationality, [6] today_days`.
