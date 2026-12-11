# On-chain cost of `cast_vote` (election + hardened verifier, circuit v1)

Measured on Stellar testnet on 2026-11-27 with `bun run demo:testnet` (`docs/testnet-transcript.md`): circuit v1, 7 public
signals, election contract calling the immutable verifier. Method: build the transaction with `stellar contract invoke
--build-only`, POST it to `simulateTransaction` on `https://soroban-testnet.stellar.org`, decode `transactionData`
(`SorobanTransactionData.resources`), then send it and read `feeCharged` and the Soroban meta from `getTransaction`.

| Vote | Simulated instructions | Write bytes | Footprint (read-only / read-write) | Simulated min resource fee | Fee charged on chain |
|---|---:|---:|---|---:|---:|
| Voter 1, first vote after deploy | 70,222,634 (17.6% of 400M) | 236 | 5 / 2 | 2,800,413 stroops | 2,434,625 stroops (0.2435 XLM) |
| Voter 2, steady state | 70,221,235 (17.6% of 400M) | 236 | 5 / 2 | 399,209 stroops | 346,616 stroops (0.0347 XLM) |

A second run on 2026-12-11 with the ceremony key (`docs/testnet-transcript.md`) measured the same instructions (70,238,949 and
70,237,654) and charged 3,907,400 stroops (0.39 XLM) for the first vote and 540,339 stroops (0.054 XLM) in steady state; the
difference is rent (512,303 stroops of the steady-state fee), which follows network state.

Fee composition of the charged fee: non-refundable resource fee 27,481 stroops (instructions, bytes, events); the rest is
refundable and almost all rent (`rentFeeCharged` 2,406,594 for voter 1 and 318,585 for voter 2). The first vote pays more
because `cast_vote` extends the TTL of the election instance and of the verifier instance (3.7 KB with the key) to 60 days
once their TTL drops under 30 days; after that only the new nullifier and tally entries pay rent. A previous run the same
day charged 76,524,515 stroops (7.65 XLM) for the first vote, of which rent was 76,496,488, so the first-vote rent moves with
network state (`docs/friction-log.md` 23). Treat rent as variable and instructions as stable: 70.2M instructions, about 1.0M
above the verifier-only simulation below.

Instructions are 17.6% of the per-transaction limit; the election logic around the pairing check (storage, canonical
checks, nullifier) adds about 1M instructions on top of the verifier.

# History: verification cost of the template verifier (circuit v0, superseded)

Superseded. This section records the first measurement, taken before the election contract and circuit v1 existed. The
current numbers are the `cast_vote` table above; this section is kept as the verifier-only baseline.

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

- The template numbers above exclude the election contract; see the `cast_vote` section for the full vote transaction.
- Fees move with network settings. An archived verifier instance adds a restore fee.
- Mainnet limits are the same 400M instructions and 40 MiB per transaction (see Caatinga docs). No mainnet transaction was run.
