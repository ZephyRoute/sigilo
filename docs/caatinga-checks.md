# Caatinga checks on a deployment

The `bun run demo:testnet` run of 2026-12-12 (verifier `CDQEAZXL4GJA2HFKNQK5QHBU4OUGBSHFMYQEUQ7USXMHZ4C7UWBCWVH6`,
election `CDQUP3WRZLA474DDGJDOGBPCK65M3Z6MYQF4WH7O6O2KV6HVJEZVB6PN`, the one whose FAILED transactions are in the README)
checked with Caatinga's own tools. All of it is read-only: nothing is signed.

## `ctg ci run`

`ctg ci run --network testnet` runs `ctg doctor`, the status checks (deploy coverage, binding freshness, env sync, version
matrix, ZK protocol support) and then `ctg smoke`. The smoke reads are in `caatinga.config.ts` under `smoke.reads`: the
verifier takes seven signals and pins the ceremony key, and the election has the rules the config deploys.

```text
$ CAATINGA_SOURCE=<any funded identity> npx ctg ci run --network testnet
ℹ CI target network: testnet (flag)
ℹ CI: doctor
ℹ Caatinga Doctor
ℹ ✓ Node.js 26.14.0
ℹ ✓ @stellar/stellar-sdk 16.4.1 (1 warning)
ℹ   ! STELLAR_SDK_UNTESTED_VERSION: @stellar/stellar-sdk 16.4.1 is newer than the last-tested 16.0.1; binding output may differ.
ℹ ✓ rustc 1.100.1 (20ddd0171 2026-11-25)
ℹ ✓ wasm32v1-none target installed
ℹ ✓ Project dependencies installed
ℹ ✓ caatinga.config.ts found
ℹ ✓ caatinga.artifacts.json found
ℹ ✓ network testnet found
ℹ ✓ source identity (skipped: no --source provided)
⚠ Running @caatinga/cli 3.16.0 (published under the 'next' npm tag), which is ahead of the 'latest' npm tag (3.14.2): this may be a pre-release build.
ℹ Network: testnet (flag)
ℹ Deploy coverage (testnet):
ℹ ✓ verifier: CDQEAZXL4GJA2HFKNQK5QHBU4OUGBSHFMYQEUQ7USXMHZ4C7UWBCWVH6
ℹ ✓ election: CDQUP3WRZLA474DDGJDOGBPCK65M3Z6MYQF4WH7O6O2KV6HVJEZVB6PN
ℹ Bindings (testnet):
ℹ ✓ verifier: bindings fresh
ℹ ✓ election: bindings fresh
ℹ Env sync (testnet): .env.local:
ℹ ✓ env file matches artifacts
ℹ Version matrix (minimum):
ℹ   Stellar CLI: >= 23 (28 recommended)
ℹ   @stellar/stellar-sdk: >= 13
ℹ   soroban-sdk (from contract Cargo.toml):
ℹ     verifier: 28.0.0
ℹ     election: 28.0.0
ℹ ZK circuits:
ℹ   eligible_vote
ℹ   Protocol required for verification: >= 27
ℹ   testnet: protocol 30
ℹ   mainnet: protocol 30
ℹ Status: ready
ℹ Production checklist: docs/production-readiness.md
ℹ Known networks: testnet, mainnet
ℹ CI: smoke
ℹ Network: testnet (flag)
ℹ Using source identity "zk-throwaway-2".
✔ verifier.signal_count
✔ verifier.vk_hash
✔ election.params
✔ election.params
✔ election.root_count
✔ Smoke passed (5 reads)
✔ CI recipe complete
```

The source identity is only the simulation context for the reads.

## `ctg inspect`

`ctg inspect <contract> --network testnet` compares the local build with the artifact record and checks that the contract
answers on chain.

```text
$ npx ctg inspect verifier --network testnet
Contract ID: CDQEAZXL4GJA2HFKNQK5QHBU4OUGBSHFMYQEUQ7USXMHZ4C7UWBCWVH6
Artifact WASM hash: 0506bd43b1163690db3ce66fe773d7bc3961d1e081f117e5f679342510cfaf21
On-chain: reachable
Local WASM: matches artifact

$ npx ctg inspect election --network testnet
Contract ID: CDQUP3WRZLA474DDGJDOGBPCK65M3Z6MYQF4WH7O6O2KV6HVJEZVB6PN
Artifact WASM hash: 89ff0439b86b57213ca6bb975c289d9c5a93af65ae4a1b2252943dcc48f35ce8
On-chain: reachable
Local WASM: matches artifact
Dependencies: verifier
```

Both hashes are the ones `scripts/audit-election.ts` finds on the main election `CANYULZ6...` (REVIEWING row 19), so the
demo deployment and the live election run the same code, built with Rust 1.99.1.

## Notes

- `ctg` warns that Stellar CLI 30.0.1 is newer than the 28.0.0 it was tested with; the warning lines are removed above.
  Everything passed with 30.0.1.
- `caatinga.artifacts.json` is not committed (testnet resets invalidate IDs), so these commands read the record that
  `ctg deploy` wrote on the machine that ran the demo. On a fresh clone, run `bun run demo:testnet` first.
