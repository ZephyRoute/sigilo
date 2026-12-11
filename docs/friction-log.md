# Caatinga friction log

Every issue hit while building on `@caatinga/cli` 3.14.0 (macOS 26 / Apple silicon, Node 22, bun 1.x,
Stellar CLI 30.0.1, circom 2.2.3 from cargo). Dated 2026-11-27. The project now runs on `@caatinga/cli` 3.16.0;
entries resolved upstream since then say so in their heading.

## 1. `ctg zk build` does not run on Apple silicon (blocking; fixed upstream by our PR)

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

Workaround used on 3.14.0: a local script added a SHA-256 for `circom-macos-arm64` to the installed `@caatinga/zk`
dist and seeded Caatinga's tool cache with the cargo-built circom, rerun after every install.

Resolved: we reported it as [Dione-b/caatinga#374](https://github.com/Dione-b/caatinga/issues/374) and sent the fix,
[Dione-b/caatinga#375](https://github.com/Dione-b/caatinga/pull/375) (merged 2026-11-27): when no release asset is pinned
for the platform, `ctg zk build` falls back to the circom on PATH or to `CAATINGA_CIRCOM`. Sigilo moved to 3.16.0 and
deleted the workaround script; on Apple silicon the build now prints
`No pinned circom release for darwin-arm64; using circom 2.2.3 from circom` and takes about 16 seconds with a cached
powers-of-tau file.

## 2. `ctg zk init` in an existing empty directory fails

```
$ cd sigilo && npx ctg zk init
  No caatinga.config.ts found in the current directory. Run `ctg zk init <projectName>` to create a new project.
  Code: CAATINGA_UNEXPECTED_ERROR
```

The no-argument form is documented as "add ZK files to the current project" but needs an existing config. Also the code is
`UNEXPECTED_ERROR` for an expected condition. Workaround: `ctg zk init sigilo` from the parent directory (it reuses an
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

Superseded: the order below is circuit v0. Circuit v1 puts `root` first and `nullifier` second (entry 14 and `docs/circuit.md`).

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

For a circuit with 3,397 non-linear constraints (8,559 wires) the dev ceremony (`powersoftau prepare phase2` plus the Groth16 setup) dominates the build. The
ptau is cached, but a changed circuit reruns the zkey setup. Single-threaded snarkjs steps run for minutes with no progress output
beyond the first line.

## 18. Zkey and artifact names are not documented

The final proving key is `.artifacts/zk/<circuit>/circuit_final.zkey` (not `main_final.zkey`); `prove.json` records only
`inputHash`, `vkHash` and the signal count. Test harnesses must hard-code these names.

## 19. `ctg zk build --embed-vk` is incompatible with an immutable verifier; struct deployArgs work as JSON

`--embed-vk` writes `contracts/verifier/src/vk.rs` (10.5 KB, `embedded_vk(env)`) and its warning tells you to `ctg upgrade`
the verifier, which needs the admin and upgrade entrypoint that the immutable design removes. Not used. What works: `deployArgs` values are
passed verbatim after `--`, and the Stellar CLI accepts a JSON object for a struct, so
`deployArgs: { vk: '{"alpha":"<hex>",...}' }` deploys the key as a constructor argument (`scripts/vk.ts`, `docs/deploy.md`).
The on-chain `vk_hash` matched the locally computed hash. Caatinga stores the whole JSON in `caatinga.artifacts.json`
(`resolvedDeployArgs`), which is gitignored.

## 20. `ctg deploy` needs `caatinga.artifacts.json` to exist

On a fresh checkout `ctg deploy election --network testnet --source <id>` fails with `CAATINGA_ARTIFACT_NOT_FOUND`
("Run ctg init, or create the artifacts file before deploying"). The file is gitignored here, so it is created by hand as
`{"version":2,"project":"sigilo","networks":{}}` (the demo script does this). `ctg init` was not tried because it may
rewrite the config.

## 21. `ctg zk prove` has no input flag; generated witness code breaks in an ESM project

`ctg zk prove` reads only `circuits/<name>/input.json`, so scripts must overwrite the tracked file and restore it. The
generated `main_js/generate_witness.js` is CommonJS and fails with "require is not defined in ES module scope" when run from
a project whose `package.json` has `"type": "module"`; fixtures/gen.sh copies `main_js` next to a `{"type":"commonjs"}`.

## 22. Stellar CLI behaviour that matters for an end-to-end script (30.0.1)

- A failed simulation prints `error: transaction simulation failed: HostError: Error(Contract, #N)` and submits nothing, so
  contract-level rejections have no transaction hash.
- `set_root` signed by a non-registrar identity never reaches the network: the CLI stops with `Missing signing key for
  account <registrar>`. The on-chain verdict is obtained by building the transaction with `--build-only` as the attacker and
  calling `simulateTransaction` with `authMode: "enforce"`, which returns `Error(Auth, InvalidAction)`.
- `--build-only` prints the unsigned XDR on stdout; the transaction hash and explorer link appear only on stderr after send.
- Caatinga warns that Stellar CLI 30.0.1 and `@stellar/stellar-sdk` 16.4.1 are newer than the last-tested 28.0.0 and 16.0.1.
  Deploy, build and bindings worked regardless.

## 23. The first vote after a deploy pays rent for the verifier instance

`cast_vote` extends the TTL of the election instance and, through the cross-contract call, of the verifier instance (which
holds the 3.7 KB key). On a fresh deployment the first vote is much more expensive than later ones (docs/costs.md). The
rent part varied between runs on the same day, so it is reported as a range.


## 24. `ctg zk import-ceremony` and `verify-ceremony` (3.16.0): worked, two notes

What worked: importing an external ceremony took one command and failed loudly on the things that matter. It checks the
signal count and curve against the compiled circuit, pins the SHA-256 of the zkey, verification key, r1cs, wasm and ptau in
`ceremony.json`, and `verify-ceremony` reruns `snarkjs zkey verify` against the final powers of tau. That is exactly the
check a reviewer would otherwise have to script (`docs/ceremony.md`).

Two notes:

- The manifest records `"type": "mpc-multi-party"` for any imported ceremony, including ours, whose `--participants` is 1.
  A reader of `ceremony.json` alone could take the type as a claim. Suggested fix: derive the label from `--participants`,
  or name the type after the source (`imported`) and keep the participant count as the only trust statement.
- `--participants` is free text from the importer and is printed back as provenance. The CLI already says it is "recorded
  at import, not independently checked"; the same sentence in `ceremony.json` itself would carry that caveat to whoever
  reads the file without the CLI.

## 25. 3.16.0 moved the snarkjs cache directory, and a test silently passed for the wrong reason

`ctg zk build` on 3.16.0 installs snarkjs under `~/.caatinga/zk-tools/snarkjs-0.7.5-locked/` instead of
`snarkjs-0.7.5/`. Our circuit test looked for the old path, fell back to a global `snarkjs` that CI does not have, and every
spawn failed. Valid inputs then failed, which CI caught, but every negative test ("underage fails", "expired fails") passed
because a failed spawn looked like a refused witness. Fixed on our side: the test uses the repository's pinned snarkjs and
throws when the binary cannot start (`registrar/circuit.test.ts`). Suggested fix upstream: expose the resolved tool paths
(for example `ctg zk doctor --json`) so projects do not hard-code cache layouts.

## 26. The verifier template cannot range-check signals typed as `Fr`

While fixing issue #339 upstream ([Dione-b/caatinga#399](https://github.com/Dione-b/caatinga/pull/399)) we found that
`soroban-sdk` 27 reduces a `Bls12381Fr` modulo `r` when it is built or deserialized, so a contract that receives
`Vec<Fr>` only ever sees the reduced value and cannot tell `x` from `x + r`. The issue's own reproduction
(`Fr::from_u256(33 + r)`) reduces to 33 before the call. The check is only possible on the raw value: the PR takes
`Vec<U256>` (the contract spec already encodes `Fr` as `u256`, so the on-chain interface is unchanged) and converts after
the range check. Sigilo's contracts take 32-byte big-endian `BytesN<32>` for the same reason.
