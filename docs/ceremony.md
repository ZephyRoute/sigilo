# Setup ceremony

The verifier deployed on testnet uses a Groth16 key made by a two-phase ceremony, not by the single-party development
setup that `ctg zk build` runs. This page explains what was done, what it protects against, what it does not, and how to
check every step.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/ceremony-dark.svg">
  <img alt="Setup ceremony: phase 1 powers of tau with two contributions and a beacon from Stellar ledger N1, phase 2 Groth16 setup with two contributions and a beacon from ledger N2, then Caatinga import and verify, and the key fixed in the verifier at deploy." src="diagrams/ceremony.svg">
</picture>

## Why it matters

A Groth16 key is made from random values that must be destroyed. Whoever keeps them can produce proofs the verifier
accepts for statements that are false: here, votes for credentials that are not in the tree. `ctg zk build` makes those
values in one process on one machine, which is fine for development and says so on every run.

A ceremony splits the randomness across contributions. Each one transforms the previous result with fresh secret values,
and the final key is safe if at least one contributor destroyed theirs.

## What was run

Script: [`scripts/ceremony.ts`](../scripts/ceremony.ts), snarkjs 0.7.6, curve BLS12-381, powers of tau of size
2^15 (the size `ctg zk build` picks for this circuit). Full record: [`ceremony/transcript.json`](../ceremony/transcript.json).

| Step | Output | Notes |
|---|---|---|
| Phase 1 start | `pot_0000.ptau` | `powersoftau new bls12-381 15` |
| Phase 1 contributions | `pot_0001.ptau`, `pot_0002.ptau` | 64 bytes from the OS CSPRNG each, mixed with snarkjs's own randomness |
| Phase 1 beacon | `pot_beacon.ptau` | Hash of testnet ledger [6189357](https://stellar.expert/explorer/testnet/ledger/6189357), announced in ledger 6189322 by tx [`84da535ef7f8`](https://stellar.expert/explorer/testnet/tx/84da535ef7f82157df1c0fa485130abf07f11ee7f5ace80c291c096f853c9816) |
| Prepare phase 2 | `pot_final.ptau` | `powersoftau prepare phase2` |
| Phase 2 start | `circuit_0000.zkey` | `groth16 setup` on `main.r1cs` from `ctg zk build` |
| Phase 2 contributions | `circuit_0001.zkey`, `circuit_0002.zkey` | as in phase 1 |
| Phase 2 beacon | `circuit_final.zkey` | Hash of testnet ledger [6189458](https://stellar.expert/explorer/testnet/ledger/6189458), announced in ledger 6189423 by tx [`06cdfb6d1448`](https://stellar.expert/explorer/testnet/tx/06cdfb6d144825ca0ec205b913651fbb555fc55599d6203f7d2c7294da364339) |
| Import | `.artifacts/zk/eligible_vote` | `ctg zk import-ceremony`, then `ctg zk verify-ceremony` |

Final key: `vk_hash` `53431539c70b990d94f2fe22a43b46d8d87241401b3fdfbff0f159f5aaabada9`, the value the deployed verifier returns from `vk_hash()`. The verification key is
committed as [`tests/deployed/vk.json`](../tests/deployed/vk.json).

### The beacons

A beacon is a final contribution whose randomness is public. Here it is the hash of a Stellar testnet ledger. Before that
ledger closed, a transaction from a throwaway account announced it in its memo (`sigilo p1 beacon <ledger>`). The memo's
transaction sits in an earlier ledger, so anyone can check on chain that the beacon was fixed before its value existed, and
nobody, the contributor included, could pick it. snarkjs applies it with 2^10 hash iterations.

A beacon stops the last contributor from steering the final key toward a value they chose. It does not add secrecy: its
randomness is public by definition, so the security of the key still rests on the contributions before it.

## Honest status

Every contribution in this ceremony was made by one team member on one machine. The contributions draw independent
randomness, and the beacons come from the network, but a reviewer still has to trust that this person discarded the
contribution values. That is better than a development setup in one respect: the final key is pinned to two public
ledger hashes that nobody controlled. It is not the same as a ceremony with independent participants, and we do not
describe it as one.

## Add a contribution

The ceremony is open. To add your own contribution to phase 2 (phase 1 is closed by its beacon):

```sh
gh release download ceremony-v1 --dir ceremony/out                  # final ptau, zkey, r1cs and wasm
bun scripts/ceremony.ts verify                                      # check what you downloaded first
npx snarkjs zkey contribute ceremony/out/circuit_final.zkey ceremony/out/circuit_next.zkey --name="<you>"
```

Then open an issue with your contribution hash. A new contribution produces a new key, so the verifier and the election
are redeployed with it and this page gains a row; the current deployment keeps the key above.

## Verify it

```sh
gh release download ceremony-v1 --dir ceremony/out
npx ctg zk build eligible_vote                                      # compiles main.r1cs from the committed circuit
bun scripts/ceremony.ts verify                                      # snarkjs powersoftau verify and zkey verify, beacons, hashes
npx ctg zk import-ceremony eligible_vote --ceremony ceremony/out    # Caatinga checks circuit compatibility
npx ctg zk verify-ceremony eligible_vote                            # zkey against the circuit and the final ptau
```

`snarkjs powersoftau verify` and `snarkjs zkey verify` recompute every contribution and beacon in order and print their
hashes, which you can compare with [`ceremony/transcript.json`](../ceremony/transcript.json). Then compare the beacon
hashes with the ledgers on chain:

```sh
curl -s https://soroban-testnet.stellar.org -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getLedgers","params":{"startLedger":6189357,"pagination":{"limit":1}}}'
```

The RPC keeps a limited window of ledgers; for older ones use a history archive or Horizon (`/ledgers/<sequence>`, field
`hash`).

## Files

| File | Where | SHA-256 |
|---|---|---|
| `circuit_final.zkey` | release `ceremony-v1` | `b4c57ba144e834582de2c51f0fac8d84a0fe4a193daaf91eef0848cb9771bc77` |
| `verification_key.json` | release `ceremony-v1`, and `tests/deployed/vk.json` | `4af9cb3b17365905542ede9ba95eb18636048daad5d5dcb8235a49e65e1b1ce6` |
| `pot_final.ptau` | release `ceremony-v1` | `5fd208c80da266db9b2710137181eda8d0cdd76c91ca98e763ff4ac1701fe911` |
| `main.wasm` | release `ceremony-v1` | `3afe2a0b6233f378f9aaa4ce4bbfb478c484f0307290ffe775b0e26bdfe462ba` |
| `main.r1cs` | release `ceremony-v1` | `df0c5adb20e1dc21d4a005c176b4f208daac9cffba1b185508fca7a808fa23b4` |
