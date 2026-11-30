# Sigilo

Private voting on Stellar testnet: a voter proves in zero knowledge that they hold an eligibility credential (age, nationality, not expired) and casts one vote per credential, without revealing which eligible person voted. Groth16 on BLS12-381, verified by a Soroban contract with the CAP-0059 host functions. Named for the Brazilian principle of the secret ballot ("sigilo do voto"). Built with Caatinga (`@caatinga/cli` 3.14.0, `ctg zk`).

**Reviewing this repository?** Start with [`docs/REVIEWING.md`](docs/REVIEWING.md) (each claim, where it is true, the command that checks it, and its status) and [`AGENTS.md`](AGENTS.md) (repo map, build and test commands, conventions).

## Verdict first

- **What it is.** An original Circom circuit (Poseidon Merkle membership at depth 10, nullifier, age, nationality and expiry
  predicates), an immutable Groth16 verifier contract, and an election contract, deployed and exercised on Stellar testnet.
  Valid proofs are accepted and invalid ones rejected by automated tests with real proofs.
- **What a reviewer should run first.** The 3-command path below. No circom needed.
- **What it is not.** Not an audited system, not a document reader, and not a replacement for any official ballot box
  (see "What it proves, and what it does not" and Limitations). It uses synthetic credentials and a single-party development setup.
- **Brazil use case.** Age-gated or eligibility-gated voting in Brazil (for example a poll open only to adults of a given nationality)
  where a registrar attests the attribute and the voter proves it without revealing which eligible person voted. It does not replace
  the TSE ballot box.

## Reviewer path (3 commands, no circom, no proving)

```sh
bun install --frozen-lockfile
bun test registrar && bun scripts/circuit-manifest.ts --check   # the circuit suite skips itself and says why without a build
for m in contracts/verifier contracts/election tests/attack-matrix tests/poseidon-host tests/template-verifier; do cargo +1.99.1 test --manifest-path "$m/Cargo.toml"; done
```

Pass means every runner reports 0 failed. The attack matrix and verifier tests use proofs and keys committed under `tests/attack-matrix/fixtures`,
so nothing is compiled from the circuit. The committed testnet evidence is in [`docs/testnet-transcript.md`](docs/testnet-transcript.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/architecture-dark.svg">
  <img alt="Sigilo architecture: the registrar builds the credential tree off chain and posts its root to the election contract, the voter browser proves eligibility and calls cast_vote on the election contract, which calls the verifier contract, and the auditor page reads the election views, events and the verifier key hash without a wallet." src="docs/diagrams/architecture.svg">
</picture>

System architecture. Diagram sources and the build script are in [`docs/diagrams`](docs/diagrams).

## Full path (compile the circuit, prove, deploy)

Needs circom. On Linux and Intel macOS Caatinga downloads its own. On Apple silicon install it and run the patch script (it
modifies files in `node_modules` and `~/.caatinga`, prints exactly which, and exits 0 with a message elsewhere; see
[friction log 1](docs/friction-log.md#1-ctg-zk-build-does-not-run-on-apple-silicon-blocking)):

```sh
cargo install --locked --git https://github.com/iden3/circom   # circom 2.1.9 or newer 2.x (tested with 2.2.3)
./scripts/enable-macos-arm64.sh                                  # Apple silicon only, rerun after every bun install
npx ctg zk build eligible_vote     # compile + single-party DEV setup: about 8 minutes on a clean Apple silicon machine
npx ctg zk prove eligible_vote     # proves circuits/eligible_vote/input.json
bun run test                       # bun tests + every cargo crate
echo '{"version":2,"project":"sigilo","networks":{}}' > caatinga.artifacts.json   # needed before ctg deploy; the demo script creates it
bun run demo:testnet               # deploys and runs the whole flow on testnet
```

The 8 minutes is the first build on a clean machine (friction log 17); a rebuild with the powers-of-tau file cached took under a
minute. `caatinga.artifacts.json` is a per-network deployment record and is git-ignored. Toolchain pins: Node 22, bun, Rust 1.99.1
with `wasm32v1-none`, Stellar CLI 30.0.1, `@caatinga/*` 3.14.0, `soroban-sdk` 28.0.0, snarkjs 0.7.5 (installed by Caatinga), circom
2.1.9 or newer 2.x. Windows is not supported by `ctg zk build`.

## Coverage map

| Property | Where it is covered |
|---|---|
| Caatinga `ctg zk init` and `ctg zk build` used | `caatinga.config.ts` (`zk.circuits.eligible_vote`), `npx ctg zk build eligible_vote`; `ctg zk init` layout notes in friction log 3 |
| Original circuit | `circuits/eligible_vote/main.circom`, `docs/circuit.md` (3,397 non-linear constraints) |
| Verifier deployed with Caatinga | `contracts/verifier`, `ctg deploy` in `scripts/demo-testnet.ts`, IDs and transactions in `docs/testnet-transcript.md` |
| Valid proof accepted | verifier test `accepts_a_valid_proof_against_the_pinned_key`; attack-matrix test `valid_proof_is_accepted_and_recorded`; testnet transcript |
| Invalid proof rejected | verifier test `returns_false_for_a_tampered_signal`; attack-matrix tests `tampered_signals_fail_the_proof_and_record_nothing`, `nullifier_reuse_is_rejected`, `wrong_vk_proof_is_rejected_by_the_pinned_verifier` |
| Threat model | `docs/threat-model.md` |
| Friction log | `docs/friction-log.md` |

## What it proves, and what it does not

Proven by the circuit (`docs/circuit.md`), checked on chain by `election.cast_vote`:

- the prover knows a `secret` and a credential `(birth_days, nationality, expiry)` whose leaf is in the tree with the posted root;
- `birth_days <= min_birth_cutoff_days`, `expiry > today_days`, and `required_nationality` matches (or is 0, any);
- the nullifier is `Poseidon2(secret, election_id)`, so one credential yields one nullifier per election and a second vote is rejected;
- the vote is a valid choice. The contract also checks the root is a known one, the election id and parameters, the date
  against ledger time (`today_days` in `[ledger day, ledger day + 1]`), the voting window, and that every public signal is canonical (below the field order).

Not proven or not provided: that the credential reflects a real identity document (the registrar is trusted for eligibility, not for
anonymity), receipt-freeness or coercion resistance, anonymity beyond the size of the tree, protection against network
metadata, or a trustworthy setup (see Limitations).

## Architecture

Diagrams: credential issuance in [`docs/registrar.md`](docs/registrar.md), proof and vote in [`docs/web.md`](docs/web.md), public signals in [`docs/circuit.md`](docs/circuit.md), trust model in [`docs/threat-model.md`](docs/threat-model.md).

Public signals, 32-byte big-endian field elements, in this order: `[root, nullifier, election_id, vote, min_birth_cutoff_days,
required_nationality, today_days]`. Dates are days since 1900-01-01.

| Piece | Path | Notes |
|---|---|---|
| Circuit | `circuits/eligible_vote` | v1: Poseidon Merkle membership (depth 10, at most 1,024 leaves), nullifier, predicates; 3,397 non-linear constraints |
| Poseidon | `circuits/lib` | Poseidon over the BLS12-381 scalar field; parity test against the Soroban host function in `tests/poseidon-host` |
| Verifier | `contracts/verifier` | Verification key is a constructor argument; no setter, no admin, no upgrade; signals checked canonical |
| Election | `contracts/election` | Pins one verifier (7 signals, expected key hash, checked in the constructor) and one registrar; roots only before `opens_at`, no removal; root history; nullifier set; tally; events |
| Registrar | `registrar/` | Credential model, Poseidon, Merkle tree, witness input (bun tests) |
| Attack matrix | `tests/attack-matrix` | Tests with real proofs from the v1 circuit (counts: run `cargo test` or see CI), plus the template verifier as a negative control |

| Implemented | Not implemented today |
|---|---|
| Circuit predicates (age, nationality, expiry), Merkle membership, nullifier | NFC reading of a document chip |
| Verifier contract with the key pinned at deployment | Passive authentication of a real document signature (SOD) |
| Election contract (window, root history, nullifier set, tally) | Per-person uniqueness beyond the registrar's discipline |
| Registrar tree and witness tooling on synthetic data | |

Threat model: [`docs/threat-model.md`](docs/threat-model.md). Circuit details: [`docs/circuit.md`](docs/circuit.md).
Deploy details: [`docs/deploy.md`](docs/deploy.md). Costs: [`docs/costs.md`](docs/costs.md). Tooling notes: [`docs/friction-log.md`](docs/friction-log.md).

## Deployed on Stellar testnet

From the last run of `bun run demo:testnet` (2026-11-27). Testnet resets invalidate these IDs; the script deploys a fresh pair each run.

| Contract | ID |
|---|---|
| verifier | [`CAFHPWRN25CKRNPTXKUVI2RBGCAAV7XRJV5FFIU24Z55AA7VY4TROUFC`](https://stellar.expert/explorer/testnet/contract/CAFHPWRN25CKRNPTXKUVI2RBGCAAV7XRJV5FFIU24Z55AA7VY4TROUFC) |
| election | [`CAFYOFJGYV4QQASGMP5OS46OMCQFXU6GYGV5VSTJ6MLJPNMRIGBUWLQB`](https://stellar.expert/explorer/testnet/contract/CAFYOFJGYV4QQASGMP5OS46OMCQFXU6GYGV5VSTJ6MLJPNMRIGBUWLQB) |

Verifier key hash on chain (`vk_hash()`), equal to the hash computed from `verification_key.json` by `scripts/vk.ts`:
`65b73b7f766ff9d8521434f259d2f12fbc54d2c41ca6e1592691febec6130250` (per trusted setup, see `docs/deploy.md`).

Reproduce it from the repository: `bun -e 'import {vkHash} from "./scripts/vk.ts"; console.log(vkHash("tests/deployed/vk.json"))'`
prints that hash, and `snarkjs groth16 verify tests/deployed/vk.json tests/deployed/public.json tests/deployed/proof.json`
accepts the committed deployed-demo proof (public data only, pinned by `tests/web/deployed.test.ts`). The attack-matrix key
(`tests/attack-matrix/fixtures/vk.json`, hash `768fd658...`) is a different development key by design: it comes from another run
of the development ceremony and only feeds the contract tests, while `tests/deployed/` holds the key of the testnet verifier.

The full transcript, with transaction hashes, links and the exact error of every rejected call, is in
[`docs/testnet-transcript.md`](docs/testnet-transcript.md). Measured `cast_vote`: about 70.2M CPU instructions (17.6% of the
400M limit) and 0.035 XLM in steady state (`docs/costs.md`).

## More checks

Poseidon checks: `./scripts/poseidon-vectors.sh`, `(cd tests/poseidon-host && cargo test)`,
`python3 -I scripts/check-poseidon-constants.py 2 3 4 5 6`. Regenerate the attack-matrix fixtures with
`tests/attack-matrix/fixtures/gen.sh` after `ctg zk build`.

## Web app

A voter, attack-panel and auditor web app lives in `src/`; setup, the proving-key matching rule and tests are in [`docs/web.md`](docs/web.md).

The attack lab (`#lab`) runs the attack matrix's browser-feasible cases against a live testnet election by read-only simulation and shows the contract's real error next to the expected one, with a labelled recorded run as fallback. See [Attack lab](docs/web.md#attack-lab).
The anonymous submission path and the auditor were exercised on testnet with `bun run e2e:anonymous` ([`docs/testnet-transcript-anonymous.md`](docs/testnet-transcript-anonymous.md)): the vote came from a throwaway account, a replay was refused with `NullifierUsed`, and every auditor check passed. The browser UI itself is not driven by that script; it was driven by hand on 2026-11-30 ([`docs/REVIEWING.md`](docs/REVIEWING.md#8-verification-pass-2026-11-30)).

## Reproduce the testnet run

```sh
bun run demo:testnet
```

The script creates two throwaway Stellar CLI identities per run (`zk-demo-<time>-reg` and `-att`) and funds them through friendbot,
retrying with backoff and stopping with a clear error if friendbot stays down; keys stay in the Stellar CLI's local config and are never printed.
A run that already voted has spent its nullifiers; `DEMO_REUSE=1` (with `DEMO_IDENTITY` and `DEMO_ATTACKER`, default `zk-throwaway-2` and
`-3`) reuses those identities and the deployment in `caatinga.artifacts.json`, which is only useful to resume a run that failed before the votes. It then builds and deploys the verifier and the
election with `ctg deploy` (the verification key is passed as a JSON constructor argument, see `docs/deploy.md`), and runs:

1. the election constructor checks the verifier (7 signals, expected key hash); the demo compares the on-chain `vk_hash()` with the hash
   computed from `verification_key.json` and stops on a mismatch;
2. the registrar posts the credential-tree root with `set_root` before the voting window opens (roots freeze at `opens_at`);
3. a voter generates real proofs with `ctg zk prove`, and the demo waits for the window;
4. rejected: a tampered public signal (`InvalidProof`), a proof made for another election (`ElectionIdMismatch`, and `InvalidProof` when
   the election id is relabeled), `set_root` by a non-registrar (`Error(Auth, InvalidAction)`), `set_root` by the registrar after the window
   opened (`RootsFrozen`);
5. two valid votes are accepted and the tally increments; their simulated and charged fees are printed;
6. rejected: the same nullifier again (`NullifierUsed`).

The manual workflow `.github/workflows/testnet-e2e.yml` runs the same script with identities generated in the runner and no repository secrets.

### If testnet was reset

Testnet is reset periodically and every contract ID in this repository then stops existing. That does not invalidate the evidence:
[`docs/testnet-transcript.md`](docs/testnet-transcript.md) records the full run (transaction hashes, the exact error of every
rejected call, fees). To reproduce on the new network, rerun `bun run demo:testnet`; it deploys a fresh verifier and election and needs no
state from before the reset.

### Cost and anonymity set

A vote costs about 70.2M CPU instructions (17.6% of the 400M limit) and 0.035 XLM in steady state. The first vote after a deploy also
pays rent to extend the instance TTLs: 0.24 XLM in one measured run and 7.65 XLM in another the same day, so expect a range of
roughly 0.2 to 8 XLM on testnet (`docs/costs.md`, friction log 23). The demo tree has 5 leaves, of which 2 meet the election
predicates, so the effective anonymity set in the demo is 2. The circuit depth is 10, a cap of 1,024 leaves (`docs/threat-model.md`).

## Limitations

- **Synthetic data.** Credentials come from a fictional registry (`registrar/credential.ts`). No real identity data is used or stored.
- **Registrar trust.** The registrar decides who is in the tree and can add or omit voters. A registrar compromise breaks eligibility, not vote secrecy.
- **Single-party development setup.** `ctg zk build` runs one contribution; whoever holds its toxic waste can forge proofs the verifier accepts. A production deployment needs a multi-party ceremony.
- **No NFC reader.** Reading a document chip is out of scope; the registrar consumes already-extracted fields.
- **Not audited.** The contracts are tested, not audited. Soroban rent is paid by whoever submits; the first vote after a deploy refreshes instance TTLs and costs more.
- **Verifier is per key.** A different circuit or key needs a new verifier deployment; the election pins the verifier address.
- **Curve.** `ctg zk` supports BLS12-381 only.

## License

Apache-2.0. See [`LICENSE`](LICENSE).
