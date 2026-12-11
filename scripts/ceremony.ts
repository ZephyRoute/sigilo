// Multi-contribution Groth16 setup for circuits/eligible_vote, with public Stellar beacons.
//
//   bun scripts/ceremony.ts init                       phase 1: new BLS12-381 powers of tau
//   bun scripts/ceremony.ts contribute --name <who>    add a contribution to the current phase
//   bun scripts/ceremony.ts commit-beacon              pick a future testnet ledger and announce it on chain
//   bun scripts/ceremony.ts beacon                     wait for that ledger and apply its hash as the beacon
//   bun scripts/ceremony.ts phase2                     prepare phase 2 and start the circuit-specific key
//   bun scripts/ceremony.ts finalize                   export the key, import it with `ctg zk import-ceremony`
//   bun scripts/ceremony.ts verify                     re-check every contribution and the beacons offline
//
// The order is init, contribute (one or more), commit-beacon, beacon, phase2, contribute (one or more),
// commit-beacon, beacon, finalize. Every step appends to ceremony/transcript.json, which is committed; the large
// files (.ptau, .zkey) live in ceremony/work and are published as release assets (docs/ceremony.md).
//
// Each contribution mixes 64 bytes from the OS CSPRNG into snarkjs, which adds its own randomness. The beacon is the
// hash of a testnet ledger that had not closed when it was announced: the announcement is a transaction whose memo names
// the ledger, so anyone can check on chain that the beacon was fixed before its value existed. The beacon stops the
// last contributor from choosing the final key; it does not replace the need for one honest contributor.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Asset, BASE_FEE, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const ROOT = join(import.meta.dir, "..");
const DIR = join(ROOT, "ceremony");
const WORK = join(DIR, "work");
const OUT = join(DIR, "out");
const TRANSCRIPT = join(DIR, "transcript.json");
const R1CS = join(ROOT, ".artifacts/zk/eligible_vote/main.r1cs");
const SNARKJS = join(ROOT, "node_modules/.bin/snarkjs");
const POWER = 15; // 2^15 constraints, the size `ctg zk build` picks for this circuit
const BEACON_ITERATIONS_EXP = 10;
const BEACON_DELAY_LEDGERS = 36; // about three minutes at five seconds per ledger
const RPC = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const HORIZON = process.env.STELLAR_HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const FRIENDBOT = "https://friendbot.stellar.org";

type Phase = 1 | 2;
interface Step {
  phase: Phase;
  kind: "init" | "contribution" | "beacon" | "prepare" | "setup";
  file: string;
  sha256: string;
  name?: string;
  contributionHash?: string;
  beacon?: { ledger: number; hash: string; iterationsExp: number; announcedIn: { tx: string; ledger: number; memo: string } };
  at: string;
}
interface Transcript {
  circuit: string;
  curve: "bls12-381";
  power: number;
  snarkjs: string;
  r1csSha256?: string;
  steps: Step[];
  pendingBeacon?: { phase: Phase; ledger: number; announcedIn: { tx: string; ledger: number; memo: string } };
  final?: { zkeySha256: string; verificationKeySha256: string; vkHash: string; ptauSha256: string; wasmSha256: string; r1csSha256: string };
}

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const now = () => new Date().toISOString();
const die = (msg: string): never => {
  console.error(`ceremony: ${msg}`);
  process.exit(1);
};

function snarkjs(args: string[]): string {
  if (!existsSync(SNARKJS)) die("snarkjs not installed; run `bun install` first");
  const r = spawnSync(SNARKJS, args, { encoding: "utf8", maxBuffer: 1 << 26 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  if (r.status !== 0) die(`snarkjs ${args[0]} ${args[1] ?? ""} failed:\n${out}`);
  return out;
}

/** snarkjs prints a contribution hash as four indented lines of hex after a "Contribution Hash" header. */
function contributionHash(out: string): string | undefined {
  const at = out.search(/contribution hash/i);
  if (at < 0) return undefined;
  const hex = out.slice(at).split("\n").slice(1, 5).join(" ").match(/[0-9a-f]{8}/gi);
  return hex ? hex.join("") : undefined;
}

function load(): Transcript {
  if (!existsSync(TRANSCRIPT)) die("no transcript; run `bun scripts/ceremony.ts init` first");
  return JSON.parse(readFileSync(TRANSCRIPT, "utf8"));
}
const save = (t: Transcript) => writeFileSync(TRANSCRIPT, JSON.stringify(t, null, 2) + "\n");
const last = (t: Transcript) => t.steps[t.steps.length - 1];
const phaseOf = (t: Transcript): Phase => last(t).phase;
const workFile = (name: string) => join(WORK, name);
const record = (t: Transcript, s: Omit<Step, "sha256" | "at">) => {
  t.steps.push({ ...s, sha256: sha256(workFile(s.file)), at: now() });
  save(t);
};

async function rpc<T>(method: string, params?: unknown): Promise<T> {
  const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const body = (await res.json()) as { result?: T; error?: unknown };
  if (!body.result) die(`RPC ${method} failed: ${JSON.stringify(body.error)}`);
  return body.result as T;
}
const latestLedger = () => rpc<{ sequence: number; id: string }>("getLatestLedger");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

// ---- steps -------------------------------------------------------------------------

function init() {
  if (existsSync(TRANSCRIPT)) die("ceremony/transcript.json exists; this ceremony has already started");
  mkdirSync(WORK, { recursive: true });
  const version = JSON.parse(readFileSync(join(ROOT, "node_modules/snarkjs/package.json"), "utf8")).version;
  const t: Transcript = { circuit: "eligible_vote", curve: "bls12-381", power: POWER, snarkjs: version, steps: [] };
  snarkjs(["powersoftau", "new", "bls12-381", String(POWER), workFile("pot_0000.ptau")]);
  record(t, { phase: 1, kind: "init", file: "pot_0000.ptau" });
  console.log(`phase 1 started: ${workFile("pot_0000.ptau")}`);
}

function contribute() {
  const t = load();
  if (t.pendingBeacon) die("a beacon is announced for this phase; apply it before contributing");
  const name = arg("name") ?? die("--name <who> is required (it is public and goes into the transcript)");
  const phase = phaseOf(t);
  const prev = last(t).file;
  const n = t.steps.filter((s) => s.phase === phase && s.kind === "contribution").length + 1;
  const entropy = randomBytes(64).toString("hex");
  const next = phase === 1 ? `pot_${String(n).padStart(4, "0")}.ptau` : `circuit_${String(n).padStart(4, "0")}.zkey`;
  const out =
    phase === 1
      ? snarkjs(["powersoftau", "contribute", workFile(prev), workFile(next), `--name=${name}`, `-e=${entropy}`])
      : snarkjs(["zkey", "contribute", workFile(prev), workFile(next), `--name=${name}`, `-e=${entropy}`]);
  record(t, { phase, kind: "contribution", file: next, name, contributionHash: contributionHash(out) });
  console.log(`phase ${phase} contribution ${n} by ${name}: ${next}`);
}

async function commitBeacon() {
  const t = load();
  if (t.pendingBeacon) die(`a beacon is already announced for ledger ${t.pendingBeacon.ledger}`);
  const phase = phaseOf(t);
  if (last(t).kind !== "contribution") die("announce the beacon after at least one contribution to this phase");
  const kp = Keypair.random();
  const fund = await fetch(`${FRIENDBOT}?addr=${kp.publicKey()}`);
  if (!fund.ok) die(`friendbot answered ${fund.status}`);
  const horizon = new Horizon.Server(HORIZON);
  const target = (await latestLedger()).sequence + BEACON_DELAY_LEDGERS;
  const memo = `sigilo p${phase} beacon ${target}`;
  const account = await horizon.loadAccount(kp.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: kp.publicKey(), asset: Asset.native(), amount: "0.0000001" }))
    .addMemo(Memo.text(memo))
    .setTimeout(60)
    .build();
  tx.sign(kp);
  const sent = await horizon.submitTransaction(tx);
  if (sent.ledger >= target) die(`announcement landed in ledger ${sent.ledger}, not before ${target}; run commit-beacon again`);
  t.pendingBeacon = { phase, ledger: target, announcedIn: { tx: sent.hash, ledger: sent.ledger, memo } };
  save(t);
  console.log(`beacon for phase ${phase} will be the hash of testnet ledger ${target}`);
  console.log(`announced in ledger ${sent.ledger}, tx ${sent.hash} (memo "${memo}")`);
}

async function beacon() {
  const t = load();
  const p = t.pendingBeacon ?? die("no beacon announced; run commit-beacon first");
  while ((await latestLedger()).sequence < p.ledger) await sleep(5000);
  const page = await rpc<{ ledgers: { sequence: number; hash: string }[] }>("getLedgers", { startLedger: p.ledger, pagination: { limit: 1 } });
  const ledger = page.ledgers.find((l) => l.sequence === p.ledger) ?? die(`ledger ${p.ledger} not returned by the RPC`);
  const prev = last(t).file;
  const next = p.phase === 1 ? "pot_beacon.ptau" : "circuit_final.zkey";
  if (p.phase === 1) snarkjs(["powersoftau", "beacon", workFile(prev), workFile(next), ledger.hash, String(BEACON_ITERATIONS_EXP), "-n=Stellar testnet ledger " + p.ledger]);
  else snarkjs(["zkey", "beacon", workFile(prev), workFile(next), ledger.hash, String(BEACON_ITERATIONS_EXP), "-n=Stellar testnet ledger " + p.ledger]);
  delete t.pendingBeacon;
  record(t, { phase: p.phase, kind: "beacon", file: next, beacon: { ledger: p.ledger, hash: ledger.hash, iterationsExp: BEACON_ITERATIONS_EXP, announcedIn: p.announcedIn } });
  console.log(`phase ${p.phase} beacon applied: ledger ${p.ledger}, hash ${ledger.hash}`);
}

function phase2() {
  const t = load();
  if (last(t).kind !== "beacon" || last(t).phase !== 1) die("phase 2 starts after the phase 1 beacon");
  if (!existsSync(R1CS)) die(`${R1CS} missing; run \`npx ctg zk build eligible_vote\` first`);
  snarkjs(["powersoftau", "prepare", "phase2", workFile(last(t).file), workFile("pot_final.ptau")]);
  record(t, { phase: 1, kind: "prepare", file: "pot_final.ptau" });
  t.r1csSha256 = sha256(R1CS);
  snarkjs(["groth16", "setup", R1CS, workFile("pot_final.ptau"), workFile("circuit_0000.zkey")]);
  record(t, { phase: 2, kind: "setup", file: "circuit_0000.zkey" });
  console.log("phase 2 started: circuit_0000.zkey");
}

async function finalize() {
  const t = load();
  if (last(t).kind !== "beacon" || last(t).phase !== 2) die("finalize runs after the phase 2 beacon");
  mkdirSync(OUT, { recursive: true });
  copyFileSync(workFile("circuit_final.zkey"), join(OUT, "circuit_final.zkey"));
  copyFileSync(workFile("pot_final.ptau"), join(OUT, "pot_final.ptau"));
  // The witness generator and constraint system the key was made for, published with it so the browser can prove.
  copyFileSync(join(ROOT, ".artifacts/zk/eligible_vote/main_js/main.wasm"), join(OUT, "main.wasm"));
  copyFileSync(R1CS, join(OUT, "main.r1cs"));
  snarkjs(["zkey", "export", "verificationkey", join(OUT, "circuit_final.zkey"), join(OUT, "verification_key.json")]);
  const { vkHash } = await import("./vk.ts");
  t.final = {
    zkeySha256: sha256(join(OUT, "circuit_final.zkey")),
    verificationKeySha256: sha256(join(OUT, "verification_key.json")),
    vkHash: vkHash(join(OUT, "verification_key.json")),
    ptauSha256: sha256(join(OUT, "pot_final.ptau")),
    wasmSha256: sha256(join(OUT, "main.wasm")),
    r1csSha256: sha256(join(OUT, "main.r1cs")),
  };
  if (t.r1csSha256 && t.final.r1csSha256 !== t.r1csSha256) die("main.r1cs changed since phase 2 started; rebuild was run in between");
  save(t);
  // Participants are people, not contributions: a name is "<who>, contribution <n>", so count the distinct <who>.
  const contributors = new Set(t.steps.filter((s) => s.kind === "contribution").map((s) => (s.name ?? "").split(",")[0].trim())).size;
  const r = spawnSync(
    "npx",
    ["ctg", "zk", "import-ceremony", "eligible_vote", "--ceremony", OUT, "--ceremony-name", "sigilo eligible_vote v1", "--participants", String(contributors), ...(arg("source-url") ? ["--source-url", arg("source-url")!] : [])],
    { stdio: "inherit", cwd: ROOT },
  );
  if (r.status !== 0) die("ctg zk import-ceremony failed");
  console.log(`final key imported; vk hash ${t.final.vkHash}`);
}

function verify() {
  const t = load();
  const ptau = existsSync(join(OUT, "pot_final.ptau")) ? join(OUT, "pot_final.ptau") : workFile("pot_final.ptau");
  const zkey = existsSync(join(OUT, "circuit_final.zkey")) ? join(OUT, "circuit_final.zkey") : workFile("circuit_final.zkey");
  console.log(snarkjs(["powersoftau", "verify", ptau]).split("\n").filter((l) => /contribution|beacon|hash|ok|valid/i.test(l)).join("\n"));
  console.log(snarkjs(["zkey", "verify", R1CS, ptau, zkey]).split("\n").filter((l) => /contribution|beacon|hash|ok|valid/i.test(l)).join("\n"));
  for (const s of t.steps.filter((x) => x.kind === "beacon")) {
    console.log(`phase ${s.phase} beacon: ledger ${s.beacon!.ledger} hash ${s.beacon!.hash}, announced in ledger ${s.beacon!.announcedIn.ledger} (tx ${s.beacon!.announcedIn.tx})`);
  }
  if (t.final) {
    const got = sha256(zkey);
    if (got !== t.final.zkeySha256) die(`final zkey sha256 ${got} differs from the transcript ${t.final.zkeySha256}`);
    console.log(`final zkey matches the transcript (sha256 ${got})`);
  }
}

const cmd = process.argv[2];
const steps: Record<string, () => unknown> = { init, contribute, "commit-beacon": commitBeacon, beacon, phase2, finalize, verify };
if (!cmd || !steps[cmd]) die(`usage: bun scripts/ceremony.ts <${Object.keys(steps).join("|")}>`);
await steps[cmd]();
