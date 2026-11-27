# Caatinga friction log

Every issue hit while building on `@caatinga/cli` 3.14.0 (macOS 26 / Apple silicon, Node 22, bun 1.x,
Stellar CLI 30.0.1, circom 2.2.3 from cargo). Dated 2026-11-27.

## 1. `ctg zk build` does not run on Apple silicon (blocking)

```
$ npx ctg zk build eligible_vote
  No pinned checksum for circom asset: circom-macos-arm64
  Code: CAATINGA_ZK_UNSUPPORTED_PLATFORM
  Hint: Install circom 2.x manually and ensure it is on PATH.
```

Cause (`packages/zk/src/install/lazy-install-zk-tools.ts`): `CIRCOM_SHA256` has only `circom-linux-amd64`
and `circom-macos-amd64`; `ensureCircom()` throws before any PATH lookup. The hint is therefore wrong:
a circom on PATH is never used. iden3/circom v2.1.9 publishes no macOS arm64 asset, and the amd64 binary does not
run here (`arch -x86_64 /usr/bin/true` fails: no Rosetta).

Workaround used: `scripts/enable-macos-arm64.sh` adds a SHA-256 for `circom-macos-arm64` to the installed
`@caatinga/zk` dist and seeds `~/.caatinga/zk-tools/circom/2.1.9/circom-macos-arm64` with the cargo-built circom.
Must be re-run after every install. Suggested fix: consult PATH (and an env override such as `CAATINGA_CIRCOM`) before
the pinned download.

## 2. `ctg zk init` in an existing empty directory fails

```
$ cd duplicata-zk && npx ctg zk init
  No caatinga.config.ts found in the current directory. Run `ctg zk init <projectName>` to create a new project.
  Code: CAATINGA_UNEXPECTED_ERROR
```

The no-argument form is documented as "add ZK files to the current project" but needs an existing config. Also the code is
`UNEXPECTED_ERROR` for an expected condition. Workaround: `ctg zk init duplicata-zk` from the parent directory (it reuses an
existing folder).

## 3. Circuit path and name are fixed to the template

`ctg zk init` writes `circuits/main.circom` and scripts that say `zk build main`. A circuit in `circuits/<name>/main.circom`
works by changing `zk.circuits.<name>.path`, but `package.json` scripts are not updated and the entry file must still be
called `main.circom`.

## 4. No include path for circom

`ctg zk build` runs `circom main.circom --r1cs --wasm --sym -p bls12381` without `-l`. Libraries must be included by relative path
(`include "../../node_modules/circomlib/circuits/comparators.circom";`). Changes to an included library do not change the
circuit source hash (`hashCircuitSources` hashes only the circuit folder).

## 5. circomlib Poseidon is BN254-only

circomlib 2.0.5 `poseidon_constants.circom` was generated for `0x30644e72...f0000001` (BN254). It compiles under
`-p bls12381` but is not Poseidon for that field. Used `poseidon-bls12381-circom` 1.0.0 instead (see `circuits/lib`).

## 6. BN254 is rejected at config validation

```
$ sed -i '' 's/curve: "bls12381"/curve: "bn254"/' caatinga.config.ts && npx ctg zk build eligible_vote
  caatinga.config.ts is invalid.
  Code: CAATINGA_INVALID_CONFIG
  Hint: zk.circuits.eligible_vote.curve: Invalid input: expected "bls12381"
```

Documented (`docs/zk.md`, "BN254: out of scope") but the error does not say that it is a scope decision.

## 7. Public-signal order and encoding are undocumented in the CLI output

snarkjs puts outputs first, then public inputs in declaration order. `ctg zk prove` prints no signals; they are only in
`.artifacts/zk/<circuit>/public.json`. For `eligible_vote` the order is
`nullifier, root, election_id, vote, min_birth_cutoff_days, required_nationality, today_days`. `ctg zk invoke` passes them as
decimal strings to `verify_proof --pub_signals [...]` (type `Array<u256>`); no scalar-field range check exists
client-side (upstream issue #339).

## 8. `ctg zk invoke` cannot simulate and the cost flag prints nothing

`ctg zk invoke` always sends. `stellar contract invoke --send=no --cost -- verify_proof ...` returned `true` and no cost on
Stellar CLI 30.0.1. The `--cost`/`--send` flags must precede `--`, otherwise: `error: unexpected argument '--cost' found`.
Workaround: build-only plus RPC `simulateTransaction`, see `docs/costs.md`.

## 9. Version warnings on every command

```
Warning: Stellar CLI 30.0.1 is newer than the last-tested 28.0.0; proceeding without compatibility guarantees.
Warning: @stellar/stellar-sdk 16.4.1 is newer than the last-tested 16.0.1; binding output may differ.
```

Also, `stellar` prints `A local config was found at "~/.stellar" but is no longer read` on every call, and that text is
captured into the Caatinga error hint when a command fails, burying the real error.

## 10. Failure surface of `ctg zk invoke` when a wrapper prints to stdout

When the `stellar` child printed extra lines before `true`, ctg reported
`Verifier returned <extra text>true.` with `CAATINGA_ZK_VERIFICATION_FAILED`: the result is compared by string, not parsed.

## 11. Generic scaffold noise

`ctg zk init` brings a full Vite/React wallet frontend (403 packages). `bun install` prints
`Blocked 1 postinstall` (esbuild) and works regardless. `pnpm-workspace.yaml` is carried along although bun/npm ignore it.
The `package.json` `test` script runs the template verifier tests only.

## 12. Verifier template security (already known, not fixed here)

`verify_proof(vk, proof, pub_signals)` takes the verification key from the caller and returns `Ok(false)` for an invalid
proof. Hardening is a separate work item (pinned VK, scalar check, error on false).

## 13. No snarkjs-to-Soroban conversion, and the template reduces signals mod r

Nothing in `ctg zk` converts `proof.json` / `verification_key.json` into the Soroban byte layout, except the
`ctg zk invoke` path that sends decimal strings. A contract that wants to check inputs before conversion needs the
bytes. Layout (verified by running real proofs): Fr 32 B big-endian; G1 `X||Y` 96 B; G2 `X.c1||X.c0||Y.c1||Y.c0`
192 B (snarkjs prints `[c0, c1]`, so the halves swap). Reference converter: `tests/attack-matrix/src/support.rs`.
The template takes `Vec<Fr>` and builds it with `Fr::from_u256`, which reduces mod r: `n` and `n + r` verify
identically (#339). Reproduced in the test `negative_control_template_verifier_accepts_the_alias`.

## 14. circom orders outputs before public inputs: root-first needs inputs, not outputs

The interface fixed for this project is `[root, nullifier, election_id, ...]`. circom 2.x emits outputs first and
public inputs after, in declaration order, so a circuit with `nullifier` as an output yields `[nullifier, root, ...]`
(item 7). Circuit v1 declares `root` and `nullifier` as the first two public INPUTS and constrains them to equal the
computed values, so `public.json` is already root-first and no output exists. The attack-matrix fixtures were first
built from a stand-in circuit with `root` as an output; they are now generated from the real circuit in
`circuits/eligible_vote` (`tests/attack-matrix/fixtures/gen.sh`, needs `ctg zk build` first). The order is asserted in
`registrar/circuit.test.ts`.

## 15. Template verifier has an admin `upgrade`, which undoes a pinned key

The template stores an admin and exposes `upgrade(new_wasm_hash)`. Whoever holds the admin key can replace the code,
and with it the embedded key, so "pinned VK" is only as strong as the admin. The hardened verifier drops admin and
upgrade; redeploy instead. Open point: `ctg zk build --embed-vk` rewrites `src/vk.rs`, which the hardened verifier no
longer has (key is a constructor argument). Not verified how `ctg deploy` passes a struct argument in `deployArgs`.

## 16. soroban-sdk versions diverge across the template and the Poseidon crate

Template pinned 27.0.6, Poseidon parity crate 28.0.0, Caatinga last-tested 28.0.0 (item 9). All crates here now use
28.0.0. The 28 SDK deprecates `Events::publish` and `update_current_contract_wasm`; the template still uses the latter.
## 17. `ctg zk build` with a size-15 ptau takes about 8 minutes on Apple silicon

For an 8.5k-constraint circuit the dev ceremony (`powersoftau prepare phase2` plus the Groth16 setup) dominates the build. The
ptau is cached, but a changed circuit reruns the zkey setup. Single-threaded snarkjs steps run for minutes with no progress output
beyond the first line.

## 18. Zkey and artifact names are not documented

The final proving key is `.artifacts/zk/<circuit>/circuit_final.zkey` (not `main_final.zkey`); `prove.json` records only
`inputHash`, `vkHash` and the signal count. Test harnesses must hard-code these names.
