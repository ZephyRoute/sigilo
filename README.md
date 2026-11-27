# duplicata-zk

Groth16 eligibility proofs over BLS12-381 for Soroban, built with Caatinga (`@caatinga/cli` 3.14.0, `ctg zk`).
The target is an anonymous, double-vote-resistant election where eligibility comes from a credential
(age, nationality, expiry) issued by an off-chain registrar. This repository is at an early stage: see Status.

## Status

| Piece | State |
|---|---|
| `circuits/eligible_vote` | v0. Age, expiry, nationality and vote-range predicates. Merkle membership is NOT implemented (`root` is a public signal bound only by a dummy square). The nullifier is `secret^2 + election_id`, which is NOT a hash and is not secure: placeholder for the public-signal layout. |
| `circuits/lib` | Poseidon over the BLS12-381 scalar field (circom template, vectors). Not yet wired into `eligible_vote`. |
| `contracts/verifier` | Unmodified Caatinga template: verification key supplied by the caller, `Ok(false)` on an invalid proof. Not safe to use as is. |
| `contracts/election`, `registrar/` | Not started. |

## Public signals (7)

snarkjs order: outputs first, then public inputs in declaration order.

| # | Signal | Meaning |
|---|---|---|
| 0 | `nullifier` (output) | v0 placeholder |
| 1 | `root` | registrar root (unconstrained in v0) |
| 2 | `election_id` | |
| 3 | `vote` | 0 or 1 |
| 4 | `min_birth_cutoff_days` | `birth_days <= cutoff` |
| 5 | `required_nationality` | equals private `nationality` |
| 6 | `today_days` | `today_days < expiry_days` |

Private inputs: `secret`, `birth_days`, `nationality`, `expiry_days`. Dates are days since 1900-01-01 (32 bits).

## Requirements

Node 22, bun or npm, Rust (with `wasm32v1-none`), Stellar CLI, circom 2.x. Windows is not supported by `ctg zk build`.
On Apple silicon `ctg zk build` needs a local workaround, see `docs/friction-log.md` item 1:

```sh
bun install
./scripts/enable-macos-arm64.sh     # Apple silicon only, rerun after each install
```

## Build, prove, verify

```sh
npx ctg zk build eligible_vote      # compile + single-party DEV trusted setup (not for production)
npx ctg zk prove eligible_vote      # reads circuits/eligible_vote/input.json
npx ctg estimate verify eligible_vote
npx ctg build verifier
npx ctg deploy verifier --network testnet --source <identity>
npx ctg zk invoke eligible_vote --network testnet --source <identity>
```

An input that violates a predicate (for example `birth_days` above the cutoff) fails at witness generation with
`Assert Failed`. Use a throwaway identity funded by friendbot for testnet; never commit keys.
Verification cost is in `docs/costs.md` (about 69.2M CPU instructions for 7 signals).

## Poseidon over BLS12-381

circomlib's Poseidon constants are BN254-only. `circuits/lib/poseidon_bls12381.circom` wraps
`poseidon-bls12381-circom` 1.0.0 (x^5 S-box, t = 2..6, R_F = 8, R_P = 56/57). Checks:

```sh
./scripts/poseidon-vectors.sh                       # circom + snarkjs -> circuits/lib/vectors.json
(cd tests/poseidon-host && cargo test)              # same vectors through soroban-poseidon, which calls the host
                                                    # function poseidon_permutation (field BLS12_381)
python3 -I scripts/check-poseidon-constants.py 2 3 4 5 6   # re-derives constants and MDS with the hadeshash Grain generator
```

The host test uses the SDK test environment (same host implementation as the network), not a deployed contract call.
The host function does not validate parameter security; parameters are supplied by the caller.

## Layout

```
caatinga.config.ts          circuit and contract registry (curve must be bls12381)
circuits/eligible_vote/     v0 circuit and input.json
circuits/lib/               Poseidon BLS12-381 template, tests, vectors.json
contracts/verifier/         Groth16 verifier (Caatinga template)
contracts/election/         placeholder
registrar/                  placeholder
tests/poseidon-host/        Rust parity test against the Soroban host Poseidon
src/, index.html, vite.*    Caatinga template frontend (unchanged)
docs/                       costs.md, friction-log.md
scripts/                    helpers
```

## Curve support in `ctg zk`

Only BLS12-381 is accepted. `curve: "bn254"` fails validation with
`CAATINGA_INVALID_CONFIG ... expected "bls12381"`, and the Caatinga docs list BN254 as out of scope. Soroban itself has
BN254 host functions; the limit is in Caatinga.

## Security notes

The trusted setup produced by `ctg zk build` is single-party and for development only. The template verifier accepts a
caller-supplied verification key. The circuit is v0 and has no membership or nullifier soundness yet.
