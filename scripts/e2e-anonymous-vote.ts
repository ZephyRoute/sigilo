// End-to-end proof of the anonymous submission path on Stellar TESTNET: `bun scripts/e2e-anonymous-vote.ts`
// (run from the repository root, after `npx ctg zk build eligible_vote` and `npx ctg build`).
//
//   1. a throwaway registrar identity (Stellar CLI alias, friendbot funded) deploys a FRESH verifier and election
//      through `ctg deploy`, exactly like scripts/demo-testnet.ts
//   2. the registrar (registrar/issue.ts) issues a synthetic credential and posts the root before the window opens
//   3. the voter proof is built with the web's circuit input builder (src/lib/inputs.ts) and snarkjs, with
//      today_days taken from the ledger (src/lib/ledgerDay.ts)
//   4. the vote is cast through src/lib/anon.ts: a fresh ephemeral keypair funded by friendbot is the transaction source
//   5. the transaction is read back from the RPC and its source account is compared with the registrar identity
//   6. the same nullifier is submitted again and must be refused with NullifierUsed (#14)
//   7. the auditor logic (src/lib/auditChain.ts, src/lib/audit.ts) runs against the new election; every check must pass
//
// Keys of the registrar stay in the Stellar CLI's local config and are never read or printed. The voter secret is
// generated in memory and never printed. Testnet only. Writes docs/testnet-transcript-anonymous.md.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
if (!existsSync("caatinga.artifacts.json")) writeFileSync("caatinga.artifacts.json", JSON.stringify({ version: 2, project: "duplicata-zk", networks: {} }));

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
say(`- note: the circuit source is unchanged but \`ctg zk build\` reruns the development ceremony, so this key ${sameAsCommitted ? "equals" : "differs from"} the committed one. The auditor below is given the hash of the key deployed here as its reference.`);

// ---- registrar issues a synthetic credential and posts the root ---------------------------------------
say();
say("## Registrar");
say();
const voter = voterKeygen(); // secret stays in memory
const registrar = new Registrar({ salt: Buffer.from(crypto.getRandomValues(new Uint8Array(32))), store: new MemoryStore() });
const mrz = buildTd3({ issuing: "BRA", documentNumber: `E2E${RUN_ID.toUpperCase().slice(0, 6)}`, nationality: "BRA", birth: "900517", expiry: "320101" });
const issued = registrar.issue(mrz, voter.commitment);
const rootHex = fr(issued.root.toString());
say(`- synthetic credential issued at leaf ${issued.leafIndex}: birth ${formatDays(daysSince1900(1990, 5, 17))}, nationality 076, expiry 2032-01-01`);
const setRoot = run("stellar", ["contract", "invoke", "--id", ELECTION, "--source", REGISTRAR, "--network", NET, "--", "set_root", "--root", rootHex]);
const setRootTx = /explorer\/testnet\/tx\/([0-9a-f]{64})/.exec(setRoot.err)?.[1];
expect(setRoot.code === 0 && !!setRootTx, `set_root accepted before the window opens, tx [${setRootTx}](${EXPLORER}/tx/${setRootTx})`);
say(`- root ${rootHex}`);

// ---- wait for the window on ledger time -------------------------------------------------------------
const srv = server(dep);
const ledgerTime = async () => Number((await srv.getLatestLedger()).closeTime);
const started = Date.now();
while ((await ledgerTime()) < Number(params.opens_at)) {
  if (Date.now() - started > 600_000) throw new Error("the voting window did not open within 10 minutes");
  await sleep(3000);
}

// ---- proof ------------------------------------------------------------------------------------------
say();
say("## Proof");
say();
const day = await currentDay(dep);
say(`- today_days = ${day.days} (${formatDays(day.days)}), source ${day.source}, ledger close time ${day.closeTime}`);
expect(day.source === "ledger", "today_days was read from the ledger, not the client clock");
const holder: Holder = {
  index: issued.leafIndex,
  name: "e2e",
  secret: voter.secret.toString(),
  birth_days: daysSince1900(1990, 5, 17).toString(),
  nationality: "76",
  expiry: daysSince1900(2032, 1, 1).toString(),
  leaf: issued.leaf.toString(),
  path_siblings: issued.path.siblings.map(String),
  path_index: issued.path.indices,
};
const nullifier = nullifierOf(voter.secret, params.election_id);
const input = buildCircuitInput(holder, issued.root.toString(), nullifier.toString(), {
  election_id: params.election_id,
  vote: 1n,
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
expect(verified.code === 0, `proof verifies locally with snarkjs (${Date.now() - t0} ms including proving)`);
const proofBytes = proofToBytes(proof as SnarkjsProof);
const signals = signalsToBytes(publicSignals);

// ---- anonymous cast ---------------------------------------------------------------------------------
say();
say("## Anonymous cast (src/lib/anon.ts)");
say();
const tallyOf = async (c: number) => Number(await read<number>(dep, "tally", [xdr.ScVal.scvU32(c)]));
const before = [await tallyOf(0), await tallyOf(1)];
const stages: string[] = [];
const res = await submitAnonymously(dep, proofBytes, signals, { onStage: (s) => stages.push(s) });
say(`- stages ${stages.join(" -> ")}; ephemeral source account ${res.ephemeralAccount}`);
say(`- cast_vote tx [${res.hash}](${EXPLORER}/tx/${res.hash}) in ledger ${res.ledger}`);
const after = [await tallyOf(0), await tallyOf(1)];
expect(after[1] === before[1] + 1 && after[0] === before[0], `tally(1) ${before[1]} -> ${after[1]}, tally(0) unchanged at ${after[0]}`);

// Read the transaction back from the RPC and inspect its source account and fee.
let got: rpc.Api.GetTransactionResponse = await srv.getTransaction(res.hash);
for (let i = 0; i < 10 && got.status === "NOT_FOUND"; i++) {
  await sleep(1500);
  got = await srv.getTransaction(res.hash);
}
if (got.status !== "SUCCESS") throw new Error(`transaction ${res.hash} is ${got.status}`);
const envelope = TransactionBuilder.fromXDR(got.envelopeXdr, PASSPHRASE);
const source = "innerTransaction" in envelope ? envelope.innerTransaction.source : envelope.source;
const fee = got.resultXdr.feeCharged().toString();
say(`- source account read back from the RPC (getTransaction): ${source}; fee charged ${fee} stroops; closed ${new Date(got.createdAt * 1000).toISOString()}`);
expect(source === res.ephemeralAccount, "transaction source is the ephemeral account");
expect(source !== registrarAddr, "transaction source is NOT the registrar identity");
expect(!!source && source !== params.registrar, "transaction source is NOT the election registrar");
const horizon = await fetch(`https://horizon-testnet.stellar.org/transactions/${res.hash}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
if (horizon) {
  say(`- source account read back from Horizon: ${horizon.source_account}, fee charged ${horizon.fee_charged}`);
  expect(horizon.source_account === res.ephemeralAccount && horizon.source_account !== registrarAddr, "Horizon agrees: source is the ephemeral account, not the registrar");
} else say("- Horizon did not answer; the RPC reading above is the evidence");
const day2 = Math.floor(got.createdAt / 86_400) + 25_567;
say(`- ledger day at inclusion ${day2}, proven today_days ${day.days} (contract accepts [ledger_day, ledger_day + 1])`);

// ---- replay -----------------------------------------------------------------------------------------
say();
say("## Replay of the same nullifier");
say();
let replayError = "";
try {
  const r2 = await submitAnonymously(dep, proofBytes, signals);
  replayError = `ACCEPTED ${r2.hash}`;
} catch (e) {
  replayError = e instanceof Error ? e.message : String(e);
}
const parsed = parseChainError(replayError);
say(`- second vote with the same nullifier from a new ephemeral account: ${parsed.exact} (${parsed.name})`);
expect(parsed.kind === "contract" && parsed.code === 14, "replayed nullifier rejected with NullifierUsed (#14)");
const final = [await tallyOf(0), await tallyOf(1)];
expect(final[1] === after[1] && final[0] === after[0], `tally unchanged after the replay: ${final.join(", ")}`);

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
expect(voteEvents.length === 1 && voteEvents[0].txHash === res.hash, "the vote_cast event points at the cast transaction");
expect(voteEvents[0]?.nullifier === fr(nullifier.toString()), "the event nullifier equals Poseidon(secret, election_id)");

say();
say("## Summary");
say();
say(failures.length === 0 ? "All checks passed." : `${failures.length} check(s) failed: ${failures.join("; ")}`);
writeFileSync(TRANSCRIPT, lines.join("\n") + "\n");
console.log(`transcript written to ${TRANSCRIPT}`);
process.exit(failures.length === 0 ? 0 : 1);
