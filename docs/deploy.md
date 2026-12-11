# Deploying the verifier and the election with Caatinga

The verifier is immutable: the verification key (VK) is a constructor argument, and the contract has no admin,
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

The election takes `registrar`, `verifier` and `expected_vk_hash` in its own constructor, so no post-deploy wiring and no
setter exist. `dependsOn: ["verifier"]` plus the `${contracts.verifier.contractId}` placeholder deploys the verifier first.

The election constructor calls the verifier once and refuses to deploy unless:

- `verifier.signal_count()` is 7, else `VerifierSignalCountMismatch` (error 17);
- `verifier.vk_hash()` equals `expected_vk_hash`, else `VerifierKeyMismatch` (error 18).

`caatinga.config.ts` passes `expected_vk_hash` from `scripts/vk.ts` (`vkHash`), computed from the same
`verification_key.json` that produced the verifier's key argument.

## Verifying the pinned key

`vkHash()` in `scripts/vk.ts` is the SHA-256 of `alpha || beta || gamma || delta || ic[0] || ... || ic[n]` in the Soroban
byte layout, the same bytes the verifier's `vk_hash()` hashes. `bun run demo:testnet` fetches the on-chain `vk_hash()`,
prints it next to the locally computed value and stops with an error if they differ. A unit test pins the function to the
verifier's own test vector (`vk_hash_matches_the_known_vector_computed_off_chain` and `tests/web/vk.test.ts`).

Expected hash for the deployed ceremony key (`docs/ceremony.md`; committed as `tests/deployed/vk.json`, a copy of `.artifacts/zk/eligible_vote/verification_key.json` from the run that was deployed):

```text
53431539c70b990d94f2fe22a43b46d8d87241401b3fdfbff0f159f5aaabada9
```

This value belongs to one trusted setup. `ctg zk build` reruns the development ceremony with fresh randomness, so a
rebuild produces a different key and a different hash; update this line, the deployment and the transcript together.

## Election window and roots

Roots can only be posted before `opens_at`: `set_root` at or after it fails with `RootsFrozen` (error 19). The deployment
config therefore opens the window `ELECTION_OPENS_IN_SECONDS` (default 120) after the config is loaded. Post the root in
that interval, then voting starts. Roots cannot be removed or revoked; to correct a wrong root, deploy a new election.
`election_id` is a stored number, not bound to the contract address (`docs/threat-model.md`).

## Steps

```sh
bun install                                         # on Apple silicon, circom must be on PATH
npx ctg zk build eligible_vote                      # dev ceremony; produces the VK that gets pinned
npx ctg build                                       # RUSTUP_TOOLCHAIN=1.99.1 keeps the WASM hash reproducible
echo '{"version":2,"project":"sigilo","networks":{}}' > caatinga.artifacts.json   # ctg deploy needs the file
stellar keys generate my-throwaway --network testnet --fund
npx ctg deploy --network testnet --source my-throwaway
```

Election parameters come from `caatinga.config.ts`: `REGISTRAR_ADDRESS` (default: the deploying identity),
`ELECTION_ID` (default 7), `ELECTION_OPENS_IN_SECONDS` (default 120), `ELECTION_HOURS` (default 48). The age cutoff is computed at deploy time as 18 years before
today. Check the pinned key on chain: `stellar contract invoke --id <verifier> -- vk_hash` equals the SHA-256 of the
Soroban-layout key (the demo prints it).

## End to end

`bun run demo:testnet` deploys fresh contracts, runs the full flow and prints the transcript (`docs/testnet-transcript.md`).
The demo deploys with the window opening `DEMO_OPENS_IN` seconds ahead (default 90), posts the root first, waits until the
ledger time passes `opens_at` (proof generation runs in that interval), then votes, and finally shows that the registrar's
own `set_root` is refused with `RootsFrozen`. `DEMO_REUSE=1` skips the deploy. The two Stellar CLI aliases (`DEMO_IDENTITY`, `DEMO_ATTACKER`) are created and funded by
friendbot when missing; keys stay in the Stellar CLI's local config.

`bun run e2e:anonymous` (`scripts/e2e-anonymous-vote.ts`) deploys fresh contracts the same way and casts one vote through the anonymous path, then runs the auditor checks; see `docs/web.md`.
It asserts against the hash of the key it deployed, which differs from the committed one after any `ctg zk build`.

## Fixture manifest

`tests/deployed/manifest.json` records the SHA-256 of the circuit sources (`circuits/eligible_vote/main.circom`,
`circuits/lib/poseidon_bls12381.circom`) and of every committed fixture. `bun scripts/circuit-manifest.ts --check` (CI, and
`tests/web/deployed.test.ts`) fails when a source or fixture changed without regenerating. After a circuit change, rebuild
(`npx ctg zk build eligible_vote`), run `tests/attack-matrix/fixtures/gen.sh` (it rewrites the manifest) and, if you redeploy,
refresh `tests/deployed/` from the new `.artifacts/zk/eligible_vote` output and run `bun scripts/circuit-manifest.ts`.
