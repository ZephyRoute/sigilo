# AGENTS.md

Sigilo is a private-voting system on Stellar testnet: a Circom circuit proves in zero knowledge that a voter holds an eligibility credential (Poseidon Merkle membership, age, nationality, expiry) and derives a per-election nullifier, and a Soroban election contract verifies the Groth16 proof (BLS12-381, CAP-0059) through an immutable verifier and tallies one vote per nullifier.
It runs on synthetic credentials; the deployed key comes from a two-phase ceremony with Stellar beacons and one contributor so far (`docs/ceremony.md`); it is not audited and is testnet only.

Evidence index for reviewers: [`docs/REVIEWING.md`](docs/REVIEWING.md) (every claim, where it is true, the command that checks it, its status).

## Repo map

| Path | What it is |
|---|---|
| `circuits/eligible_vote`, `circuits/lib` | Circom circuit (depth 10, 7 public signals) and Poseidon over the BLS12-381 scalar field |
| `contracts/verifier` | Groth16 verifier, key fixed by the constructor, no setter, no admin, no upgrade |
| `contracts/election` | Election: roots (frozen at `opens_at`), nullifier set, tally, date rule, pinned verifier and key hash |
| `tests/attack-matrix` | Rust tests with real proofs (fixtures in `tests/attack-matrix/fixtures`), plus a negative control |
| `tests/deployed` | Verification key, proof, public signals and manifest of the deployed demo key (see below) |
| `tests/web`, `tests/poseidon-host`, `tests/template-verifier` | Bun tests for the web library, Poseidon parity with the Soroban host, unpinned template verifier (negative control) |
| `registrar/` | Synthetic credential model, Poseidon, Merkle tree, witness inputs, MRZ parsing (bun tests) |
| `src/` | Web app: voter flow, `#audit` auditor, `#lab` attack lab (Vite, React) |
| `scripts/` | Demo and e2e on testnet, key hash (`vk.ts`), fixture manifest, read-only election audit, lab setup and recording |
| `docs/` | Circuit, threat model, deploy, web, costs, registrar, transcripts, friction log |
| `docs/diagrams` | SVG diagrams, generated from `docs/diagrams/source` by `build.py` |

## Build and test commands

Run from the repo root. Toolchain: Rust 1.99.1 with `wasm32v1-none`, bun 1.3.14 (CI pin), Node 22, Stellar CLI 30.0.1.
Use a throwaway target dir for Rust, for example `export CARGO_TARGET_DIR=/tmp/sigilo-target`.

| Component | Command | Expected |
|---|---|---|
| Install | `bun install --frozen-lockfile` | exits 0 |
| Rust crates (`contracts/verifier`, `contracts/election`, `tests/attack-matrix`, `tests/poseidon-host`, `tests/template-verifier`) | per crate: `cargo +1.99.1 fmt --manifest-path <crate>/Cargo.toml --check`, `cargo +1.99.1 clippy --manifest-path <crate>/Cargo.toml --all-targets -- -D warnings`, `cargo +1.99.1 test --manifest-path <crate>/Cargo.toml` | no diff, no warnings, `test result: ok` with 0 failed |
| Registrar | `bun test registrar` | 0 fail. Without a circuit build `registrar/circuit.test.ts` skips itself and prints why; the other files still run |
| Web library | `bun test tests/web` | 0 fail. Tests that need the compiled circuit skip when `public/zk/main.wasm` is missing. Use bun 1.3.14, see Known issue |
| Types | `bunx tsc --noEmit` | no output |
| Fixture manifest | `bun scripts/circuit-manifest.ts --check` | `circuit manifest OK` |
| Diagrams | `python3 docs/diagrams/build.py --check` | `diagrams are up to date` |

To run the skipped suites, build the circuit. It needs circom 2.1.9 or newer 2.x: Caatinga downloads it on Linux and Intel macOS; on Apple silicon it uses the circom on PATH (`cargo install --locked --git https://github.com/iden3/circom`), or the binary named by `CAATINGA_CIRCOM`. That fallback is Caatinga PR #375, sent from this project (`docs/friction-log.md` item 1).


```sh
npx ctg zk build eligible_vote      # compile + single-party dev setup, writes .artifacts/ (gitignored)
npx ctg zk prove eligible_vote
bun run web:artifacts               # copies wasm, zkey, vk to public/zk/ (gitignored)
```

Without a cached powers-of-tau file the first build takes minutes. `circuit.test.ts` also skips when the zkey is older (mtime) than the circuit sources, so a fresh checkout over an old build skips; rebuild.

Known issue: with `public/zk` present, `bun test tests/web` on bun 1.4.5 fails two tests with "A FileHandle object was closed during garbage collection". Cause: `snarkjs.wtns.calculate` leaves its output file handle open when a circuit assertion fails (the tests that expect a failing witness), and newer bun turns the collected handle into a thrown error. Workaround: `npx bun@1.3.14 test tests/web` (the CI pin); all pass there.

## Deployed key and proof

`tests/deployed/vk.json` is the verification key of the testnet demo verifier; its Soroban-layout SHA-256 is `65b73b7f766ff9d8521434f259d2f12fbc54d2c41ca6e1592691febec6130250` (`bun -e 'import {vkHash} from "./scripts/vk.ts"; console.log(vkHash("tests/deployed/vk.json"))'`).
`tests/deployed/proof.json` and `public.json` are a public proof for that key (default demo input, not a cast vote). `tests/deployed/manifest.json` pins the SHA-256 of the circuit sources and every committed fixture. `ctg zk build` makes a new key every run, so a rebuild never matches this hash.

## Conventions

- Conventional Commits, one line, lowercase, no trailing period. Branches `feat/`, `fix/`, `docs/`, `chore/` plus kebab-case.
- Do not hard-code test counts in docs; say how to run the suite and what passing means.
- Documentation is technical only. No em dashes.

## Never

- Never read, print or commit `.env*` files, keys or seed phrases. Testnet identities live in the local Stellar CLI config.
- Never use mainnet. No mainnet transaction was ever run, and the ceremony has a single contributor.
- Never describe the ceremony as multi-party or as having independent participants: every contribution so far was made by one team member.
- Never edit a circuit source without rebuilding, running `tests/attack-matrix/fixtures/gen.sh` (regenerates fixtures and the manifest) and `bun scripts/circuit-manifest.ts --check`.
- Never commit `.artifacts/`, `public/zk/`, `target/`, `caatinga.artifacts.json` or `node_modules`.
- Never describe the system as audited, as reading real documents, or as anonymous beyond the anonymity set of the tree.
