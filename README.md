<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.svg">
    <img alt="Sigilo" src="docs/brand/logo.svg" height="64">
  </picture>
</p>

<p align="center">
  <strong>One credential, one vote, no identity.</strong><br>
  Private eligibility voting on Stellar: prove in zero knowledge that you may vote, vote once, and stay one of many.
</p>

<p align="center">
  <a href="https://github.com/ZephyRoute/sigilo/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ZephyRoute/sigilo/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://sigilo.acachete.xyz"><img alt="Live demo" src="https://img.shields.io/badge/demo-live%20on%20testnet-8A2D1F"></a>
  <img alt="Groth16 on BLS12-381" src="https://img.shields.io/badge/Groth16-BLS12--381-15181E">
  <img alt="Soroban CAP-0059" src="https://img.shields.io/badge/Soroban-CAP--0059-15181E">
  <img alt="Caatinga 3.16" src="https://img.shields.io/badge/Caatinga-3.16-15181E">
  <a href="LICENSE"><img alt="License Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-4B515B"></a>
</p>

<p align="center">
  <a href="https://sigilo.acachete.xyz">Live app</a> ·
  <a href="https://www.youtube.com/watch?v=4cmE2VBJWVc">Demo video</a> ·
  <a href="docs/REVIEWING.md">Reviewer guide</a> ·
  <a href="docs/threat-model.md">Threat model</a> ·
  <a href="docs/ceremony.md">Setup ceremony</a> ·
  <a href="docs/testnet-transcript-anonymous.md">Testnet transcript</a> ·
  <a href="docs/friction-log.md">Caatinga friction log</a>
</p>

<p align="center">
  <a href="https://sigilo.acachete.xyz"><img alt="The Sigilo web app: a dark page with the headline One credential, one vote. No identity., a Cast a vote button, and a dot-matrix credential tree where one vote climbs to the root." src="docs/brand/app.jpg" width="900"></a>
</p>

---

A voter holds a credential issued by a registrar: birth date, nationality and expiry, bound to a secret only the voter
knows. To vote, the browser proves with Groth16 that the credential sits in the registrar's Merkle tree and meets the
election's rules (adult, Brazilian, not expired), and derives a nullifier that is the same every time for that credential
and that election. A Soroban contract checks the proof against a key fixed at deployment, refuses a nullifier it has seen,
and counts the vote. Nobody, the registrar included, learns which eligible person voted.

The name comes from the *sigilo do voto*, the secret ballot written into Brazil's constitution. Sigilo does not replace
the TSE ballot box; it fits polls and elections where a registrar can attest an attribute (residents of a city, members of
an association, adults of a given nationality) and the vote itself must stay unlinkable.

## At a glance

| | |
|---|---|
| Circuit | Original Circom circuit, 3,397 non-linear constraints: Poseidon Merkle membership (depth 10), nullifier, age, nationality and expiry predicates |
| On chain | Two contracts: an immutable Groth16 verifier and an election contract that pins it by address and key hash |
| Cost per vote | 70.2M CPU instructions (17.6% of the limit), 0.035 to 0.054 XLM in steady state depending on rent ([`docs/costs.md`](docs/costs.md)) |
| Anonymity in the testnet run | 3 votes, each one of 35 eligible leaves out of 48 issued ([transcript](docs/testnet-transcript-anonymous.md)) |
| Trusted setup | Two-phase ceremony closed by public Stellar ledger beacons, imported and verified with `ctg zk import-ceremony` and `ctg zk verify-ceremony` |
| Attacks | Attack matrix with real proofs in Rust, plus 13 attacks run live against testnet from the browser lab |
| Upstream | Two Caatinga fixes from this project: [#375](https://github.com/Dione-b/caatinga/pull/375) (merged) and [#399](https://github.com/Dione-b/caatinga/pull/399) (issue #339) |

## Try it

**In the browser, nothing to install.** The app is published at [https://sigilo.acachete.xyz](https://sigilo.acachete.xyz) and talks to the contracts
deployed on testnet:

- **Voter** (`#credential` to `#vote`): pick a synthetic holder, generate the proof locally with snarkjs, simulate, and
  submit from a one-time account the page creates and throws away.
- **Auditor** (`#audit`): recomputes the election's invariants from contract views and events, no wallet needed.
- **Attack lab** (`#lab`): runs 13 attacks against a live election and shows the contract's real error next to the
  expected one.

**As a reviewer, in three commands.** No circom, no proving; the tests use committed proofs and keys.

```sh
bun install --frozen-lockfile
bun test registrar && bun scripts/circuit-manifest.ts --check
for m in contracts/verifier contracts/election tests/attack-matrix tests/poseidon-host tests/template-verifier; do cargo +1.99.1 test --manifest-path "$m/Cargo.toml"; done
```

Every runner should report 0 failed. [`docs/REVIEWING.md`](docs/REVIEWING.md) lists each claim in this README, where it
is enforced, the command that checks it and its status.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/architecture-dark.svg">
  <img alt="Sigilo architecture: the registrar builds the credential tree off chain and posts its root to the election contract, the voter browser proves eligibility and calls cast_vote on the election contract, which calls the verifier contract, and the auditor page reads the election views, events and the verifier key hash without a wallet." src="docs/diagrams/architecture.svg">
</picture>

1. **Issuance.** The voter generates a 31-byte secret and sends the registrar only its Poseidon commitment. The registrar
   checks the document fields, refuses a document it has already seen, and appends
   `leaf = Poseidon(commitment, birth_days, nationality, expiry)` to its tree. Before voting opens it posts the root with
   `set_root`; roots freeze at `opens_at`. Sequence: [`docs/registrar.md`](docs/registrar.md).
2. **Proof.** In the browser, the voter proves membership and the predicates for this election and publishes
   `nullifier = Poseidon(secret, election_id)`. Seven public signals go on chain:
   `[root, nullifier, election_id, vote, min_birth_cutoff_days, required_nationality, today_days]`
   ([`docs/circuit.md`](docs/circuit.md)).
3. **Vote.** `cast_vote` is permissionless, so a one-time account or a relayer can submit it. The contract runs every
   check below, in this order, and writes state only at the end.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/cast-vote-checks-dark.svg">
  <img alt="cast_vote checks in contract order: voting window, signal count and canonical encoding, known root and election parameters, choice and day against ledger time, unused nullifier, then the Groth16 verifier; only then the nullifier and tally are recorded." src="docs/diagrams/cast-vote-checks.svg">
</picture>

The full proof-and-vote sequence, including the anonymous submission path, is in [`docs/web.md`](docs/web.md).

### What the proof shows, and what it does not

Shown by the circuit and checked by `cast_vote`: the prover knows a secret and a credential whose leaf is under a posted
root; the birth date is on or before the cutoff, the credential has not expired on the ledger day, and the nationality
matches (or the election accepts any); the nullifier belongs to this credential and this election; the vote is a valid
choice.

Not shown: that the credential matches a real identity document (the registrar is trusted for eligibility, never for
anonymity), receipt-freeness or coercion resistance, anonymity beyond the eligible leaves of the tree, or protection
against network metadata. These are spelled out in [`docs/threat-model.md`](docs/threat-model.md).

## Security design

**Canonical public signals.** The BLS12-381 host functions reduce scalars modulo the field order `r`, so a verifier that
accepts raw bytes treats `n` and `n + r` as the same signal. For a nullifier that means two different storage keys for one
credential, which is a double vote. Both Sigilo contracts reject any signal `>= r` before it becomes a field element
(`is_canonical_fr`, test `rejects_a_non_canonical_alias_of_a_valid_signal`). The same bug exists in Caatinga's verifier
template (issue [#339](https://github.com/Dione-b/caatinga/issues/339)); we sent the fix upstream as
[#399](https://github.com/Dione-b/caatinga/pull/399).

**A key nobody can swap.** The verifier takes its key in the constructor and has no setter, no admin and no upgrade.
The election refuses, at construction, a verifier that does not expect exactly 7 signals or whose `vk_hash()` differs
from the hash it was given. Anyone can recompute that hash from the repository and compare it with the chain.

**A setup ceremony with public randomness.** The deployed key comes from a two-phase Groth16 ceremony instead of
Caatinga's single-party development setup. Each phase is closed by a beacon: the hash of a Stellar testnet ledger that was
named in a transaction memo before it closed, so its value could not be chosen. Caatinga imports and re-verifies the
result.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/ceremony-dark.svg">
  <img alt="Setup ceremony: phase 1 powers of tau with two contributions and a beacon from Stellar ledger N1, phase 2 Groth16 setup with two contributions and a beacon from ledger N2, then Caatinga import and verify, and the key fixed in the verifier at deploy." src="docs/diagrams/ceremony.svg">
</picture>

Verify it yourself with `bun scripts/ceremony.ts verify` and `npx ctg zk verify-ceremony eligible_vote`. The transcript,
the beacon ledgers and the announcing transactions are in [`docs/ceremony.md`](docs/ceremony.md).

**Trust model.**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/trust-model-dark.svg">
  <img alt="Trust model: the registrar, the ceremony contributors and the deployer are trusted and not proven; the proof, the election and the verifier enforce eligibility, one vote per nullifier and a pinned key; the funding account, timing and network address of a vote stay linkable." src="docs/diagrams/trust-model.svg">
</picture>

## Deployed on Stellar testnet

| Contract | ID |
|---|---|
| verifier | [`CBCD5BKHAEXBHOXVKV5TBFHYR3SJJE4ARYZSIGZGONYZ5GPXBZ2IU4N6`](https://stellar.expert/explorer/testnet/contract/CBCD5BKHAEXBHOXVKV5TBFHYR3SJJE4ARYZSIGZGONYZ5GPXBZ2IU4N6) |
| election | [`CANYULZ6NEBDHMS47MS6CSW2VBUB67JKAVRHKIO26FM5GKOYUVJECDJG`](https://stellar.expert/explorer/testnet/contract/CANYULZ6NEBDHMS47MS6CSW2VBUB67JKAVRHKIO26FM5GKOYUVJECDJG) |
| attack lab election | [`CB5L35NN3TG5CPQWFOC2IWRYSG57JLHECH3B7RHTBGG2XJNRRTIWEAEM`](https://stellar.expert/explorer/testnet/contract/CB5L35NN3TG5CPQWFOC2IWRYSG57JLHECH3B7RHTBGG2XJNRRTIWEAEM) |

Verifier key hash on chain (`vk_hash()`): `53431539c70b990d94f2fe22a43b46d8d87241401b3fdfbff0f159f5aaabada9`. It equals the hash of
[`tests/deployed/vk.json`](tests/deployed/vk.json), which is the ceremony's verification key:

```sh
bun -e 'import {vkHash} from "./scripts/vk.ts"; console.log(vkHash("tests/deployed/vk.json"))'
```

### Valid proof accepted, invalid proofs rejected on the ledger

From the `bun run demo:testnet` run of 2026-12-12 (election [`CDQUP3WR…`](https://stellar.expert/explorer/testnet/contract/CDQUP3WRZLA474DDGJDOGBPCK65M3Z6MYQF4WH7O6O2KV6HVJEZVB6PN)). Every
attack was signed and sent, not only simulated, so each one is a FAILED transaction with the contract's error:

| Call | Transaction | Result |
|---|---|---|
| Valid proof, credential 0, choice 1 | [`702400b7…`](https://stellar.expert/explorer/testnet/tx/702400b7f7514410bb62be6f68e5c66a1a8bfc3013fd83ff87ad1f510fe72794) | success, `tally(1)` 0 to 1 |
| Same proof with the vote signal changed from 1 to 0 | [`8867095e…`](https://stellar.expert/explorer/testnet/tx/8867095ed969581f3592cf28b61df3ffd47d34dc96fafe17b6ccb82f2e467bf1) | FAILED, `#15 InvalidProof` |
| A proof made for election 8, sent as is | [`6e503105…`](https://stellar.expert/explorer/testnet/tx/6e5031055b865233c643da6a1e59d66c522c52d789e4258fc273b40c18d1c66b) | FAILED, `#9 ElectionIdMismatch` |
| That proof relabeled to election 7 | [`97827ede…`](https://stellar.expert/explorer/testnet/tx/97827ede8c262ebbdcd64e9d071128bb5692af246ad57973ac6ded38b1f35520) | FAILED, `#15 InvalidProof` |
| Valid proof with nullifier + r, the same value mod r ([Caatinga #339](https://github.com/Dione-b/caatinga/issues/339)) | [`88bcb912…`](https://stellar.expert/explorer/testnet/tx/88bcb9127d383e4e901f8f3224c1fcc1b44537dad4a2b6197a44dc8a8c5405b0) | FAILED, `#7 NonCanonicalSignal` |
| The valid proof again, after it was counted | [`d5908597…`](https://stellar.expert/explorer/testnet/tx/d59085976033a207a196cc9b9970ebaa1f04cf50f512b2902d5330b7c07501c2) | FAILED, `#14 NullifierUsed`, tally unchanged |

Two runs back these contracts, each with a transcript of every transaction hash and the exact error of every rejected
call:

- [`docs/testnet-transcript-anonymous.md`](docs/testnet-transcript-anonymous.md) (`bun run e2e:anonymous`): a cohort of
  synthetic voters registers from commitments only, random eligible members vote from one-time accounts, a replay is
  refused with `NullifierUsed`, and every auditor check passes.
- [`docs/testnet-transcript.md`](docs/testnet-transcript.md) (`bun run demo:testnet`): the negative cases one by one
  (tampered signal, another election's proof, a non-canonical alias, non-registrar `set_root`, `set_root` after opening,
  replay), with every proof attack also sent to the ledger as a FAILED transaction, and the cost of each vote.

Testnet resets wipe contract IDs; the transcripts stay valid as evidence, and both scripts redeploy from scratch.

## Built with Caatinga

| Step | Command |
|---|---|
| Compile the circuit, development setup | `npx ctg zk build eligible_vote` |
| Replace the development key with the ceremony output | `npx ctg zk import-ceremony eligible_vote --ceremony ceremony/out` |
| Re-check the ceremony offline | `npx ctg zk verify-ceremony eligible_vote` |
| Prove from `input.json` | `npx ctg zk prove eligible_vote` |
| Build and deploy both contracts, election after verifier (`dependsOn`) | `npx ctg deploy --network testnet` |
| Doctor, status, binding freshness, then the smoke reads from the config | `npx ctg ci run --network testnet` |
| Local WASM against the deployed artifact | `npx ctg inspect verifier --network testnet` |

Output of both on the demo deployment: [`docs/caatinga-checks.md`](docs/caatinga-checks.md).

[`caatinga.config.ts`](caatinga.config.ts) passes the verification key to the verifier constructor as JSON and the
verifier's contract ID and key hash to the election. Everything we ran into is in the
[friction log](docs/friction-log.md), including the two issues we fixed upstream: `ctg zk build` on Apple silicon
([#374](https://github.com/Dione-b/caatinga/issues/374), fixed by [#375](https://github.com/Dione-b/caatinga/pull/375))
and non-canonical signals in the verifier template ([#339](https://github.com/Dione-b/caatinga/issues/339), fix in
[#399](https://github.com/Dione-b/caatinga/pull/399)).

## Build from source

Needs circom 2.1.9 or newer (`cargo install --locked --git https://github.com/iden3/circom`). On Linux and Intel macOS
Caatinga downloads its own; on Apple silicon it uses the one on PATH.

```sh
npx ctg zk build eligible_vote     # compile and run the single-party development setup
npx ctg zk prove eligible_vote     # prove circuits/eligible_vote/input.json
bun run test                       # bun tests and every cargo crate
bun run demo:testnet               # deploy a fresh pair and run the negative cases on testnet
bun run e2e:anonymous              # cohort, anonymous votes, replay and auditor on testnet
```

To prove against the deployed verifier instead of a fresh development key, fetch the ceremony artifacts with
`bun scripts/fetch-ceremony.ts` (hash-checked against [`ceremony/transcript.json`](ceremony/transcript.json)) and run
the web app with `bun run dev`. Toolchain pins: Node 22, bun 1.3.14, Rust 1.99.1 with `wasm32v1-none`, Stellar CLI
30.0.1, `@caatinga/*` 3.16.0, `soroban-sdk` 28.0.0, snarkjs 0.7.

<details>
<summary>Repository map</summary>

| Path | What it is |
|---|---|
| `circuits/eligible_vote`, `circuits/lib` | The circuit and Poseidon over the BLS12-381 scalar field, with a parity test against the Soroban host |
| `contracts/verifier` | Groth16 verifier, key fixed by the constructor, canonical signal check |
| `contracts/election` | Window, root history, nullifier set, tally, date rule, pinned verifier |
| `registrar/` | Credential model, MRZ parsing, keygen, Merkle tree, issuance with document dedupe |
| `src/` | Voter app, auditor and attack lab (Vite, React) |
| `tests/attack-matrix` | Rust tests with real proofs, plus the unpinned template verifier as a negative control |
| `ceremony/` | Ceremony transcript; the large files are release assets |
| `scripts/` | Testnet demo and e2e, ceremony, key hashing, fixture manifest, lab setup |
| `docs/` | Circuit, threat model, ceremony, deploy, web, costs, transcripts, friction log, diagrams |

</details>

## Limitations

- **Synthetic data.** Credentials come from a fictional registry. No real identity data is used or stored, and no
  document chip is read.
- **Registrar trust.** The registrar decides who is in the tree. A dishonest one can add or omit voters; it still cannot
  tell who voted.
- **Ceremony contributors.** The ceremony is only as strong as its most honest contributor. Every contribution so far
  was made by one team member, so today the key still trusts that person; the beacons stop anyone from choosing the
  final key, and [`docs/ceremony.md`](docs/ceremony.md) explains how anyone can add a contribution.
- **Metadata.** The vote and the nullifier are public by design. Timing, the faucet funding of the one-time account and
  the voter's network address are visible to the RPC node and the faucet. A production deployment would add a fee-bump
  relayer.
- **One document, one credential.** Dedupe is per document, so a person with two valid passports could register twice.
- **Not audited.** The contracts are tested, not audited, and run on testnet only.

## License

Apache-2.0. See [`LICENSE`](LICENSE).
