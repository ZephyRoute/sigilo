# Deploying the verifier and the election with Caatinga

The verifier is immutable (DEC-11): the verification key (VK) is a constructor argument, and the contract has no admin,
no setter and no upgrade entrypoint. A different key means a new deployment.

## How `ctg deploy` passes the VK struct

`ctg deploy` turns every `deployArgs` entry into `stellar contract deploy ... -- --<name> <value>` (value is a string,
a number or a boolean; a value that starts with `-` is refused). The Stellar CLI parses a JSON object for a contract
struct, so the whole `VerificationKey` is one JSON string:

```json
{"alpha":"<96 B hex>","beta":"<192 B hex>","gamma":"<192 B hex>","delta":"<192 B hex>","ic":["<96 B hex>", "..."]}
```

`scripts/vk.ts` converts `.artifacts/zk/eligible_vote/verification_key.json` (snarkjs) into that JSON, with the
byte layout documented in `contracts/verifier/src/lib.rs` (G1 `X||Y`, G2 `X.c1||X.c0||Y.c1||Y.c0`, big-endian hex).
`caatinga.config.ts` calls it, so the deployed key is always the one `ctg zk build` just produced. `ctg zk build
--embed-vk` is NOT used: it writes `contracts/verifier/src/vk.rs` for the template's `verify_proof_embedded`, which the
hardened verifier does not have (friction log 19).

The election takes `registrar` and `verifier` in its own constructor, so no post-deploy wiring and no setter exist.
`dependsOn: ["verifier"]` plus the `${contracts.verifier.contractId}` placeholder deploys the verifier first.

## Steps

```sh
bun install && ./scripts/enable-macos-arm64.sh      # Apple silicon only
npx ctg zk build eligible_vote                      # dev ceremony; produces the VK that gets pinned
npx ctg build                                       # RUSTUP_TOOLCHAIN=1.99.1 keeps the WASM hash reproducible
echo '{"version":2,"project":"duplicata-zk","networks":{}}' > caatinga.artifacts.json   # ctg deploy needs the file
stellar keys generate my-throwaway --network testnet --fund
npx ctg deploy --network testnet --source my-throwaway
```

Election parameters come from `caatinga.config.ts`: `REGISTRAR_ADDRESS` (default: the deploying identity),
`ELECTION_ID` (default 7), `ELECTION_HOURS` (default 48). The age cutoff is computed at deploy time as 18 years before
today. Check the pinned key on chain: `stellar contract invoke --id <verifier> -- vk_hash` equals the SHA-256 of the
Soroban-layout key (the demo prints it).

## End to end

`bun run demo:testnet` deploys fresh contracts, runs the full flow and prints the transcript (`docs/testnet-transcript.md`).
`DEMO_REUSE=1` skips the deploy. The two Stellar CLI aliases (`DEMO_IDENTITY`, `DEMO_ATTACKER`) are created and funded by
friendbot when missing; keys stay in the Stellar CLI's local config.
