# Reviewing Sigilo: claims and the evidence for each

Every substantive claim in the README, the threat model and the web docs, mapped to where it is true, a command that checks it, and the result.
Commit under review: see `git log -1`. Runs below were made on 2026-11-27 on macOS (Apple silicon), Rust 1.99.1, bun 1.4.5 and 1.3.14, Node 22, with a fresh `npx ctg zk build eligible_vote`.

Status values:

- **CI**: a step in `.github/workflows/ci.yml` runs it on every push and pull request. CI covers: fmt, clippy and tests for five crates, WASM build and size, `bun scripts/circuit-manifest.ts --check`, `bun test registrar` after a real circuit build, and a web job (`tsc`, `bun test tests/web`, `bun run build`, `python3 docs/diagrams/build.py --check`).
- **Local**: run by the reviewer of this guide, output recorded here.
- **Not verified**: no command or run backed it in this pass; the note says why.

Test counts are deliberately not written down; "pass" means the runner reports 0 failed.

## 1. Quick reproduction

```sh
bun install --frozen-lockfile
for m in contracts/verifier contracts/election tests/attack-matrix tests/poseidon-host tests/template-verifier; do
  cargo +1.99.1 test --manifest-path "$m/Cargo.toml"
done
bun test registrar && bun scripts/circuit-manifest.ts --check
```

Optional full path (circuit build, browser-library tests): see [AGENTS.md](../AGENTS.md).

## 2. Claim to evidence

| # | Claim | Where it is true | Command or link that checks it | Expected result | Status |
|---|---|---|---|---|---|
| 1 | The circuit is original and proves Poseidon Merkle membership at depth 10 | `circuits/eligible_vote/main.circom:42` (template), `:117` (`EligibleVote(10, 3)`), `:101-108` (levels); `docs/circuit.md` | `bun test registrar` after `npx ctg zk build eligible_vote` | `registrar/circuit.test.ts` runs (no skip) and 0 fail: valid input proves and verifies, tampered inputs fail | CI (real build) and Local (full suite passed, no skips) |
| 2 | Nullifier is `Poseidon2(secret, election_id)` | `main.circom:110-114`; `registrar/poseidon.ts` | `bun test registrar`; `tests/web` Poseidon parity; `(cd tests/poseidon-host && cargo test)` for parity with the Soroban host | pass | CI (registrar, poseidon-host) and Local (all three) |
| 3 | Age, nationality and expiry predicates with sound range checks | `main.circom:62-83`: 32-bit `Num2Bits`, `LessEqThan(33)` at `:71-74`, `LessThan(33)` at `:77-80`, nationality at `:83` | `bun test registrar` (boundary tests: birth exactly on the cutoff, expiry equal to today fails) | pass | CI and Local |
| 4 | Constraint size "3,397 non-linear" | `docs/circuit.md`, README | `node ~/.caatinga/zk-tools/snarkjs-0.7.5/node_modules/snarkjs/build/cli.cjs r1cs info .artifacts/zk/eligible_vote/main.r1cs` | total constraints 8551 = 3,397 non-linear + 5,154 linear (the tool prints only the total) | Local (total matches the documented sum; the split itself is printed by circom at compile time and was not re-read) |
| 5 | Exactly 7 public signals in the order root, nullifier, election_id, vote, min_birth_cutoff_days, required_nationality, today_days | `main.circom:117`; `contracts/election/src/lib.rs:35-42` (`SIG_*`); `docs/circuit.md` | `bun test registrar` (asserts order against `public.json`); `tests/web/deployed.test.ts`; `cat tests/deployed/public.json` (7 values, index 2 is `7`, index 5 is `76`) | pass | CI and Local |
| 6 | Verifier rejects non-canonical public signals (value >= r) | `contracts/verifier/src/lib.rs:36-48` (`FR_MODULUS_BE`, `is_canonical_fr`), used at `:148`; election `contracts/election/src/lib.rs:400` and `:324-328` | `cargo test --manifest-path contracts/verifier/Cargo.toml` (`rejects_a_non_canonical_alias_of_a_valid_signal` `test.rs:69`, `rejects_the_modulus_and_treats_r_minus_one_as_canonical` `:81`); attack matrix `non_canonical_nullifier_alias_cannot_bypass_the_double_vote_check` `matrix.rs:319`, `every_signal_position_is_range_checked` `:333` | pass | CI and Local |
| 7 | Verifier is immutable: key is a constructor argument, no setter, no admin, no upgrade | `contracts/verifier/src/lib.rs:94` (`__constructor`) is the only writer of the key; public entrypoints are `signal_count`, `vk_hash`, `verify_proof` | `grep -n "pub fn" contracts/verifier/src/lib.rs`; `grep -n "upgrade\|set_vk\|admin" contracts/verifier/src/lib.rs` (only the doc comment at `:6` matches); test `wrong_vk_proof_is_rejected_by_the_pinned_verifier` `matrix.rs:399` | four public functions; no match besides the comment; test passes | CI (test) and Local (grep, test) |
| 8 | Election pins one verifier: constructor requires 7 signals and the expected key hash | `contracts/election/src/lib.rs:205-209` (`VerifierSignalCountMismatch` 17, `VerifierKeyMismatch` 18) | election tests `constructor_requires_a_verifier_with_seven_signals` `test.rs:343`, `constructor_requires_the_expected_vk_hash` `:355`; matrix `election_refuses_a_verifier_with_the_wrong_key` `:623`, `..._wrong_signal_count` `:639` | pass | CI and Local |
| 9 | Root history: old roots stay valid, history only grows | `contracts/election/src/lib.rs:267-300` (`set_root`, `RootAt`, `KnownRoot`) | matrix `root_history_keeps_old_roots_valid` `matrix.rs:192` | pass | CI and Local |
| 10 | Roots freeze at `opens_at`; only the registrar can post | `lib.rs:267-272` (`require_auth`, then `timestamp >= opens_at` gives `RootsFrozen` 19) | election test `set_root_is_accepted_up_to_the_last_second_before_opens_at_and_frozen_from_opens_at` `test.rs:280`; matrix `roots_are_frozen_once_voting_opens` `:669`, `set_root_requires_the_registrar` `:464`; live: `docs/testnet-transcript.md` section 3 | pass; transcript shows `Error(Contract, #19) (RootsFrozen)` | CI, Local (tests), recorded on testnet |
| 11 | Nullifier set: a nullifier counts once, a failed vote writes nothing | `lib.rs:358-360` check, writes after the verifier call at `:373-380` | election tests `a_nullifier_is_recorded_once_and_the_replay_changes_nothing` `test.rs:194`, `a_rejected_proof_leaves_no_nullifier_and_no_tally` `:221`; matrix `nullifier_reuse_is_rejected` `:310` | pass | CI and Local |
| 12 | Tally per choice, choice below `choices` | `lib.rs:346-349`, `:375-378` | matrix `valid_proof_is_accepted_and_recorded` `:156`, `two_distinct_voters_both_count` `:166` | pass | CI and Local |
| 13 | Date rule: `today_days` must be in `[ledger_day, ledger_day + 1]`, `ledger_day = ledger_time / 86400 + 25567` | `lib.rs:350-354`, constants `:45` and `:51` | election test `today_days_must_be_the_ledger_day_or_the_next_one` `test.rs:494`; matrix `the_date_signal_follows_ledger_time` `:528` | pass | CI and Local |
| 14 | Voting window: before `opens_at` is `VotingNotOpen`, at or after `closes_at` is `VotingClosed` | `lib.rs:312-316` | election test `voting_window_is_open_at_opens_at_and_closed_at_closes_at` `test.rs:173`; matrix `votes_outside_the_window_are_rejected` `:515` | pass | CI and Local |
| 15 | Attack matrix (24 cases in `tests/attack-matrix/src/matrix.rs`, real proofs, fixtures committed) | the list in section 3 | `cargo +1.99.1 test --manifest-path tests/attack-matrix/Cargo.toml` | `test result: ok`, 0 failed | CI and Local |
| 16 | The unpinned template verifier accepts the attacker-key proof and the alias (negative control), the hardened one does not | `tests/template-verifier`; matrix `negative_control_*` `:353`, `:419` | `cargo +1.99.1 test --manifest-path tests/template-verifier/Cargo.toml`; matrix tests | pass | CI |
| 17 | Fixtures match the circuit sources | `tests/deployed/manifest.json` | `bun scripts/circuit-manifest.ts --check` | `circuit manifest OK` | CI and Local |
| 18 | Committed deployed key hashes to `53431539...ada9` and the committed proof verifies under it | `tests/deployed/{vk,proof,public}.json`; `scripts/vk.ts` | `bun -e 'import {vkHash} from "./scripts/vk.ts"; console.log(vkHash("tests/deployed/vk.json"))'`; `snarkjs groth16 verify tests/deployed/vk.json tests/deployed/public.json tests/deployed/proof.json` | hash printed equals `53431539c70b990d94f2fe22a43b46d8d87241401b3fdfbff0f159f5aaabada9`; `snarkJS: OK!` | Local (both); `tests/web/deployed.test.ts` pins it and runs in CI |
| 19 | The live testnet election and verifier are the ones in the README, with that key hash on chain | README "Deployed on Stellar testnet" | `bun scripts/audit-election.ts CANYULZ6NEBDHMS47MS6CSW2VBUB67JKAVRHKIO26FM5GKOYUVJECDJG` (read-only, no key) | `vk_hash()` `53431539...ada9 [MATCH]`; verifier WASM `0506bd43...af21 [MATCH]` and election WASM `89ff0439...5ce8 [MATCH]` against a local Rust 1.99.1 build; `signal_count()` 7; `root_count()` 2 (cohort and showcase roots) | Local on 2026-12-11, after the redeploy with the ceremony key |
| 20 | Testnet transcript 1 is real (`docs/testnet-transcript.md`), and each proof attack in it FAILED on the ledger with the expected contract error | transaction hashes in that file | `curl -s https://horizon-testnet.stellar.org/transactions/<hash>`; RPC `getTransaction` for the FAILED ones | see section 4 | Local (2026-12-12 run: valid votes successful, 5 attacks FAILED with `#15`, `#9`, `#15`, `#7`, `#14`) |
| 21 | Testnet transcript 2, anonymous vote (`docs/testnet-transcript-anonymous.md`): source account is a throwaway, not the registrar | same | Horizon for cast tx `bacb7559...` and `set_root` tx `41dc06ec...` | cast source `GAOC4JF7...` (ephemeral), `set_root` source `GBYT4WHR...` (registrar), different | Local |
| 22 | Anonymous submission code: fresh key, friendbot funding with backoff, no resend on contract rejection | `src/lib/anon.ts`; `docs/web.md` "Anonymous submission" | `bun test tests/web/anon.test.ts` (mocked network) | pass | Local (bun 1.3.14); the live path is the e2e transcript above. The browser UI was driven on 2026-11-30: an anonymous vote from the page was recorded and a second submit was refused with `NullifierUsed` (section 8). Freighter is Not verified |
| 23 | What stays linkable: funding transaction, timing, network metadata, public vote and nullifier | `docs/web.md` "What this hides and what it does not"; `docs/threat-model.md` "Submission metadata" | Horizon: the transaction source of `bacb7559...` is the funded one-time account and its funding is a public earlier transaction | consistent | Local for the source account; the rest is a design statement, not testable by command |
| 24 | Auditor page `#audit`: checks tally, total, unique, used, range, key hash, roots | `src/lib/audit.ts`, `src/lib/auditChain.ts`, `src/lib/eventPaging.ts`; `docs/web.md` "Auditor page" | `bun test tests/web/audit.test.ts`; run log in `docs/testnet-transcript-anonymous.md` ("Auditor") | pure checks pass; transcript lists every check as PASS | Local (unit tests). Driven in a browser on 2026-11-30 against three elections (section 8) |
| 25 | Attack lab `#lab`: simulates each attack against a live testnet election, nothing is submitted; recorded fallback labelled "Recorded run, not live" | `src/lib/lab.ts` (12 attack cases `:60-169` plus a control `:181`), `src/lib/lab.recording.json`, `src/lib/lab.target.json`; `docs/web.md` "Attack lab" | `bun test tests/web/lab.test.ts`; inspect `lab.recording.json` rows; `curl https://api.stellar.expert/explorer/testnet/contract/<lab election>` | catalog and attack construction pass; every recorded row has verdict `pass`; the lab election exists on testnet; its replay vote tx `c6ca59c6...` is successful on Horizon | Local. Live proving in the lab needs the zkey of the lab's build (`vkHash` `4a874ccc...` in `lab.target.json`), which a fresh build does not reproduce, so `scripts/record-attack-lab.ts` was not re-run. The page was driven in a browser on 2026-11-30: the recorded fallback without a zkey, and a live run of all 13 cases against a fresh lab election (section 8) |
| 26 | Cost per vote: about 70.2M CPU instructions (17.6% of 400M), 0.035 XLM steady state, first vote higher because of rent | `docs/costs.md` | Horizon `fee_charged` of the two cast transactions in transcript 1 | voter 1 `2434625`, voter 2 `346616` stroops, equal to the doc (0.0347 XLM) | Local for fees. Re-simulated on 2026-11-30 from the page: about 70.2M instructions; a later vote on a fresh election charged 400935 stroops (section 8) |
| 27 | Registrar is trusted for eligibility, uses synthetic data, refuses expired documents | `registrar/credential.ts:5`, `registrar/issue.ts:129`; `docs/registrar.md` | `bun test registrar` | pass | CI and Local |
| 28 | The deployed key comes from a two-phase ceremony closed by Stellar ledger beacons; every contribution so far is from one team member, so whoever holds all contribution secrets could forge proofs | `docs/ceremony.md`, `ceremony/transcript.json`, `docs/threat-model.md` "Trusted" | `bun scripts/ceremony.ts verify` after `gh release download ceremony-v1 --dir ceremony/out`; `npx ctg zk verify-ceremony eligible_vote` after `ctg zk import-ceremony`; `.artifacts/zk/eligible_vote/ceremony.json` gives `"type": "mpc-multi-party"` (Caatinga's label for any imported ceremony) with `"participants": 1` | as stated | Local (2026-12-11). The forging consequence is cryptographic background, not tested here |
| 29 | Contracts fit Soroban limits | CI step "WASM size report" | CI summary | each WASM under 131072 bytes | CI only |
| 30 | Types and diagrams are consistent | `tsconfig.json`, `docs/diagrams/build.py` | `bunx tsc --noEmit`; `python3 docs/diagrams/build.py --check` | no output; `diagrams are up to date` | Local; not in CI |

## 3. Attack matrix cases (`tests/attack-matrix/src/matrix.rs`)

Accepted paths: `valid_proof_is_accepted_and_recorded` (156), `two_distinct_voters_both_count` (166), `set_root_and_vote_emit_events` (174), `root_history_keeps_old_roots_valid` (192).
Rejected inputs: `garbled_proof_points_are_rejected_with_an_error` (208), `tampered_signals_fail_the_proof_and_record_nothing` (236), `signals_that_disagree_with_the_election_fail_before_the_proof` (264), `a_proof_for_one_election_does_not_replay_in_another` (292), `nullifier_reuse_is_rejected` (310), `non_canonical_nullifier_alias_cannot_bypass_the_double_vote_check` (319), `every_signal_position_is_range_checked` (333).
Key pinning: `wrong_vk_proof_is_rejected_by_the_pinned_verifier` (399), `the_pinned_key_is_identifiable_on_chain` (452), plus negative controls `negative_control_template_verifier_accepts_the_alias` (353) and `negative_control_template_accepts_a_proof_under_an_attacker_supplied_vk` (419).
Roots and time: `set_root_requires_the_registrar` (464), `set_root_rejects_a_non_canonical_root` (503), `votes_outside_the_window_are_rejected` (515), `the_date_signal_follows_ledger_time` (528), `roots_are_frozen_once_voting_opens` (669).
Deployment: `constructor_rejects_bad_parameters` (573), `election_deploys_against_the_verifier_whose_hash_it_expects` (615), `election_refuses_a_verifier_with_the_wrong_key` (623), `election_refuses_a_verifier_with_the_wrong_signal_count` (639).

## 4. Testnet spot checks

Horizon queried on 2026-11-27 (`https://horizon-testnet.stellar.org/transactions/<hash>`), all HTTP 200 and `successful: true`:

| Transcript | Transaction | Ledger | Source account | Fee charged | Matches the transcript |
|---|---|---|---|---|---|
| 1, `set_root` | `5588e74c...a894120a` | 5948764 | `GCHSJ2ZP...` (registrar) | 1063764 | yes (registrar identity) |
| 1, voter 1 `cast_vote` | `4e7e5158...ad003fd` | 5948782 | `GCHSJ2ZP...` | 2434625 | yes: ledger 5948782 and fee 2434625 as in the transcript |
| 1, voter 2 `cast_vote` | `38bcc454...4907b2ad` | 5948785 | `GCHSJ2ZP...` | 346616 | yes: ledger and fee |
| 2, anonymous `cast_vote` | `bacb7559...b99d66bdfd` | 5956550 | `GAOC4JF7...` (one-time account) | 2498987 | yes: ledger and fee |
| 2, `set_root` | `41dc06ec...31fb5395b` | 5956520 | `GBYT4WHR...` (registrar) | 1091286 | source is the registrar, as stated |

The rejected calls in `docs/testnet-transcript-anonymous.md` and in the lab are simulations, so they have no transaction hash. Since 2026-12-12, `bun run demo:testnet` also sends every proof attack to the ledger. Run of 2026-12-12, election `CDQUP3WRZLA474DDGJDOGBPCK65M3Z6MYQF4WH7O6O2KV6HVJEZVB6PN`, verifier `CDQEAZXL4GJA2HFKNQK5QHBU4OUGBSHFMYQEUQ7USXMHZ4C7UWBCWVH6`, checked with `getTransaction` on the public RPC (status and the contract error in the diagnostic events):

| Attack | Transaction | Status | Contract error |
|---|---|---|---|
| tampered vote signal | `8867095ed969581f3592cf28b61df3ffd47d34dc96fafe17b6ccb82f2e467bf1` | FAILED | `#15 InvalidProof` |
| other-election proof as is | `6e5031055b865233c643da6a1e59d66c522c52d789e4258fc273b40c18d1c66b` | FAILED | `#9 ElectionIdMismatch` |
| other-election proof relabeled | `97827ede8c262ebbdcd64e9d071128bb5692af246ad57973ac6ded38b1f35520` | FAILED | `#15 InvalidProof` |
| nullifier + r (issue #339) | `88bcb9127d383e4e901f8f3224c1fcc1b44537dad4a2b6197a44dc8a8c5405b0` | FAILED | `#7 NonCanonicalSignal` |
| replay after the vote counted | `d59085976033a207a196cc9b9970ebaa1f04cf50f512b2902d5330b7c07501c2` | FAILED | `#14 NullifierUsed` |

Non-registrar `set_root` and `set_root` after opening stay simulations: the first cannot be signed by the registrar, which is the point, and the second is covered by tests.

## 5. Not implemented, and not verified

Not implemented (also in README "Limitations"; the code only mentions them as disclaimers, for example `registrar/mrz.ts:3`):

- NFC reading of a document chip. The registrar consumes already-extracted fields.
- Passive authentication of a document signature (SOD) on chain or in the registrar.
- A multi-party trusted setup ceremony. The setup is one development contribution.
- A fee-bump relayer for production anonymous submission (design only in `docs/web.md`).
- Any mainnet deployment. No mainnet transaction was run.
- Per-person uniqueness beyond the registrar's discipline (the nullifier is per secret).
- An audit. The contracts are tested, not audited.

Not verified (after the 2026-11-30 pass in section 8):

- Freighter. Signing with a browser wallet needs a funded wallet and a person to approve it; the anonymous path does not use it.
- The upper end of the first-vote rent range (7.65 XLM), which depends on network state at the time. The instruction figure was re-simulated (section 8).
- Rejected-call transcript lines, which are simulations without transaction hashes.

## 6. Findings from this pass

- The README "10-minute path" listed per-crate expected test counts, and the election count was stale. These were removed; run the crates and read `test result: ok`.
- The proof committed in `tests/deployed` is the default `ctg zk prove` demo input (`today_days` 46355, which is 2026-12-01), not one of the votes cast on testnet. It verifies under the deployed key; it was never submitted.
- `bun test tests/web` with `public/zk` present fails two tests on bun 1.4.5 and passes on bun 1.3.14. Root cause and workaround are in [AGENTS.md](../AGENTS.md#build-and-test-commands). A failing witness in `snarkjs.wtns.calculate` leaves its file handle open; the failure is reported on whichever test is running when the handle is garbage collected.
- `registrar/circuit.test.ts` skips when the zkey is older than the circuit sources (by file modification time). A checkout newer than an old build skips silently with a message; rebuild to run it.

## 7. Local command log (2026-11-27)

| Command | Result |
|---|---|
| `cargo +1.99.1 fmt --check`, `clippy --all-targets -D warnings`, `test` per crate, after `cargo clean` of that crate, `CARGO_TARGET_DIR` set to a scratch directory | all five crates: fmt clean, clippy clean, `test result: ok` with 0 failed |
| `bun test registrar` without circuit build | 0 fail; `circuit.test.ts` skipped with the message "no build output in .artifacts/zk/eligible_vote" |
| `npx ctg zk build eligible_vote`, `npx ctg zk prove eligible_vote` | built in about one minute with the powers-of-tau file cached |
| `bun test registrar` with the build | 0 fail, no skips |
| `bun run web:artifacts`, `bun test tests/web` on bun 1.4.5 | 2 fail (FileHandle error), rest pass |
| `npx bun@1.3.14 test tests/web` | 0 fail |
| `bun test tests/web` without `public/zk` | 0 fail; real-witness tests skipped |
| `bunx tsc --noEmit` | no output |
| `bun scripts/circuit-manifest.ts --check` | `circuit manifest OK` |
| `python3 docs/diagrams/build.py --check` | `diagrams are up to date` |
| `snarkjs groth16 verify tests/deployed/...` | `OK!` |
| `bun scripts/audit-election.ts CAFYOFJG...` | `vk_hash()` MATCH, `signal_count()` 7 |

## 8. Verification pass (2026-11-30)

This pass closes the items section 5 listed as not verified on 2026-11-27, except Freighter. Windows host; contracts and
circuit built in Linux containers (Docker, `rust:1.99.1-bookworm`).

### WASM of the deployed contracts

Each deployed WASM was fetched with `stellar contract fetch --id <id> --network testnet` and compared with
`stellar contract build` (Stellar CLI 30.0.1 with the checksum CI uses, Rust 1.99.1) at several commits.
`scripts/audit-election.ts` prints the same deployed hashes.

| Contract | Deployed WASM SHA-256 | Bytes | Byte-identical build |
|---|---|---:|---|
| Verifier of transcript 1, transcript 2 and the lab (`CAFHPWRN...`, `CCJNHAZM...`, `CAF6ZPAS...`) | `0506bd43b1163690db3ce66fe773d7bc3961d1e081f117e5f679342510cfaf21` | 7054 | `main`, and every commit back to `07eddbd` (the verifier did not change) |
| Election of transcript 2 and of the lab (`CBNAHQAN...`, `CA3HZD3X...`) | `89ff0439b86b57213ca6bb975c289d9c5a93af65ae4a1b2252943dcc48f35ce8` | 10201 | `main` (also `0b43594` and `1820105`) |
| Election of transcript 1 (`CAFYOFJG...`) | `f5fa0c66118c8a2e50deed29098e6c9a824a19ccf9f8e49b0d1a661e10325982` | 9898 | `07eddbd` |

Consequence: the election in `docs/testnet-transcript.md` runs the code from before `b3707d5` (constructor guards against the
circuit ranges) and `0b43594` (root TTL renewed on vote, `today_days` before the ledger day refused). The transcript shows what
that code does; the current election code is the one deployed for transcript 2 and the lab. Run against transcript 1 with a build
of `main`, `scripts/audit-election.ts` prints `DIFFERS` for the election, as expected.

### Browser

`bun run dev` with `public/deployments.json`, driven in Chrome.

| Page | Target | Result |
|---|---|---|
| `#audit` | transcript 1 election `CAFYOFJG...` | 7 pass, 0 fail, 0 not conclusive; the key check matches `tests/deployed/vk.json` |
| `#audit` | lab election `CA3HZD3X...` | 6 pass, 1 fail: the key check, expected, because the lab verifier pins its own key (`4a874ccc...`) |
| `#lab` without `public/zk` | lab election `CA3HZD3X...` | "Recorded run, not live" banner; 13 of 13 recorded cases as expected |
| `#lab`, live | fresh lab election `CDK7V5EYYVGHN4KSR4AWJOHBDUKTFQCJR775X5ZIO4C3CI7UXIWUSCTD` (verifier `CBWSWS75...`), deployed with `bun scripts/setup-lab-election.ts` after a fresh circuit build | "Run all": 13 of 13 behaved as expected (control accepted; #15 four times, #7, #8, #9, #10, #11, #13, #14, `Error(Auth, InvalidAction)`), live simulations at ledger 5999289 |
| Voter flow | same election, credential 4, choice 0 | proof built in the browser in 0.95 s and verified locally; simulation accepted at about 70.2M instructions; "Submit anonymously" recorded transaction `cb3f9d3bcd196be6eb0ec72e82fe2336bf3ff61d2f19d31ab10eacf9f8927f0c` (ledger 5999314; source `GB7BXUDZ...`, a one-time account; fee charged 400935 stroops on Horizon); tally of choice 0 went from 0 to 1 |
| Voter flow, replay | same credential again | refused by the chain with `Error(Contract, #14)`; the page showed only the raw host error (fixed in #1) |
| Attack panel | same election | replay #14, tampered signal #15, other election #9, underage fails at the age assertion, non-registrar `set_root` `Error(Auth, InvalidAction)` |
| `#audit` | the fresh election after both votes | 6 pass, 1 fail (key, expected as above); tally 1 and 1 matches 2 events and 2 nullifiers |

The fresh lab election is not written to `src/lib/lab.target.json`: the committed target and recording stay as they were.

### Windows reviewer path

On Windows with `core.autocrlf=true`, `bun scripts/circuit-manifest.ts --check` and the manifest test in `tests/web` failed on
unchanged files because the checkout wrote CRLF (fixed in #2 with `.gitattributes`).

## 9. Verification pass 2026-12-11

Same machine (macOS, Apple silicon), Rust 1.99.1, bun 1.3.14, `@caatinga/cli` 3.16.0, circom 2.2.3 from PATH.

| What | Result |
|---|---|
| `npx ctg zk build eligible_vote` on Apple silicon with no workaround | builds in about 16 s; prints `No pinned circom release for darwin-arm64; using circom 2.2.3 from circom` |
| `bun scripts/ceremony.ts verify` | `Powers of Tau Ok!` and `ZKey Ok!`; both beacons and the final zkey hash match `ceremony/transcript.json` |
| `npx ctg zk verify-ceremony eligible_vote` | artifact hashes match, `snarkjs zkey verify` passes, verification key matches the zkey; provenance records 1 participant |
| `bun scripts/fetch-ceremony.ts` | the three release files match the transcript, and the key matches `tests/deployed/vk.json` |
| `bun run e2e:anonymous` | all checks pass: 48 credentials, 35 eligible, 3 anonymous votes from three one-time accounts, replay refused with `NullifierUsed`, 7 of 7 auditor checks pass ([transcript](testnet-transcript-anonymous.md)) |
| `bun run demo:testnet` | all checks pass ([transcript](testnet-transcript.md)) |
| `bun scripts/record-attack-lab.ts` against lab election `CB5L35NN...` | 13 of 13 cases return the expected result |
| `bun scripts/audit-election.ts CANYULZ6...` | `vk_hash()`, verifier WASM and election WASM all MATCH a local build |
| `npx bun@1.3.14 test tests/web` with `public/zk` from the release | 0 fail; the real-circuit witness tests run instead of skipping |
| `#audit` on https://sigilo.acachete.xyz, production build of `main` | 7 pass, 0 fail, 0 not conclusive against `CANYULZ6...`; event window read from ledger 6075739 to 6196698 |

The public testnet RPC node keeps contract events for about seven days. The votes above were cast at ledgers 6189529 to 6189533,
so after roughly 2026-12-18 the event-based checks on this election will report not conclusive. That is the auditor working as
designed, not a regression. To see every check pass again, run `bun run e2e:anonymous`, which deploys a fresh election with new
votes and audits it, or open `#audit` with the election it prints.
