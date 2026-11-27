# Verification cost (Groth16, BLS12-381)

Circuit: `circuits/eligible_vote` v0, 7 public signals, 1 private-input set (see README).
Verifier: Caatinga `zk-starter` verifier (dynamic VK), `@caatinga/cli` 3.14.0, `soroban-sdk` 27.0.6.
Measured on Stellar testnet on 2026-11-27.

## Numbers

| Source | CPU instructions | Memory | Resource fee | Notes |
|---|---:|---:|---:|---|
| `ctg estimate verify eligible_vote` (model) | 65,420,000 (16.4% of 400M) | 294 KB (0.7% of 40 MiB) | n/a | Fitted to Caatinga benchmarks; depends only on the signal count |
| `simulateTransaction` of the real `verify_proof` call | 69,248,608 (17.3% of 400M) | not reported by RPC | 32,083 stroops (0.0032083 XLM) | RPC `transactionData.resources.instructions` and `minResourceFee`; no disk reads or writes |
| Caatinga docs reference (4 signals / 16 signals) | 53,785,599 / 96,462,864 | | 26,528 / 43,137 stroops | `docs/zk.md#cost-reference` in the Caatinga repo, measured 2026-10-16 |

The real simulation is about 5.8% above the model, which is within the margin the
model rounds up to. At 7 public signals one verification uses roughly one sixth of the
per-transaction CPU limit, so the budget leaves room for an election contract that
does storage writes and a nullifier check in the same transaction. Cost grows by about
3.56M instructions per public signal; the pairing check is a fixed ~40.5M.

A real `ctg zk invoke` against the deployed verifier returned "Proof verified"
for the valid proof (testnet, throwaway friendbot account).

## How to reproduce

`ctg zk invoke` always submits. To get the simulation numbers, build the transaction
without sending it and simulate over RPC:

1. Put a shim named `stellar` first on `PATH` that rewrites the `contract invoke ... -- verify_proof` call to add
   `--build-only` before the `--` and writes the XDR to a file.
2. Run `ctg zk invoke eligible_vote --network testnet --source <throwaway>`.
3. POST the XDR to `https://soroban-testnet.stellar.org` with method `simulateTransaction`.
4. Decode `result.transactionData` with `stellar xdr decode --type SorobanTransactionData --input single-base64 --output json`
   and read `resources.instructions`; `result.minResourceFee` is the fee.

`stellar contract invoke --send=no --cost` printed no cost output with Stellar CLI 30.0.1 (see friction log).

## Caveats

- The model and simulation exclude the election contract, so the full vote transaction will cost more.
- Fees move with network settings. An archived verifier instance adds a restore fee.
- Mainnet limits are the same 400M instructions and 40 MiB per transaction (see Caatinga docs). No mainnet transaction was run.
