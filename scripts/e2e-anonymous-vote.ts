// End-to-end proof of the anonymous submission path on Stellar TESTNET: `bun scripts/e2e-anonymous-vote.ts`
// (run from the repository root, after `npx ctg zk build eligible_vote` and `npx ctg build`).
//
//   1. a throwaway registrar identity (Stellar CLI alias, friendbot funded) deploys a FRESH verifier and election
//      through `ctg deploy`, exactly like scripts/demo-testnet.ts
//   2. the registrar (registrar/issue.ts) issues a cohort of synthetic credentials (E2E_COHORT, default 48) from
//      commitments only, some ineligible on purpose, and posts one root before the window opens
//   3. E2E_VOTES (default 3) eligible members are drawn at random; each proof is built with the web's circuit input
//      builder (src/lib/inputs.ts) and snarkjs, with today_days taken from the ledger (src/lib/ledgerDay.ts)
//   4. each vote is cast through src/lib/anon.ts from its own fresh one-time account funded by friendbot
//   5. every transaction is read back from the RPC and its source account is compared with the registrar identity
//   6. a spent nullifier is submitted again and must be refused with NullifierUsed (#14)
//   7. the auditor logic (src/lib/auditChain.ts, src/lib/audit.ts) runs against the new election; every check must pass
//
// Keys of the registrar stay in the Stellar CLI's local config and are never read or printed. Voter secrets are
// generated in memory, never printed or kept on disk, and the transcript never says which member voted. Testnet only. Writes docs/testnet-transcript-anonymous.md.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { Registrar, MemoryStore } from "../registrar/issue.ts";
import { buildTd3 } from "../registrar/mrz.ts";
import { daysSince1900 } from "../registrar/credential.ts";
import { voterKeygen } from "../registrar/keygen.ts";
import { fr, vkHash } from "./vk.ts";
import { REGISTRY, buildCircuitInput, formatDays, type Holder } from "../src/lib/inputs.ts";
import { nullifierOf } from "../src/lib/poseidon2.ts";
import { proofToBytes, signalsToBytes, type SnarkjsProof } from "../src/lib/encode.ts";
import { currentDay } from "../src/lib/ledgerDay.ts";
import { submitAnonymously } from "../src/lib/anon.ts";
import { parseChainError } from "../src/lib/errors.ts";
import { read, readParams, server } from "../src/lib/chain.ts";
import { loadAuditSnapshot } from "../src/lib/auditChain.ts";
import { runChecks } from "../src/lib/audit.ts";
import type { Deployment } from "../src/lib/config.ts";

const NET = "testnet";
const PASSPHRASE = "Test SDF Network ; September 2015";
const RPC = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const OPENS_IN = Number(process.env.E2E_OPENS_IN ?? 150);
const RUN_ID = Date.now().toString(36);
const REGISTRAR = `zk-e2e-${RUN_ID}-reg`;
const ART = ".artifacts/zk/eligible_vote";
const EXPLORER = `https://stellar.expert/explorer/${NET}`;
const TRANSCRIPT = "docs/testnet-transcript-anonymous.md";

const lines: string[] = [];
const say = (s = "") => {
  console.log(s);
  lines.push(s);
};
const failures: string[] = [];
const expect = (ok: boolean, what: string) => {
  if (!ok) failures.push(what);
  say(`- ${ok ? "PASS" : "FAIL"}: ${what}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Run = { code: number; out: string; err: string };
const run = (cmd: string, args: string[], env: Record<string, string> = {}): Run => {
  const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, RUSTUP_TOOLCHAIN: "1.99.1", ...env }, maxBuffer: 1 << 26 });
  return { code: r.status ?? 1, out: r.stdout ?? "", err: r.stderr ?? "" };
};
const clean = (s: string) => s.split("\n").filter((l) => l && !/local config|migrate/.test(l)).join("\n");
const must = (r: Run, what: string) => {
  if (r.code !== 0) throw new Error(`${what} failed:\n${clean(r.err)}`);
  return r;
};

for (const f of [`${ART}/verification_key.json`, `${ART}/circuit_final.zkey`, `${ART}/main_js/main.wasm`]) {
  if (!existsSync(f)) throw new Error(`missing ${f}: run \`npx ctg zk build eligible_vote\` first`);
}
if (!existsSync("caatinga.artifacts.json")) writeFileSync("caatinga.artifacts.json", JSON.stringify({ version: 2, project: "sigilo", networks: {} }));

// ---- identity and deploy (same path as scripts/demo-testnet.ts) --------------------------------------
async function fundWithRetry(alias: string) {
  let last = "";
  for (let attempt = 1; attempt <= 5; attempt++) {
    const f = run("stellar", ["keys", "fund", alias, "--network", NET]);
    if (f.code === 0) return;
    last = clean(f.err).slice(0, 300);
    if (attempt < 5) await sleep(2000 * 2 ** (attempt - 1));
  }
  throw new Error(`friendbot could not fund ${alias}: ${last}`);
}
must(run("stellar", ["keys", "generate", REGISTRAR, "--network", NET]), `create ${REGISTRAR}`);
const registrarAddr = must(run("stellar", ["keys", "address", REGISTRAR]), "registrar address").out.trim();
await fundWithRetry(REGISTRAR);

say("# Anonymous vote, end to end on Stellar testnet");
say();
say(`Run id ${RUN_ID}, generated by \`bun scripts/e2e-anonymous-vote.ts\`. Throwaway identities only, friendbot funded, testnet only.`);
say();
say("## Deploy");
say();
say(`- registrar identity (CLI alias \`${REGISTRAR}\`): ${registrarAddr}`);
must(run("npx", ["ctg", "deploy", "--network", NET, "--source", REGISTRAR, "--force"], { ELECTION_OPENS_IN_SECONDS: String(OPENS_IN) }), "ctg deploy");
const deployed = JSON.parse(readFileSync("caatinga.artifacts.json", "utf8")).networks[NET].contracts;
const VERIFIER: string = deployed.verifier.contractId;
const ELECTION: string = deployed.election.contractId;
say(`- verifier: [${VERIFIER}](${EXPLORER}/contract/${VERIFIER})`);
say(`- election: [${ELECTION}](${EXPLORER}/contract/${ELECTION})`);

const dep: Deployment = { election: ELECTION, verifier: VERIFIER, rpcUrl: RPC, networkPassphrase: PASSPHRASE, explorerBase: EXPLORER };
const params = await readParams(dep);
say(`- params: election_id ${params.election_id}, registrar ${params.registrar}, choices ${params.choices}, nationality ${params.required_nationality}, age cutoff day ${params.min_birth_cutoff_days} (${formatDays(params.min_birth_cutoff_days)}), opens_at ${params.opens_at}`);
expect(params.registrar === registrarAddr, "election registrar is the deploying throwaway identity");

const deployedVkHash = vkHash(`${ART}/verification_key.json`);
const onChainVk = (await read<Uint8Array>(dep, "vk_hash", [], VERIFIER)) as Uint8Array;
const onChainVkHex = Buffer.from(onChainVk).toString("hex");
const committedHash = vkHash("tests/deployed/vk.json");
say(`- vk hash of the key deployed here (${ART}/verification_key.json, freshly built): ${deployedVkHash}`);
say(`- vk hash on chain, verifier vk_hash(): ${onChainVkHex}`);
say(`- vk hash of the committed reference deployment (tests/deployed/vk.json): ${committedHash}`);
expect(onChainVkHex === deployedVkHash, "on-chain vk_hash() equals the hash of the key that was deployed");
const sameAsCommitted = deployedVkHash === committedHash;
say(
  sameAsCommitted
    ? "- note: the key deployed here is the committed ceremony key (tests/deployed/vk.json, docs/ceremony.md)."
    : "- note: the key deployed here is not the committed one (a fresh `ctg zk build` makes a new development key), so the auditor below is given the hash of the key deployed here as its reference.",
);

// ---- registrar issues a cohort of synthetic credentials and posts one root -------------------------------
// Each member runs voterKeygen() and hands the registrar only its commitment, as a real voter would. Secrets live in
// this process's memory, are never printed or written, and are gone when it exits. A few members are ineligible on
// purpose (minors, another nationality), so the root holds more leaves than the eligible set.
say();
say("## Registrar");
say();
const COHORT = Number(process.env.E2E_COHORT ?? 48);
const VOTES = Number(process.env.E2E_VOTES ?? 3);
interface Member { secret: bigint; index: number; birth_days: bigint; nationality: bigint; expiry: bigint }
const registrar = new Registrar({ salt: Buffer.from(crypto.getRandomValues(new Uint8Array(32))), store: new MemoryStore() });
const members: Member[] = [];
const yy = (y: number) => String(y % 100).padStart(2, "0");
const mmdd = (i: number) => String((i % 12) + 1).padStart(2, "0") + String((i % 28) + 1).padStart(2, "0");
for (let i = 0; i < COHORT; i++) {
  const minor = i % 6 === 5;
  const foreign = i % 7 === 6;
  const by = minor ? 2010 + (i % 8) : 1950 + ((i * 13) % 52);
  const ey = 2028 + (i % 8);
  const nat = foreign ? "ARG" : "BRA";
  const voter = voterKeygen();
  const mrz = buildTd3({ issuing: "BRA", documentNumber: `C${RUN_ID.slice(-5).toUpperCase()}${String(i).padStart(3, "0")}`, nationality: nat, birth: yy(by) + mmdd(i), expiry: yy(ey) + mmdd(i + 3) });
  const issued = registrar.issue(mrz, voter.commitment);
  const [bm, bd] = [Number(mmdd(i).slice(0, 2)), Number(mmdd(i).slice(2))];
  const [em, ed] = [Number(mmdd(i + 3).slice(0, 2)), Number(mmdd(i + 3).slice(2))];
  members.push({ secret: voter.secret, index: issued.leafIndex, birth_days: daysSince1900(by, bm, bd), nationality: foreign ? 32n : 76n, expiry: daysSince1900(ey, em, ed) });
}
const todayAtIssue = BigInt(Math.floor(Date.now() / 86_400_000) + 25_567);
const eligible = members.filter(
  (m) => m.birth_days <= BigInt(params.min_birth_cutoff_days) && (params.required_nationality === 0 || m.nationality === BigInt(params.required_nationality)) && m.expiry > todayAtIssue,
);
const rootHex = fr(registrar.root.toString());
say(`- ${COHORT} synthetic credentials issued from commitments only; ${eligible.length} meet this election's predicates (the others are minors or another nationality)`);
expect(eligible.length >= VOTES, `the eligible set (${eligible.length}) is larger than the number of votes (${VOTES})`);
const setRoot = run("stellar", ["contract", "invoke", "--id", ELECTION, "--source", REGISTRAR, "--network", NET, "--", "set_root", "--root", rootHex]);
const setRootTx = /explorer\/testnet\/tx\/([0-9a-f]{64})/.exec(setRoot.err)?.[1];
expect(setRoot.code === 0 && !!setRootTx, `set_root accepted before the window opens, tx [${setRootTx}](${EXPLORER}/tx/${setRootTx})`);
say(`- root ${rootHex}`);
// The web app's five showcase holders (src/lib/registry.generated.json, secrets public by design) get their own root
// in the same election, so the published voter page can prove against it. Their votes are not anonymous.
if (process.env.E2E_SHOWCASE_ROOT !== "0") {
  const sr = run("stellar", ["contract", "invoke", "--id", ELECTION, "--source", REGISTRAR, "--network", NET, "--", "set_root", "--root", REGISTRY.rootHex]);
  const srTx = /explorer\/testnet\/tx\/([0-9a-f]{64})/.exec(sr.err)?.[1];
  expect(sr.code === 0 && !!srTx, `showcase root for the web app's demo holders posted as a second root, tx [${srTx}](${EXPLORER}/tx/${srTx})`);
}

// ---- wait for the window on ledger time -------------------------------------------------------------
const srv = server(dep);
const ledgerTime = async () => Number((await srv.getLatestLedger()).closeTime);
const started = Date.now();
while ((await ledgerTime()) < Number(params.opens_at)) {
  if (Date.now() - started > 600_000) throw new Error("the voting window did not open within 10 minutes");
  await sleep(3000);
}

// ---- votes: random eligible members, each proved in memory and sent from a fresh one-time account --------
say();
say("## Anonymous votes (src/lib/anon.ts)");
say();
const day = await currentDay(dep);
say(`- today_days = ${day.days} (${formatDays(day.days)}), source ${day.source}, ledger close time ${day.closeTime}`);
expect(day.source === "ledger", "today_days was read from the ledger, not the client clock");
const pick = (n: number) => Number(crypto.getRandomValues(new Uint32Array(1))[0] % n);
const pool = [...eligible];
const voters = Array.from({ length: VOTES }, () => pool.splice(pick(pool.length), 1)[0]);
const tallyOf = async (c: number) => Number(await read<number>(dep, "tally", [xdr.ScVal.scvU32(c)]));
const before = [await tallyOf(0), await tallyOf(1)];
const cast: { hash: string; source: string; nullifier: string; choice: number; proofBytes: ReturnType<typeof proofToBytes>; signals: Uint8Array[] }[] = [];
for (const [k, m] of voters.entries()) {
  const choice = pick(2);
  const holder: Holder = {
    index: m.index,
    name: "cohort member",
    secret: m.secret.toString(),
    birth_days: m.birth_days.toString(),
    nationality: m.nationality.toString(),
    expiry: m.expiry.toString(),
    leaf: "0",
    path_siblings: registrar.path(m.index).siblings.map(String),
    path_index: registrar.path(m.index).indices,
  };
  const nullifier = nullifierOf(m.secret, params.election_id);
  const input = buildCircuitInput(holder, registrar.root.toString(), nullifier.toString(), {
    election_id: params.election_id,
    vote: BigInt(choice),
    min_birth_cutoff_days: BigInt(params.min_birth_cutoff_days),
    required_nationality: BigInt(params.required_nationality),
    today_days: BigInt(day.days),
  });
  // snarkjs runs out of process under node: its worker threads hang under bun (docs/web.md, Tests).
  const work = mkdtempSync(join(tmpdir(), "e2e-proof-"));
  writeFileSync(join(work, "input.json"), JSON.stringify(input));
  const t0 = Date.now();
  must(run("node_modules/.bin/snarkjs", ["groth16", "fullprove", join(work, "input.json"), `${ART}/main_js/main.wasm`, `${ART}/circuit_final.zkey`, join(work, "proof.json"), join(work, "public.json")]), "snarkjs fullprove");
  const proof = JSON.parse(readFileSync(join(work, "proof.json"), "utf8"));
  const publicSignals: string[] = JSON.parse(readFileSync(join(work, "public.json"), "utf8"));
  const verified = run("node_modules/.bin/snarkjs", ["groth16", "verify", `${ART}/verification_key.json`, join(work, "public.json"), join(work, "proof.json")]);
  rmSync(work, { recursive: true, force: true }); // input.json holds the secret; nothing of it stays on disk
  expect(verified.code === 0, `vote ${k + 1}: proof verifies locally with snarkjs (${Date.now() - t0} ms including proving)`);
  const proofBytes = proofToBytes(proof as SnarkjsProof);
  const signals = signalsToBytes(publicSignals);
  const res = await submitAnonymously(dep, proofBytes, signals);
  // The transcript names the transaction, its one-time source and the public nullifier, never the member or leaf index.
  say(`- vote ${k + 1}: choice ${choice}, tx [${res.hash}](${EXPLORER}/tx/${res.hash}) in ledger ${res.ledger}, one-time source ${res.ephemeralAccount}`);
  cast.push({ hash: res.hash, source: res.ephemeralAccount, nullifier: fr(nullifier.toString()), choice, proofBytes, signals });
}
const after = [await tallyOf(0), await tallyOf(1)];
const byChoice = [0, 1].map((c) => cast.filter((v) => v.choice === c).length);
expect(after[0] === before[0] + byChoice[0] && after[1] === before[1] + byChoice[1], `tally moved by exactly the votes cast: choice 0 = ${after[0]}, choice 1 = ${after[1]}`);
say(`- each vote is one of ${eligible.length} eligible leaves in the root; the secrets existed only in this process, so nothing outside it can tell which`);

// Read every transaction back from the RPC and inspect its source account.
for (const v of cast) {
  let got: rpc.Api.GetTransactionResponse = await srv.getTransaction(v.hash);
  for (let i = 0; i < 10 && got.status === "NOT_FOUND"; i++) {
    await sleep(1500);
    got = await srv.getTransaction(v.hash);
  }
  if (got.status !== "SUCCESS") throw new Error(`transaction ${v.hash} is ${got.status}`);
  const envelope = TransactionBuilder.fromXDR(got.envelopeXdr, PASSPHRASE);
  const source = "innerTransaction" in envelope ? envelope.innerTransaction.source : envelope.source;
  expect(source === v.source && source !== registrarAddr && source !== params.registrar, `tx ${v.hash.slice(0, 12)}: source is its one-time account, not the registrar (fee ${got.resultXdr.feeCharged()} stroops)`);
}
expect(new Set(cast.map((v) => v.source)).size === cast.length, "every vote came from a different one-time account");

// ---- replay -----------------------------------------------------------------------------------------
say();
say("## Replay of a spent nullifier");
say();
let replayError = "";
try {
  const r2 = await submitAnonymously(dep, cast[0].proofBytes, cast[0].signals);
  replayError = `ACCEPTED ${r2.hash}`;
} catch (e) {
  replayError = e instanceof Error ? e.message : String(e);
}
const parsed = parseChainError(replayError);
say(`- the first vote's proof again, from a new one-time account: ${parsed.exact} (${parsed.name})`);
expect(parsed.kind === "contract" && parsed.code === 14, "replayed nullifier rejected with NullifierUsed (#14)");
const final = [await tallyOf(0), await tallyOf(1)];
expect(final[0] === after[0] && final[1] === after[1], `tally unchanged after the replay: ${final.join(", ")}`);

// ---- auditor ----------------------------------------------------------------------------------------
say();
say("## Auditor (src/lib/auditChain.ts, src/lib/audit.ts)");
say();
await sleep(2000);
const load = await loadAuditSnapshot(dep);
load.snapshot.referenceVkHash = deployedVkHash; // the committed key is a different ceremony; compare with the key deployed here
if (load.eventsError) say(`- events error: ${load.eventsError}`);
say(`- RPC event window: ledgers ${load.ledgers.oldest} to ${load.ledgers.latest}`);
for (const c of runChecks(load.snapshot)) {
  // The vk check text names the committed key; here the reference was replaced with the key deployed in this run.
  const detail = c.id === "vk" ? c.detail.replace("computed in this browser from tests/deployed/vk.json", "computed from the key deployed in this run (reference overridden by this script)") : c.detail;
  say(`- ${c.status.toUpperCase()}: ${c.title}. ${detail}`);
  expect(c.status === "pass", `auditor check "${c.id}" is a pass (not "not conclusive")`);
}
const voteEvents = load.snapshot.votes ?? [];
expect(voteEvents.length === cast.length, `${voteEvents.length} vote_cast events for ${cast.length} votes`);
expect(cast.every((v) => voteEvents.some((e) => e.txHash === v.hash && e.nullifier === v.nullifier)), "each vote_cast event names its transaction and the nullifier Poseidon(secret, election_id)");

say();
say("## Summary");
say();
say(failures.length === 0 ? "All checks passed." : `${failures.length} check(s) failed: ${failures.join("; ")}`);
writeFileSync(TRANSCRIPT, lines.join("\n") + "\n");
console.log(`transcript written to ${TRANSCRIPT}`);
process.exit(failures.length === 0 ? 0 : 1);
