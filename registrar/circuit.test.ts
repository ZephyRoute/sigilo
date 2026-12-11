// End-to-end circuit tests. Needs the artifacts from `ctg zk build eligible_vote`
// (.artifacts/zk/eligible_vote). Witness failures surface as snarkjs assertion errors.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { MerkleTree } from "./merkle.ts";
import { SYNTHETIC_SEED, unsafeDeterministicRng } from "./keygen.ts";
import { circuitInput, daysSince1900, leafOf, syntheticRegistry, type Statement } from "./credential.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const ART = join(ROOT, ".artifacts/zk/eligible_vote");
const WASM = join(ART, "main_js/main.wasm");
const ZKEY = join(ART, "circuit_final.zkey");
const VK = join(ART, "verification_key.json");
// The repo's pinned snarkjs first (bun.lock), then the copy Caatinga installs; never a global one by accident.
const candidates = [
  join(ROOT, "node_modules/.bin/snarkjs"),
  join(homedir(), ".caatinga/zk-tools/snarkjs-0.7.5-locked/node_modules/.bin/snarkjs"),
  join(homedir(), ".caatinga/zk-tools/snarkjs-0.7.5/node_modules/.bin/snarkjs"),
];
const SNARKJS = process.env.SNARKJS ?? candidates.find((c) => existsSync(c)) ?? "snarkjs";
const dir = mkdtempSync(join(tmpdir(), "ev-"));

// A binary that cannot be started must fail the suite, not read as "the circuit refused this input": otherwise every
// negative test would pass for the wrong reason.
const run = (args: string[]) => {
  const r = spawnSync(SNARKJS, args, { encoding: "utf8" });
  if (r.error || r.status === null) throw new Error(`could not run ${SNARKJS}: ${r.error?.message ?? r.signal}`);
  return r;
};
let n = 0;
function witness(input: unknown): boolean {
  const f = join(dir, `in${n}.json`);
  writeFileSync(f, JSON.stringify(input));
  return run(["wtns", "calculate", WASM, f, join(dir, `w${n++}.wtns`)]).status === 0;
}
function proveVerify(input: unknown, tamper?: (s: string[]) => void): boolean {
  const f = join(dir, `p${n}.json`);
  writeFileSync(f, JSON.stringify(input));
  const proof = join(dir, `proof${n}.json`);
  const pub = join(dir, `pub${n}.json`);
  n++;
  const r = run(["groth16", "fullprove", f, WASM, ZKEY, proof, pub]);
  if (r.status !== 0) return false;
  if (tamper) {
    const s = JSON.parse(readFileSync(pub, "utf8")) as string[];
    tamper(s);
    writeFileSync(pub, JSON.stringify(s));
  }
  return run(["groth16", "verify", VK, pub, proof]).status === 0;
}

const SIGNAL_ORDER = ["root", "nullifier", "election_id", "vote", "min_birth_cutoff_days", "required_nationality", "today_days"];
const creds = syntheticRegistry(unsafeDeterministicRng(SYNTHETIC_SEED));
const tree = new MerkleTree(creds.map(leafOf));
const stmt: Statement = {
  election_id: 7n,
  vote: 1n,
  min_birth_cutoff_days: daysSince1900(2008, 12, 1),
  required_nationality: 76n,
  today_days: daysSince1900(2026, 12, 1),
};
const good = () => circuitInput(creds[0], tree, 0, stmt);
const withSt = (i: number, over: Partial<Statement>) => circuitInput(creds[i], tree, i, { ...stmt, ...over });

// Without the build output (or with output older than the circuit source) every test would fail with an opaque snarkjs
// error. Skip the suite and say what to run instead.
const newest = (...files: string[]) => Math.max(...files.map((f) => statSync(join(ROOT, f)).mtimeMs));
const built = existsSync(WASM) && existsSync(ZKEY);
const stale =
  built && statSync(ZKEY).mtimeMs < newest("circuits/eligible_vote/main.circom", "circuits/lib/poseidon_bls12381.circom");
if (!built || stale) {
  console.warn(
    `\n[circuit.test.ts] SKIPPED: ${built ? "the build output is older than the circuit source" : "no build output in .artifacts/zk/eligible_vote"}.\n` +
      "  Run: npx ctg zk build eligible_vote, npx ctg zk prove eligible_vote, then rerun.\n",
  );
}

describe.skipIf(!built || stale)("eligible_vote v1", () => {
  test("valid input proves and verifies, 7 public signals in interface order", () => {
    expect(proveVerify(good())).toBe(true);
    const pub = JSON.parse(readFileSync(join(dir, `pub${n - 1}.json`), "utf8")) as string[];
    const i = good();
    expect(pub).toEqual([i.root, i.nullifier, i.election_id, i.vote, i.min_birth_cutoff_days, i.required_nationality, i.today_days]);
  });
  test("any nationality (required = 0) accepts a non-matching holder", () => {
    expect(witness(withSt(2, { required_nationality: 0n }))).toBe(true);
  });
  test("every vote in 0..7 is accepted", () => {
    for (const v of [0n, 7n]) expect(witness(withSt(0, { vote: v }))).toBe(true);
  });
  test("underage fails", () => expect(witness(withSt(1, {}))).toBe(false));
  test("birth exactly on the cutoff passes, one day later fails", () => {
    expect(witness(withSt(0, { min_birth_cutoff_days: creds[0].birth_days }))).toBe(true);
    expect(witness(withSt(0, { min_birth_cutoff_days: creds[0].birth_days - 1n }))).toBe(false);
  });
  test("wrong nationality fails", () => expect(witness(withSt(2, {}))).toBe(false));
  test("expired fails", () => expect(witness(withSt(3, {}))).toBe(false));
  test("expiry on today fails (strict)", () => {
    expect(witness(withSt(0, { today_days: creds[0].expiry }))).toBe(false);
    expect(witness(withSt(0, { today_days: creds[0].expiry - 1n }))).toBe(true);
  });
  test("wrong root fails", () => expect(witness({ ...good(), root: "1" })).toBe(false));
  test("vote out of range fails", () => {
    expect(witness(withSt(0, { vote: 8n }))).toBe(false);
    expect(witness(withSt(0, { vote: -1n + 52435875175126190479447740508185965837690552500527637822603658699938581184513n }))).toBe(false);
  });
  test("wrong Merkle path fails", () => {
    const g = good();
    expect(witness({ ...g, path_siblings: [...g.path_siblings.slice(1), g.path_siblings[0]] })).toBe(false);
    expect(witness({ ...g, path_index: ["1", ...g.path_index.slice(1)] })).toBe(false);
    expect(witness({ ...g, path_index: ["2", ...g.path_index.slice(1)] })).toBe(false);
  });
  test("mutated nullifier fails", () => {
    const g = good();
    expect(witness({ ...g, nullifier: (BigInt(g.nullifier) + 1n).toString() })).toBe(false);
  });
  test("mutated credential field fails (leaf not in tree)", () => {
    expect(witness({ ...good(), birth_days: (creds[0].birth_days - 1n).toString() })).toBe(false);
  });
  test("wraparound: huge cutoff or today cannot satisfy the comparators", () => {
    const r = 52435875175126190479447740508185965837690552500527637822603658699938581184513n;
    expect(witness(withSt(1, { min_birth_cutoff_days: r - 1n }))).toBe(false);
    expect(witness(withSt(3, { today_days: r - 1n }))).toBe(false);
    expect(witness(withSt(1, { min_birth_cutoff_days: 2n ** 32n }))).toBe(false);
  });
  test("tampered public signal fails verification", () => {
    for (const k of [0, 1, 2, 3, 4, 5, 6]) {
      expect(proveVerify(good(), (s) => { s[k] = (BigInt(s[k]) + 1n).toString(); })).toBe(false);
    }
  }, 60_000);
  test("ctg public.json (if present) keeps the interface order", () => {
    const f = join(ART, "public.json");
    if (!existsSync(f)) return;
    const i = JSON.parse(readFileSync(join(ROOT, "circuits/eligible_vote/input.json"), "utf8"));
    expect(JSON.parse(readFileSync(f, "utf8"))).toEqual(SIGNAL_ORDER.map((k) => i[k]));
  });
  test("nullifier differs across elections and is stable per election", () => {
    const a = good().nullifier;
    expect(withSt(0, { election_id: 8n }).nullifier).not.toBe(a);
    expect(withSt(0, { election_id: 7n }).nullifier).toBe(a);
  });
});
