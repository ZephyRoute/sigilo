// Deploys a fresh election for the attack lab on Stellar TESTNET and writes src/lib/lab.target.json:
//   bun scripts/setup-lab-election.ts      (after `npx ctg zk build eligible_vote` and `npx ctg build`)
//
// A throwaway registrar identity (Stellar CLI alias, friendbot funded; its key never leaves the CLI config) deploys a
// verifier and an election through `ctg deploy`, posts the synthetic registry root before the window opens and, once it
// opens, casts ONE vote for holder 0 through src/lib/anon.ts. That spent nullifier is what the lab's replay case needs.
// The window stays open for 60 days (LAB_HOURS) so the page keeps working. Testnet only.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { REGISTRY, buildCircuitInput } from "../src/lib/inputs.ts";
import { nullifierOf } from "../src/lib/poseidon2.ts";
import { proofToBytes, signalsToBytes } from "../src/lib/encode.ts";
import { currentDay } from "../src/lib/ledgerDay.ts";
import { submitAnonymously } from "../src/lib/anon.ts";
import { readParams, server } from "../src/lib/chain.ts";
import type { Deployment } from "../src/lib/config.ts";
import { vkHash } from "./vk.ts";
import { ART, proveOutOfProcess } from "./lab-common.ts";

const NET = "testnet";
const RPC = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const PASSPHRASE = "Test SDF Network ; September 2015";
const EXPLORER = `https://stellar.expert/explorer/${NET}`;
const RUN_ID = Date.now().toString(36);
const REGISTRAR = `zk-lab-${RUN_ID}-reg`;
const ELECTION_ID = process.env.LAB_ELECTION_ID ?? "21";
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

if (!existsSync(`${ART}/circuit_final.zkey`)) throw new Error("missing proving artifacts: run `npx ctg zk build eligible_vote` first");
if (!existsSync("caatinga.artifacts.json")) writeFileSync("caatinga.artifacts.json", JSON.stringify({ version: 2, project: "sigilo", networks: {} }));

must(run("stellar", ["keys", "generate", REGISTRAR, "--network", NET]), `create ${REGISTRAR}`);
for (let i = 1; ; i++) {
  if (run("stellar", ["keys", "fund", REGISTRAR, "--network", NET]).code === 0) break;
  if (i === 5) throw new Error("friendbot could not fund the throwaway registrar");
  await sleep(2000 * 2 ** (i - 1));
}
console.log(`registrar alias ${REGISTRAR}`);
must(run("npx", ["ctg", "deploy", "--network", NET, "--source", REGISTRAR, "--force"], { ELECTION_OPENS_IN_SECONDS: "90", ELECTION_HOURS: process.env.LAB_HOURS ?? "1440", ELECTION_ID }), "ctg deploy");
const deployed = JSON.parse(readFileSync("caatinga.artifacts.json", "utf8")).networks[NET].contracts;
const dep: Deployment = { election: deployed.election.contractId, verifier: deployed.verifier.contractId, rpcUrl: RPC, networkPassphrase: PASSPHRASE, explorerBase: EXPLORER };
const params = await readParams(dep);
console.log(`election ${dep.election}\nverifier ${dep.verifier}\nelection_id ${params.election_id}, opens_at ${params.opens_at}, closes_at ${params.closes_at}`);

must(run("stellar", ["contract", "invoke", "--id", dep.election, "--source", REGISTRAR, "--network", NET, "--", "set_root", "--root", REGISTRY.rootHex]), "set_root");
console.log(`registry root posted: ${REGISTRY.rootHex}`);

const srv = server(dep);
const started = Date.now();
while (Number((await srv.getLatestLedger()).closeTime) < Number(params.opens_at)) {
  if (Date.now() - started > 600_000) throw new Error("the window did not open within 10 minutes");
  await sleep(3000);
}

const REPLAY_HOLDER = 0;
const h = REGISTRY.holders[REPLAY_HOLDER];
const day = await currentDay(dep);
const input = buildCircuitInput(h, REGISTRY.root, nullifierOf(BigInt(h.secret), params.election_id).toString(), {
  election_id: params.election_id,
  vote: 1n,
  min_birth_cutoff_days: BigInt(params.min_birth_cutoff_days),
  required_nationality: BigInt(params.required_nationality),
  today_days: BigInt(day.days),
});
const { proof, publicSignals } = proveOutOfProcess(input);
const res = await submitAnonymously(dep, proofToBytes(proof), signalsToBytes(publicSignals));
console.log(`holder ${REPLAY_HOLDER} voted once: tx ${res.hash} ledger ${res.ledger}`);

const target = {
  election: dep.election,
  verifier: dep.verifier,
  rpcUrl: RPC,
  networkPassphrase: PASSPHRASE,
  explorerBase: EXPLORER,
  electionId: params.election_id.toString(),
  vkHash: vkHash(`${ART}/verification_key.json`),
  deployedAt: new Date().toISOString(),
  closesAt: Number(params.closes_at),
  validHolder: 4,
  replayHolder: REPLAY_HOLDER,
  replayVote: { tx: res.hash, ledger: res.ledger ?? null },
};
writeFileSync("src/lib/lab.target.json", `${JSON.stringify(target, null, 2)}\n`);
console.log("wrote src/lib/lab.target.json");
