# Voter web app

A single-page app (Vite, React, TypeScript) that walks a synthetic credential through the full flow against a deployed
election: credential, eligibility, in-browser Groth16 proof (snarkjs), `cast_vote` submitted anonymously from a one-time account (or, as an explicit opt-in, through Freighter) or as a read-only simulation,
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

## Anonymous submission

By default the vote is sent from a throwaway Stellar account, so the voter's own wallet never appears in the transaction.
For each vote the browser (`src/lib/anon.ts`):

1. generates a fresh ed25519 keypair (`Keypair.random()`), kept only in memory;
2. funds it through friendbot, retrying with exponential backoff (1 s, 2 s, 4 s, four attempts);
3. builds, simulates and signs `cast_vote` with that key and submits it, retrying only while the new account is not yet visible on the RPC node (a contract rejection is never resent);
4. drops the key. It is never stored, logged or shown; only the public key is displayed after submission.

`cast_vote` has no `require_auth`, so the transaction source account is enough. Friendbot exists only on testnet; on any other network the
app refuses this path instead of falling back silently.

Connecting Freighter is an explicit opt-in checkbox ("Submit with my connected wallet instead") that states the consequence next to it.

### What this hides and what it does not

Hidden: the voter's own wallet account is not the source of the transaction, so on-chain data does not tie a persistent identity to
the nullifier and choice.

Still linkable:

- The funding transaction. Friendbot pays the one-time account right before the vote, so the pair (funding, vote) is visible and adjacent in time. On testnet the faucet also sees the request.
- Timing. A vote shortly after a funding event, or a burst of votes, narrows the candidates.
- Network metadata. The IP address and browser fingerprint are visible to the RPC node and the faucet.
- Vote content. The choice and nullifier are public by design; anonymity is limited to the anonymity set of the tree.

### Production: fee-bump relayer (design only)

A faucet does not exist on mainnet and a funded one-time account is a weak unlinking tool. The intended design:

- The voter builds the `cast_vote` transaction with a throwaway source, signs it, and posts the signed transaction to a relayer over HTTPS.
- The relayer wraps it in a fee-bump transaction paid by its own account and submits it. `cast_vote` needs no authorization from the voter, so the relayer learns nothing it could not read on chain, and it cannot change the vote because the signature covers the inner transaction.
- The relayer must not log source IPs, should batch or delay submissions to blunt timing correlation, and should rate-limit per proof nullifier, not per address.
- The voter may reach the relayer through Tor or another network-level mixer to hide the IP address.
- Trust: the relayer can censor (refuse to submit) but cannot forge, alter or link votes from chain data. A censored voter can fall back to a one-time account funded by other means.

No relayer is built here: a server is out of scope for a static app and a half-built one would be a false assurance.

## Auditor page

`#audit` (or `#audit/<election contract id>`) shows a second view that needs no wallet. It reads the election's views and events from
the RPC node, recomputes the checks in the browser, and marks each as pass, fail or not conclusive with the ledger and a
stellar.expert transaction link as evidence. The contract ID defaults to the configured election.

| Check | Source |
|---|---|
| Tally per choice equals the `vote_cast` events | `tally(c)`, events |
| Total votes equals the number of distinct nullifiers | `tally(c)`, events |
| No nullifier appears twice | events |
| Every event nullifier is marked used | `nullifier_used(n)` (first 200) |
| Every vote names a valid choice | `params().choices`, events |
| `vk_hash()` of the verifier equals the committed deployed key | `vk_hash()`, SHA-256 of `tests/deployed/vk.json` computed in the browser by `src/lib/vk.ts`, the module `scripts/vk.ts` also uses |
| Root history is consistent | `root_count`, `root_at`, `current_root`, `root_set` events |

Limits: RPC nodes keep events for a limited window (about seven days on the public testnet node). When the window does not reach the
election's first `root_set` event, checks that need older votes are reported as not conclusive rather than passed. A pass means the
state is internally consistent and pins the committed key; it does not re-verify proofs and cannot say who is eligible. An election
deployed with a fresh key legitimately fails the key check, because the reference is the key of the committed demo deployment.

## Attack panel

All attacks run by simulation and nothing is submitted. Replay and tamper use holder 0. The tamper edits the nullifier so the replay
check cannot mask the proof check (the contract checks the nullifier before the proof). Underage uses holder 1 and fails at the age
assertion (`main.circom` line 74). The non-registrar `set_root` is simulated with authorization enforced.

## Tests

`bun run test:web` covers the ephemeral submission path with a mocked network (`tests/web/anon.test.ts`), the pure audit checks with fixtures (`tests/web/audit.test.ts`), error mapping (checked against `ElectionError` in the contract source), config, input building, byte layout
(checked against `scripts/vk.ts`), Poseidon parity, fixture freshness, and real witness checks when `public/zk/main.wasm` exists.
Also `bun run typecheck` and `bun run build`. Under bun, snarkjs must run single-threaded; the browser uses worker threads.
