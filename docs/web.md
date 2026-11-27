# Voter web app

A single-page app (Vite, React, TypeScript) that walks a synthetic credential through the full flow against a deployed
election: credential, eligibility, in-browser Groth16 proof (snarkjs), `cast_vote` through Freighter or a read-only simulation,
the tally read from the contract, and an attack panel. Rust and circuits are untouched.

## Run it

```sh
bun install
npx ctg zk build eligible_vote          # or reuse the build whose key the deployed verifier pins
bun run web:artifacts                   # copies wasm, zkey and verification key into public/zk/ (gitignored)
cp deployments.example.json public/deployments.json   # fill in election and verifier IDs (gitignored)
bun run dev                             # or: bun run build && bun run preview
```

Without `public/deployments.json` the app also reads `VITE_ELECTION_ID`, `VITE_VERIFIER_ID`, `VITE_RPC_URL`,
`VITE_NETWORK_PASSPHRASE` and `VITE_EXPLORER_BASE`. With neither it shows an empty state. IDs are never compiled in; testnet resets.

## The proving key must match the deployed verifier

Every `ctg zk build` runs a fresh single-party setup, so every checkout has a different key. The browser zkey must come from
the same build whose verification key was passed to the verifier constructor, or the contract returns `InvalidProof`. Check that
`stellar contract invoke --id <verifier> -- vk_hash` equals the SHA-256 of the Soroban-layout key built from
`public/zk/verification_key.json` (`scripts/vk.ts`, see `docs/deploy.md`). Set `ZK_ARTIFACTS_DIR` to copy from another checkout.

Download size: about 5.9 MB zkey, 1.5 MB witness wasm, 5.5 KB verification key, and about 1 MB of JavaScript (about 275 KB gzipped).
The zkey is never committed.

## Registry and root

`bun run web:fixture` regenerates `src/lib/registry.generated.json` (the five synthetic holders of `scripts/demo-testnet.ts`, with
their Merkle paths) and `src/lib/poseidon-t3.generated.json` (constants for the browser nullifier hash). The registrar must have
posted the registry root (`0x537e443a...f32d02`, printed by the script) with `set_root`; the Eligibility step shows when it differs.
Holders 0 and 4 meet the demo election's rules. The demo run already spent their nullifiers, so a fresh vote needs a fresh election
(redeploy and post the root), while the replay attack needs a credential that has voted.

## Attack panel

All attacks run by simulation and nothing is submitted. Replay and tamper use holder 0. The tamper edits the nullifier so the replay
check cannot mask the proof check (the contract checks the nullifier before the proof). Underage uses holder 1 and fails at the age
assertion (`main.circom` line 74). The non-registrar `set_root` is simulated with authorization enforced.

## Tests

`bun run test:web` covers error mapping (checked against `ElectionError` in the contract source), config, input building, byte layout
(checked against `scripts/vk.ts`), Poseidon parity, fixture freshness, and real witness checks when `public/zk/main.wasm` exists.
Also `bun run typecheck` and `bun run build`. Under bun, snarkjs must run single-threaded; the browser uses worker threads.
