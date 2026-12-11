# eligible_vote circuit (v1)

Circom 2.x, Groth16, BLS12-381 scalar field. Source: `circuits/eligible_vote/main.circom`.
Hash: Poseidon (x^5, circom-style sponge) from `poseidon-bls12381-circom@1.0.0`, wrapped in `circuits/lib/poseidon_bls12381.circom`.

## Public signals

Exactly 7, in this order (the interface shared with the contracts):

| # | Signal | Meaning |
|---|---|---|
| 0 | `root` | Merkle root published by the registrar |
| 1 | `nullifier` | `Poseidon2(secret, election_id)` |
| 2 | `election_id` | |
| 3 | `vote` | `0 .. 7` (`VOTE_BITS = 3`) |
| 4 | `min_birth_cutoff_days` | holder's `birth_days <= this` |
| 5 | `required_nationality` | `0` means any nationality |
| 6 | `today_days` | `expiry > this` |

`root` and `nullifier` are public inputs (not outputs) constrained to equal the computed values. Circom lists outputs before inputs, so declaring them as inputs in this order is what puts `root` at index 0 and `nullifier` at index 1. The order is asserted in `registrar/circuit.test.ts` against `public.json`. Field elements are 32-byte big-endian on the wire.
Dates are days since 1900-01-01.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/public-signals-dark.svg">
  <img alt="The seven public signals in order, with the party that originates each one (registrar, voter, election parameters or ledger) and the check cast_vote applies to it." src="diagrams/public-signals.svg">
</picture>

## Private inputs

`secret`, `birth_days`, `nationality` (ISO 3166-1 numeric), `expiry`, `path_siblings[10]`, `path_index[10]`.

## Hashing

| Value | Definition | State width |
|---|---|---|
| `c` | `Poseidon1(secret)` | t = 2 |
| `leaf` | `Poseidon4(c, birth_days, nationality, expiry)` | t = 5 |
| node | `Poseidon2(left, right)` | t = 3 |
| `nullifier` | `Poseidon2(secret, election_id)` | t = 3 |

Different arities use different state widths, so a leaf, a node, a commitment and a nullifier cannot be confused with each other.
At each level `path_index[i]` (boolean-constrained) says whether the running node is the right child; the pair is ordered accordingly.
Empty leaves are `0`; the registrar pads with the zero-subtree roots (`registrar/merkle.ts`).

## What is proven

1. The prover knows `secret` and a credential `(birth_days, nationality, expiry)` whose leaf is in the tree with root `root`.
2. `birth_days <= min_birth_cutoff_days`, `expiry > today_days`, and `required_nationality == 0 || nationality == required_nationality`.
3. `nullifier` is the Poseidon hash of the same `secret` and `election_id`.
4. `vote < 8`, plus a binding constraint `vote_sq <== vote * vote`.

Soundness of comparisons: `birth_days`, `expiry`, `min_birth_cutoff_days` and `today_days` are forced into 32 bits with `Num2Bits(32)` before `LessThan(33)` / `LessEqThan(33)`, so no field wraparound can satisfy them. `nationality` and `required_nationality` are 16-bit; `vote` is 3-bit.

## What is not proven

- That the credential reflects a genuine identity document. The registrar checks the document off-chain and is trusted for eligibility (not for anonymity).
- That `root` is the current or a legitimate root. The election contract must check it against the registrar's published roots.
- That `today_days` and `min_birth_cutoff_days` are correct. They are public inputs; the election contract must derive or check them from ledger time and the election parameters.
- That `vote` is a valid option for a given election (the circuit only bounds it to 0..7; the contract checks the election's option count).
- That public signals are canonical field elements. The circuit cannot see that a signal was passed as `n + r`; the contract must reject values >= r.
- Vote privacy beyond the anonymity set of the tree, network metadata, coercion or receipt-freeness.
- A trustless setup: `ctg zk build` runs a single-party dev ceremony; the deployed key comes from the ceremony in `docs/ceremony.md`, whose contributions so far are from one team member. Anyone holding every contribution's toxic waste can forge proofs.

## Size

Measured with circom 2.2.3 (`-p bls12381`) on Apple silicon:

- non-linear constraints: 3,397; linear: 5,154; wires 8,559; 7 public inputs, 24 private inputs
- dev powers of tau size 15 (2^15 constraint capacity)
- `ctg zk prove`: about 2 s wall clock including witness generation
- `ctg estimate verify`: 7 public signals, 65.42M CPU instructions (16.4% of the 400M limit), 294 KB memory

Rebuild: `ctg zk build eligible_vote`, `ctg zk prove eligible_vote`.
Regenerate the demo input: `bun registrar/cli.ts demo --out circuits/eligible_vote/input.json`. Tests: `bun test registrar`.
