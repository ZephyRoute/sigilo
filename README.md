# duplicata-zk

Anonymous, double-vote-resistant voting on Soroban. A voter proves in zero knowledge that they hold an eligible credential
(age, nationality, not expired) issued into a registrar's Merkle tree, and casts a vote that an on-chain election contract
tallies once per election. Groth16 over BLS12-381, built with Caatinga (`@caatinga/cli` 3.14.0, `ctg zk`) and verified with the
Soroban BLS12-381 host functions (CAP-0059).

## What it proves, and what it does not

Proven by the circuit (`docs/circuit.md`), checked on chain by `election.cast_vote`:

- the prover knows a `secret` and a credential `(birth_days, nationality, expiry)` whose leaf is in the tree with the posted root;
- `birth_days <= min_birth_cutoff_days`, `expiry > today_days`, and `required_nationality` matches (or is 0, any);
- the nullifier is `Poseidon2(secret, election_id)`, so one credential yields one nullifier per election and a second vote is rejected;
- the vote is a valid choice. The contract also checks the root is a known one, the election id and parameters, the date
  against ledger time (one day of tolerance), the voting window, and that every public signal is canonical (below the field order).

Not proven or not provided: that the credential came from a real passport (the registrar is trusted for eligibility, not for
anonymity), receipt-freeness or coercion resistance, anonymity beyond the size of the tree, protection against network
metadata, or a trustworthy setup (see Limitations).

## Architecture

```mermaid
flowchart LR
  P[Passport data<br/>synthetic] --> R[Registrar<br/>off chain]
  R -->|credential + Merkle path| V[Voter<br/>ctg zk prove]
  R -->|set_root, registrar auth| E[election contract]
  V -->|cast_vote: proof + 7 public signals| E
  E -->|verify_proof| W[verifier contract<br/>VK fixed at deploy]
  E --> T[(nullifiers, tally, root history)]
```

Public signals, 32-byte big-endian field elements, in this order: `[root, nullifier, election_id, vote, min_birth_cutoff_days,
required_nationality, today_days]`. Dates are days since 1900-01-01.

| Piece | Path | Notes |
|---|---|---|
| Circuit | `circuits/eligible_vote` | v1: Poseidon Merkle membership (depth 10), nullifier, predicates; 3,397 non-linear constraints |
| Poseidon | `circuits/lib` | Poseidon over the BLS12-381 scalar field; parity test against the Soroban host function in `tests/poseidon-host` |
| Verifier | `contracts/verifier` | Verification key is a constructor argument; no setter, no admin, no upgrade; signals checked canonical |
| Election | `contracts/election` | Pins one verifier and one registrar at construction; root history; nullifier set; tally; events |
| Registrar | `registrar/` | Credential model, Poseidon, Merkle tree, witness input (bun tests) |
| Attack matrix | `tests/attack-matrix` | 20 tests with real proofs from the v1 circuit, plus the template verifier as a negative control |

Threat model: [`docs/threat-model.md`](docs/threat-model.md). Circuit details: [`docs/circuit.md`](docs/circuit.md).
Deploy details: [`docs/deploy.md`](docs/deploy.md). Costs: [`docs/costs.md`](docs/costs.md). Tooling notes: [`docs/friction-log.md`](docs/friction-log.md).

## Deployed on Stellar testnet

From the last run of `bun run demo:testnet` (2026-11-27). Testnet resets invalidate these IDs; the script deploys a fresh pair each run.

| Contract | ID |
|---|---|
| verifier | [`CCQOENY7WOWBGETZOMKEQ3JP6BKZG2OA5WB3AITJSLWFDFLK367LCMXE`](https://stellar.expert/explorer/testnet/contract/CCQOENY7WOWBGETZOMKEQ3JP6BKZG2OA5WB3AITJSLWFDFLK367LCMXE) |
| election | [`CCECXONFXKXMA3UHTE66HDPNRY5Y756KWPUAGLIWI2X67CR7HE5YCSB2`](https://stellar.expert/explorer/testnet/contract/CCECXONFXKXMA3UHTE66HDPNRY5Y756KWPUAGLIWI2X67CR7HE5YCSB2) |

The full transcript, with transaction hashes, links and the exact error of every rejected call, is in
[`docs/testnet-transcript.md`](docs/testnet-transcript.md). Measured `cast_vote`: about 70.2M CPU instructions (17.6% of the
400M limit) and 0.034 XLM in steady state (`docs/costs.md`).

## Quick start

Requirements: Node 22, bun, Rust 1.99.1 with `wasm32v1-none`, Stellar CLI 30.0.1, circom 2.x (Caatinga downloads its own on
Linux and Intel macOS). Windows is not supported by `ctg zk build`.

```sh
bun install
./scripts/enable-macos-arm64.sh        # Apple silicon only, rerun after each install (friction log 1)
npx ctg zk build eligible_vote         # compile + single-party DEV trusted setup
npx ctg zk prove eligible_vote         # proves circuits/eligible_vote/input.json
bun run test                           # bun test registrar + cargo tests of every crate (needs the build above)
```

Poseidon checks: `./scripts/poseidon-vectors.sh`, `(cd tests/poseidon-host && cargo test)`,
`python3 -I scripts/check-poseidon-constants.py 2 3 4 5 6`. Regenerate the attack-matrix fixtures with
`tests/attack-matrix/fixtures/gen.sh` after `ctg zk build`.

## Web app

A voter and attack-panel web app lives in `src/`; setup, the proving-key matching rule and tests are in [`docs/web.md`](docs/web.md).

## Reproduce the testnet run

```sh
bun run demo:testnet
```

The script creates and funds two throwaway Stellar CLI identities (`zk-throwaway-2`, `zk-throwaway-3`) through friendbot when they
do not exist; keys stay in the Stellar CLI's local config and are never printed. It then builds and deploys the verifier and the
election with `ctg deploy` (the verification key is passed as a JSON constructor argument, see `docs/deploy.md`), and runs:

1. the registrar posts the credential-tree root with `set_root`;
2. a voter generates real proofs with `ctg zk prove`;
3. rejected: a tampered public signal (`InvalidProof`), a proof made for another election (`ElectionIdMismatch`, and `InvalidProof` when
   the election id is relabeled), `set_root` by a non-registrar (`Error(Auth, InvalidAction)`);
4. two valid votes are accepted and the tally increments; their simulated and charged fees are printed;
5. rejected: the same nullifier again (`NullifierUsed`).

The manual workflow `.github/workflows/testnet-e2e.yml` runs the same script with identities generated in the runner and no repository secrets.

## Limitations

- **Synthetic data.** Credentials come from a fictional registry (`registrar/credential.ts`). No real passport data is used or stored.
- **Registrar trust.** The registrar decides who is in the tree and can add or omit voters. A registrar compromise breaks eligibility, not vote secrecy.
- **Single-party development setup.** `ctg zk build` runs one contribution; whoever holds its toxic waste can forge proofs the verifier accepts. A production deployment needs a multi-party ceremony.
- **No NFC reader.** Reading a passport chip is out of scope; the registrar consumes already-extracted fields.
- **Not audited.** The contracts are tested, not audited. Soroban rent is paid by whoever submits; the first vote after a deploy refreshes instance TTLs and costs more.
- **Verifier is per key.** A different circuit or key needs a new verifier deployment; the election pins the verifier address.
- **Curve.** `ctg zk` supports BLS12-381 only.
