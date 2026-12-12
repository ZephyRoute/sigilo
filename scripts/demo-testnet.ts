// End-to-end flow on Stellar TESTNET with a friendbot-funded throwaway identity: `bun run demo:testnet`.
//
//   registrar builds a credential tree and posts the root (set_root) BEFORE the voting window opens
//   the demo then waits for the window (opens DEMO_OPENS_IN seconds after the deploy config loads, default 90)
//   voter proves with `ctg zk prove`, cast_vote is accepted and the tally increments
//   negative cases: tampered signal, proof for another election, replayed nullifier, non-registrar set_root,
//   set_root by the registrar after the window opened (RootsFrozen)
//   the proof attacks are also sent to the ledger, so each one leaves a FAILED transaction with its contract error
//   the verifier's on-chain vk_hash() is asserted equal to the hash computed from verification_key.json
//
// Identities are Stellar CLI aliases (keys stay in the CLI's local config and are never printed).
// Identities: each run creates fresh aliases (zk-demo-<time>-reg and -att) so a rerun never collides with a
// leftover identity or a spent nullifier. Set DEMO_REUSE=1 to reuse the aliases named by DEMO_IDENTITY (default
// zk-throwaway-2) and DEMO_ATTACKER (default zk-throwaway-3) AND the deployment in caatinga.artifacts.json. Use
// that to resume after a failure that happened before the votes; once a run has voted, its nullifiers are spent.
// Friendbot is retried with backoff and fails with a clear message. Env: STELLAR_RPC_URL.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { Networks, SorobanDataBuilder, Transaction, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { MerkleTree } from "../registrar/merkle.ts";
import { circuitInput, daysSince1900, leafOf, syntheticRegistry, type Credential } from "../registrar/credential.ts";
import { SYNTHETIC_SEED, unsafeDeterministicRng } from "../registrar/keygen.ts";
import { fr, proofArg, vkHash } from "./vk.ts";

const NET = "testnet";
const RPC = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const REUSE = process.env.DEMO_REUSE === "1";
const OPENS_IN = Number(process.env.DEMO_OPENS_IN ?? 90);
const RUN_ID = Date.now().toString(36);
const REGISTRAR = REUSE ? (process.env.DEMO_IDENTITY ?? "zk-throwaway-2") : `zk-demo-${RUN_ID}-reg`;
const ATTACKER = REUSE ? (process.env.DEMO_ATTACKER ?? "zk-throwaway-3") : `zk-demo-${RUN_ID}-att`;
const CIRCUIT = "eligible_vote";
const ART = `.artifacts/zk/${CIRCUIT}`;
const INPUT = `circuits/${CIRCUIT}/input.json`;
const EXPLORER = `https://stellar.expert/explorer/${NET}`;

type Run = { code: number; out: string; err: string };
const run = (cmd: string, args: string[], env: Record<string, string> = {}): Run => {
  const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, RUSTUP_TOOLCHAIN: "1.99.1", ...env }, maxBuffer: 1 << 26 });
  return { code: r.status ?? 1, out: r.stdout ?? "", err: r.stderr ?? "" };
};
const must = (r: Run, what: string) => {
  if (r.code !== 0) throw new Error(`${what} failed:\n${r.err.split("\n").filter((l) => !/local config|migrate/.test(l)).join("\n")}`);
  return r;
};
const say = (s = "") => console.log(s);
const failures: string[] = [];
const expect = (ok: boolean, what: string) => {
  if (!ok) failures.push(what);
  say(`  ${ok ? "PASS" : "FAIL"}  ${what}`);
};

// ---- identities --------------------------------------------------------------------
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const FUND_ATTEMPTS = 5;
function ensureIdentity(alias: string): string {
  let a = run("stellar", ["keys", "address", alias]);
  if (a.code !== 0) {
    must(run("stellar", ["keys", "generate", alias, "--network", NET]), `create ${alias}`);
    a = must(run("stellar", ["keys", "address", alias]), `address of ${alias}`);
    fundWithRetry(alias);
  }
  return a.out.trim();
}
// Friendbot is rate limited and sometimes down. Retry with exponential backoff (2s, 4s, 8s, 16s), then stop with a clear error.
function fundWithRetry(alias: string) {
  let last = "";
  for (let attempt = 1; attempt <= FUND_ATTEMPTS; attempt++) {
    const f = run("stellar", ["keys", "fund", alias, "--network", NET]);
    if (f.code === 0) return;
    last = f.err.split("\n").filter((l) => l && !/local config|migrate/.test(l)).join(" ").slice(0, 300);
    if (attempt < FUND_ATTEMPTS) {
      const wait = 2000 * 2 ** (attempt - 1);
      say(`  friendbot failed for ${alias} (attempt ${attempt}/${FUND_ATTEMPTS}), retrying in ${wait / 1000}s`);
      sleep(wait);
    }
  }
  throw new Error(`friendbot could not fund ${alias} after ${FUND_ATTEMPTS} attempts (rate limit or testnet outage). Last error: ${last}\n` +
    `Wait a few minutes and rerun, or fund the account yourself and rerun with DEMO_REUSE=1 DEMO_IDENTITY=${alias}. See README "If testnet was reset".`);
}

// ---- election error names, read from the contract source ----------------------------
const errNames = new Map<number, string>();
for (const m of readFileSync("contracts/election/src/lib.rs", "utf8").matchAll(/^\s+(\w+) = (\d+),/gm)) errNames.set(Number(m[2]), m[1]);

interface Call { ok: boolean; out: string; err: string; tx?: string; error?: string }
function invoke(id: string, source: string, fn: string, args: string[], send = true): Call {
  const r = run("stellar", ["contract", "invoke", "--id", id, "--source", source, "--network", NET, ...(send ? [] : ["--send=no"]), "--", fn, ...args]);
  const clean = (s: string) => s.split("\n").filter((l) => l && !/local config|migrate|^ℹ️/.test(l)).join("\n");
  const tx = /explorer\/testnet\/tx\/([0-9a-f]{64})/.exec(r.err)?.[1];
  const e = /error: (.*)/.exec(r.err)?.[1];
  const code = /Error\(Contract, #(\d+)\)/.exec(e ?? "")?.[1];
  const error = e ? (code ? `${e.replace(/^transaction simulation failed: /, "")} (${errNames.get(Number(code)) ?? "?"})` : e) : undefined;
  return { ok: r.code === 0, out: r.out.trim(), err: clean(r.err), tx, error };
}
const link = (tx?: string) => (tx ? `${EXPLORER}/tx/${tx}` : "(no transaction: rejected at simulation)");
const rpc = async (method: string, p: unknown) => (await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: p }) })).json()) as any;

// ---- deploy -----------------------------------------------------------------------
const registrarAddr = ensureIdentity(REGISTRAR);
const attackerAddr = ensureIdentity(ATTACKER);
say(`registrar identity ${REGISTRAR} ${registrarAddr}`);
say(`attacker identity  ${ATTACKER} ${attackerAddr}`);

if (!existsSync(`${ART}/verification_key.json`)) must(run("npx", ["ctg", "zk", "build", CIRCUIT]), "ctg zk build");
if (!existsSync("caatinga.artifacts.json")) writeFileSync("caatinga.artifacts.json", JSON.stringify({ version: 2, project: "sigilo", networks: {} }));
must(run("npx", ["ctg", "build"]), "ctg build");
if (!REUSE) {
  // The election window opens shortly after the deploy so the root can still be posted first (roots freeze at opens_at).
  must(run("npx", ["ctg", "deploy", "--network", NET, "--source", REGISTRAR, "--force"], { ELECTION_OPENS_IN_SECONDS: String(OPENS_IN) }), "ctg deploy");
}
const deployed = JSON.parse(readFileSync("caatinga.artifacts.json", "utf8")).networks[NET].contracts;
const VERIFIER: string = deployed.verifier.contractId;
const ELECTION: string = deployed.election.contractId;
say(`verifier ${VERIFIER}`);
say(`election ${ELECTION}`);
say(`${EXPLORER}/contract/${VERIFIER}`);
say(`${EXPLORER}/contract/${ELECTION}`);

const params = JSON.parse(must(run("stellar", ["contract", "invoke", "--id", ELECTION, "--source", REGISTRAR, "--network", NET, "--send=no", "--", "params"]), "params").out);
const electionId = BigInt(params.election_id);
say(`params: election_id=${params.election_id} registrar=${params.registrar} choices=${params.choices} nationality=${params.required_nationality} cutoff_days=${params.min_birth_cutoff_days}`);
const vkHashOnChain = invoke(VERIFIER, REGISTRAR, "vk_hash", [], false).out.replace(/"/g, "");
// scripts/vk.ts computes the same Soroban-layout SHA-256 from verification_key.json that the verifier's vk_hash() returns.
const expectedVkHash = vkHash(`${ART}/verification_key.json`);
say(`expected vk hash (scripts/vk.ts, from ${ART}/verification_key.json) ${expectedVkHash}`);
say(`on-chain vk hash (verifier vk_hash())                                ${vkHashOnChain}`);
if (vkHashOnChain !== expectedVkHash) {
  throw new Error(`VK MISMATCH: the verifier at ${VERIFIER} pins a key whose hash is ${vkHashOnChain}, but ${ART}/verification_key.json hashes to ${expectedVkHash}`);
}
say("  PASS  on-chain vk_hash() equals the SHA-256 computed from verification_key.json");

// ---- registrar: build the tree and post the root -----------------------------------
// Credential 0 is the main voter; credential 4 is a second eligible holder (synthetic, used for the steady-state cost).
const second: Credential = { secret: 777000333n, birth_days: daysSince1900(1995, 3, 3), nationality: 76n, expiry: daysSince1900(2033, 1, 1) };
const creds = [...syntheticRegistry(unsafeDeterministicRng(SYNTHETIC_SEED)), second];
const tree = new MerkleTree(creds.map(leafOf));
const rootHex = fr(tree.root.toString());
say("\n[1] registrar posts the credential root");
const rootsBefore = Number(invoke(ELECTION, REGISTRAR, "root_count", [], false).out);
const setRoot = invoke(ELECTION, REGISTRAR, "set_root", ["--root", rootHex]);
expect(setRoot.ok, `set_root accepted, tx ${link(setRoot.tx)}`);
say(`  root ${rootHex}`);

// ---- voter: proofs via ctg zk prove -------------------------------------------------
// `today_days` comes from the latest ledger close time, the clock the contract checks (`ledger_day`), never from this
// machine: a skewed CI clock or a run that crosses UTC midnight would otherwise make every valid vote fail TodayMismatch.
const latest = await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }) })).json() as { result?: { closeTime?: string } };
const closeTime = Number(latest.result?.closeTime);
if (!Number.isFinite(closeTime) || closeTime <= 0) throw new Error("could not read the latest ledger close time from the RPC");
const todayDays = BigInt(Math.floor(closeTime / 86_400) + 25_567);
const original = readFileSync(INPUT, "utf8");
function prove(election: bigint, vote: bigint, idx = 0) {
  const input = circuitInput(creds[idx], tree, idx, {
    election_id: election,
    vote,
    min_birth_cutoff_days: BigInt(params.min_birth_cutoff_days),
    required_nationality: BigInt(params.required_nationality),
    today_days: todayDays,
  });
  writeFileSync(INPUT, JSON.stringify(input, null, 2) + "\n");
  must(run("npx", ["ctg", "zk", "prove", CIRCUIT]), "ctg zk prove");
  copyFileSync(`${ART}/proof.json`, `${ART}/proof.${election}.${idx}.json`);
  const pub: string[] = JSON.parse(readFileSync(`${ART}/public.json`, "utf8"));
  return { proof: proofArg(`${ART}/proof.${election}.${idx}.json`), sigs: pub.map(fr) };
}
const sigsArg = (s: string[]) => JSON.stringify(s);
let good: ReturnType<typeof prove>, other: ReturnType<typeof prove>, voter2: ReturnType<typeof prove>;
try {
  say("\n[2] voter generates proofs with `ctg zk prove` (credential 0, synthetic)");
  good = prove(electionId, 1n);
  other = prove(electionId + 1n, 1n);
  voter2 = prove(electionId, 0n, 4);
} finally {
  // Restore the tracked input and regenerate the matching proof so .artifacts stays consistent with it.
  writeFileSync(INPUT, original);
  run("npx", ["ctg", "zk", "prove", CIRCUIT]);
}
say(`  proof for election ${electionId}, ${good.sigs.length} public signals`);


// ---- wait for the voting window. The root is already posted: roots freeze at opens_at. ----
// The probe is a cast_vote simulation with no signals: VotingNotOpen (#4) until the ledger time reaches opens_at,
// then BadSignalCount (#6). This reads chain time, not the local clock.
{
  const opensAt = Number(params.opens_at);
  const started = Date.now();
  say(`\nwaiting for the window: opens_at ${opensAt} (${new Date(opensAt * 1000).toISOString()})`);
  for (;;) {
    const probe = invoke(ELECTION, REGISTRAR, "cast_vote", ["--proof", good.proof, "--public_signals", "[]"], false);
    if (!/Contract, #4\)/.test(probe.error ?? "")) break;
    if (Date.now() - started > 300_000) throw new Error("the voting window did not open within 5 minutes");
    sleep(2000);
  }
  say(`  window open after ${Math.round((Date.now() - started) / 1000)}s of waiting`);
}

// ---- negative cases (nothing has been voted yet, so the nullifier check does not mask the proof check) ----
say("\n[3] negative cases");
const vote = (who: string, proof: string, sigs: string[], send = true) => invoke(ELECTION, who, "cast_vote", ["--proof", proof, "--public_signals", sigsArg(sigs)], send);

const tampered = [...good.sigs];
tampered[3] = fr("0"); // vote 1 -> 0, still a valid choice
let r = vote(REGISTRAR, good.proof, tampered);
say(`  tampered public signal (vote 1 -> 0): ${r.error}`);
expect(!r.ok && /Contract, #15/.test(r.error ?? ""), "tampered signal rejected with InvalidProof (#15)");

r = vote(REGISTRAR, other.proof, other.sigs);
say(`  proof made for election ${electionId + 1n}, submitted as is: ${r.error}`);
expect(!r.ok && /Contract, #9/.test(r.error ?? ""), "other-election proof rejected with ElectionIdMismatch (#9)");

const relabeled = [...other.sigs];
relabeled[2] = good.sigs[2];
r = vote(REGISTRAR, other.proof, relabeled);
say(`  same proof with the election id relabeled to ${electionId}: ${r.error}`);
expect(!r.ok && /Contract, #15/.test(r.error ?? ""), "relabeled other-election proof rejected with InvalidProof (#15)");

// ---- the same proof attacks, sent to the ledger ----
// Simulation refuses an invalid call before it is sent, so it leaves nothing on chain. To leave a FAILED transaction
// as evidence, each attack reuses the footprint and resources of a valid cast_vote simulation (same election, same
// storage read before the proof check), is signed by the registrar and submitted. The contract refuses it on chain.
const buildVote = (p: string, sigs: string[]) =>
  must(run("stellar", ["contract", "invoke", "--id", ELECTION, "--source", REGISTRAR, "--network", NET, "--build-only", "--", "cast_vote", "--proof", p, "--public_signals", sigsArg(sigs)]), "build cast_vote").out.trim();
const validSim = await rpc("simulateTransaction", { transaction: buildVote(good.proof, good.sigs) });
if (!validSim.result?.transactionData) throw new Error(`valid cast_vote did not simulate: ${JSON.stringify(validSim.result?.error ?? validSim.error).slice(0, 300)}`);
// A proof with another nullifier reads another storage key, so that key replaces the valid nullifier's key in the
// footprint; otherwise the transaction would fail on the footprint, not on the contract check under test.
const ledgerData = (nullifierHex: string) => {
  const raw = Buffer.from(validSim.result.transactionData, "base64");
  const from = Buffer.from(good.sigs[1], "hex"), to = Buffer.from(nullifierHex, "hex");
  for (let i = raw.indexOf(from); i >= 0; i = raw.indexOf(from, i + 32)) to.copy(raw, i);
  const d = new SorobanDataBuilder(raw.toString("base64"));
  const r = xdr.SorobanTransactionData.fromXDR(validSim.result.transactionData, "base64").resources();
  return d.setResources(Math.min(Math.ceil(r.instructions() * 1.1), 400_000_000), r.diskReadBytes(), r.writeBytes())
    .setResourceFee(BigInt(Math.ceil(Number(validSim.result.minResourceFee) * 1.5))).build();
};
const R_BLS = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n; // BLS12-381 scalar field order
const onLedger: { label: string; tx: string; code?: number }[] = [];
async function sendToLedger(label: string, p: string, sigs: string[], code: number) {
  const tx = TransactionBuilder.fromXDR(buildVote(p, sigs), Networks.TESTNET) as Transaction;
  const unsigned = TransactionBuilder.cloneFrom(tx, { fee: "1000", sorobanData: ledgerData(sigs[1].length === 64 && BigInt("0x" + sigs[1]) < R_BLS ? sigs[1] : good.sigs[1]) }).setTimeout(120).build().toXDR();
  const signed = must(run("stellar", ["tx", "sign", "--sign-with-key", REGISTRAR, "--network", NET, unsigned]), "sign").out.trim();
  const sent = await rpc("sendTransaction", { transaction: signed });
  const hash: string | undefined = sent.result?.hash;
  if (!hash || sent.result.status === "ERROR") { expect(false, `${label}: not accepted for inclusion (${sent.result?.status ?? JSON.stringify(sent.error)})`); return; }
  let got: any;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    got = (await rpc("getTransaction", { hash })).result;
    if (got && got.status !== "NOT_FOUND") break;
  }
  let seen: number | undefined;
  for (const e of got?.diagnosticEventsXdr ?? []) {
    for (const t of xdr.DiagnosticEvent.fromXDR(e, "base64").event().body().v0().topics()) {
      if (t.switch().name === "scvError" && t.error().switch().name === "sceContract") seen ??= Number(t.error().contractCode());
    }
  }
  onLedger.push({ label, tx: hash, code: seen });
  say(`  on ledger: ${got?.status} ${EXPLORER}/tx/${hash}${seen !== undefined ? ` Error(Contract, #${seen}) (${errNames.get(seen)})` : ""}`);
  expect(got?.status === "FAILED" && seen === code, `${label} FAILED on the ledger with #${seen ?? "?"} (expected #${code})`);
}

say("\n[3b] the same proof attacks, sent to the ledger");
await sendToLedger("tampered signal", good.proof, tampered, 15);
await sendToLedger("relabeled other-election proof", other.proof, relabeled, 15);
await sendToLedger("other-election proof as is", other.proof, other.sigs, 9);
// The nullifier plus the field order r is the same value mod r. Caatinga's template verifier accepted it (issue #339),
// which would give one credential a second nullifier. The election refuses any signal that is not below r.
const aliased = [...good.sigs];
aliased[1] = (BigInt("0x" + good.sigs[1]) + R_BLS).toString(16).padStart(64, "0");
r = vote(REGISTRAR, good.proof, aliased, false);
say(`  nullifier + r (same value mod r, issue #339), simulated: ${r.error}`);
expect(!r.ok && /Contract, #7/.test(r.error ?? ""), "aliased nullifier rejected with NonCanonicalSignal (#7)");
await sendToLedger("aliased nullifier (nullifier + r)", good.proof, aliased, 7);

// non-registrar set_root: the transaction is built for the attacker as source and simulated by the RPC
// in ENFORCING auth mode (no recorded authorization), which is what the network does on submission.
const built = run("stellar", ["contract", "invoke", "--id", ELECTION, "--source", ATTACKER, "--network", NET, "--build-only", "--", "set_root", "--root", fr("999")]);
const txXdr = must(built, "build set_root as attacker").out.trim();
const forged = await rpc("simulateTransaction", { transaction: txXdr, authMode: "enforce" });
const forgedErr: string = forged.result?.error ?? JSON.stringify(forged.error ?? forged.result);
const forgedCode = /Error\((Auth|Contract), [^)]*\)/.exec(forgedErr)?.[0];
say(`  set_root by ${ATTACKER} (not the registrar): ${forgedCode ?? forgedErr.slice(0, 200)}`);
expect(/Error\(Auth, InvalidAction\)/.test(forgedErr), "non-registrar set_root rejected with Error(Auth, InvalidAction)");
const rootsAfter = invoke(ELECTION, REGISTRAR, "root_count", [], false).out;
expect(Number(rootsAfter) === rootsBefore + 1, `root_count still ${rootsBefore + 1} (got ${rootsAfter})`);

// The registrar itself cannot add a root once voting has opened.
const frozen = invoke(ELECTION, REGISTRAR, "set_root", ["--root", fr("999")], false);
say(`  set_root by the registrar after opens_at: ${frozen.error}`);
expect(!frozen.ok && /Contract, #19/.test(frozen.error ?? ""), "registrar set_root after the window opened rejected with RootsFrozen (#19)");
expect(Number(invoke(ELECTION, REGISTRAR, "root_count", [], false).out) === rootsBefore + 1, `root_count still ${rootsBefore + 1} after the late set_root`);

// ---- the valid votes, with cost measured by simulateTransaction over RPC before sending ----
const tally = (c: number) => Number(invoke(ELECTION, REGISTRAR, "tally", ["--choice", String(c)], false).out);
async function castAndMeasure(label: string, p: { proof: string; sigs: string[] }, choice: number) {
  const vb = run("stellar", ["contract", "invoke", "--id", ELECTION, "--source", REGISTRAR, "--network", NET, "--build-only", "--", "cast_vote", "--proof", p.proof, "--public_signals", sigsArg(p.sigs)]);
  const sim = await rpc("simulateTransaction", { transaction: must(vb, "build cast_vote").out.trim() });
  const res = xdr.SorobanTransactionData.fromXDR(sim.result.transactionData, "base64").resources();
  say(`  ${label} simulated: instructions=${res.instructions()} writeBytes=${res.writeBytes()} readOnlyKeys=${res.footprint().readOnly().length} readWriteKeys=${res.footprint().readWrite().length} minResourceFee=${sim.result.minResourceFee} stroops`);
  const before = tally(choice);
  const ok = vote(REGISTRAR, p.proof, p.sigs);
  expect(ok.ok, `${label} accepted, tx ${link(ok.tx)}`);
  expect(tally(choice) === before + 1, `tally(${choice}) ${before} -> ${before + 1}`);
  if (ok.tx) {
    await new Promise((r) => setTimeout(r, 3000));
    const t = await rpc("getTransaction", { hash: ok.tx });
    const fee = xdr.TransactionResult.fromXDR(t.result.resultXdr, "base64").feeCharged().toString();
    const m = xdr.TransactionMeta.fromXDR(t.result.resultMetaXdr, "base64");
    const sm = (m.v4 ? m.v4() : m.v3()).sorobanMeta()!;
    const ext = sm.ext().v1();
    say(`  ${label} on chain: ledger ${t.result.ledger}, fee charged ${fee} stroops (non-refundable resource ${ext.totalNonRefundableResourceFeeCharged()}, refundable ${ext.totalRefundableResourceFeeCharged()}, of which rent ${ext.rentFeeCharged()})`);
  }
}
say("\n[4] cast_vote, voter 1 (first vote after deploy: also refreshes instance TTLs)");
await castAndMeasure("voter 1", good, 1);
say("\n[5] cast_vote, voter 2 (different credential and nullifier, steady state)");
await castAndMeasure("voter 2", voter2, 0);

say("\n[6] replay the same proof and nullifier");
const before = [tally(0), tally(1)];
r = vote(REGISTRAR, good.proof, good.sigs);
say(`  second vote, same nullifier: ${r.error}`);
expect(!r.ok && /Contract, #14/.test(r.error ?? ""), "replayed nullifier rejected with NullifierUsed (#14)");
expect(tally(0) === before[0] && tally(1) === before[1], `tally unchanged: choice 0 = ${tally(0)}, choice 1 = ${tally(1)}`);
await sendToLedger("replayed nullifier", good.proof, good.sigs, 14);
expect(tally(0) === before[0] && tally(1) === before[1], `tally still unchanged after the replay on the ledger`);

say("\nFAILED transactions left on the ledger");
for (const f of onLedger) say(`  ${f.label}: ${EXPLORER}/tx/${f.tx}${f.code !== undefined ? ` (#${f.code} ${errNames.get(f.code)})` : ""}`);

say(`\nsummary: ${failures.length === 0 ? "all checks passed" : `${failures.length} check(s) failed`}`);
say(`verifier ${EXPLORER}/contract/${VERIFIER}`);
say(`election ${EXPLORER}/contract/${ELECTION}`);
process.exit(failures.length === 0 ? 0 : 1);
