import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ELECTION_ERRORS, CIRCUIT_ASSERT_LINES, explainChainError, parseChainError, parseWitnessError } from "../../src/lib/errors";
import { resolveConfig, TESTNET } from "../../src/lib/config";
import { REGISTRY, buildCircuitInput, formatDays, previewEligibility, todayDays } from "../../src/lib/inputs";
import { beBytes, g1Bytes, g2Bytes, proofToBytes, toHex, withSignal, signalsToBytes, SIG } from "../../src/lib/encode";
import { nullifierOf, poseidon2 } from "../../src/lib/poseidon2";
import { poseidon2 as registrarPoseidon2 } from "../../registrar/poseidon.ts";
import { proofArg } from "../../scripts/vk.ts";
import { buildRegistry } from "../../scripts/gen-web-fixture.ts";

const ID = "CAFYOFJGYV4QQASGMP5OS46OMCQFXU6GYGV5VSTJ6MLJPNMRIGBUWLQB";
const ID2 = "CAFHPWRN25CKRNPTXKUVI2RBGCAAV7XRJV5FFIU24Z55AA7VY4TROUFC";

describe("error mapping", () => {
  test("contract errors carry code, name and the exact host token", () => {
    const e = parseChainError("HostError: Error(Contract, #15)\n\nEvent log (newest first): ...");
    expect(e).toMatchObject({ kind: "contract", code: 15, name: "InvalidProof", exact: "Error(Contract, #15)" });
    expect(parseChainError("simulation failed: Error(Contract, #14)").name).toBe("NullifierUsed");
  });
  test("auth errors are recognised", () => {
    expect(parseChainError("HostError: Error(Auth, InvalidAction)")).toMatchObject({ kind: "auth", name: "InvalidAction", exact: "Error(Auth, InvalidAction)" });
  });
  test("a thrown chain error is shown with its name and explanation", () => {
    expect(explainChainError("HostError: Error(Contract, #14)\n\nEvent log (newest first): ...")).toBe(
      "Error(Contract, #14) NullifierUsed: This nullifier already voted in this election.",
    );
    expect(explainChainError("HostError: Error(Auth, InvalidAction)")).toStartWith("Error(Auth, InvalidAction) InvalidAction: ");
    expect(explainChainError("friendbot did not fund the account")).toBe("friendbot did not fund the account");
  });
  test("unknown codes and text do not throw", () => {
    expect(parseChainError("Error(Contract, #99)").name).toBe("UnknownContractError");
    expect(parseChainError("socket hang up").kind).toBe("unknown");
  });
  test("the table matches ElectionError in the contract source", () => {
    const src = readFileSync("contracts/election/src/lib.rs", "utf8");
    const fromSource = new Map<number, string>();
    for (const m of src.matchAll(/^\s+(\w+) = (\d+),/gm)) fromSource.set(Number(m[2]), m[1]);
    expect(fromSource.size).toBeGreaterThan(10);
    for (const [code, name] of fromSource) expect(ELECTION_ERRORS[code]?.name).toBe(name);
    expect(Object.keys(ELECTION_ERRORS).length).toBe(fromSource.size);
  });
  test("witness assertions map to the failing predicate", () => {
    const w = parseWitnessError("Error: Assert Failed. Error in template EligibleVote_208 line: 74\n at x");
    expect(w).toMatchObject({ template: "EligibleVote_208", line: 74 });
    expect(w?.constraint).toContain("age");
    expect(parseWitnessError("Signal nullifier not found")).toBeNull();
  });
  test("assert line table points at === constraints in main.circom", () => {
    const lines = readFileSync("circuits/eligible_vote/main.circom", "utf8").split("\n");
    for (const n of Object.keys(CIRCUIT_ASSERT_LINES)) expect(lines[Number(n) - 1]).toContain("===");
  });
});

describe("config", () => {
  test("empty when nothing is set", () => {
    expect(resolveConfig(null, {}).status).toBe("empty");
    expect(resolveConfig({}, { VITE_ELECTION_ID: "" }).status).toBe("empty");
  });
  test("ready from json, defaults to testnet", () => {
    const r = resolveConfig({ election: ID, verifier: ID2 }, {});
    expect(r.status).toBe("ready");
    if (r.status === "ready") expect(r.deployment).toMatchObject({ election: ID, verifier: ID2, rpcUrl: TESTNET.rpcUrl });
  });
  test("env fills in what the json lacks and json wins on conflict", () => {
    const r = resolveConfig({ election: ID }, { VITE_VERIFIER_ID: ID2, VITE_ELECTION_ID: ID2 });
    if (r.status !== "ready") throw new Error("expected ready");
    expect(r.deployment.election).toBe(ID);
    expect(r.deployment.verifier).toBe(ID2);
  });
  test("invalid ids and half configs are reported", () => {
    expect(resolveConfig({ election: "nope", verifier: ID2 }, {})).toMatchObject({ status: "invalid" });
    const half = resolveConfig({ election: ID }, {});
    expect(half.status).toBe("invalid");
    if (half.status === "invalid") expect(half.problems.join(" ")).toContain("Verifier");
  });
});

describe("input building", () => {
  const params = { min_birth_cutoff_days: 39776n, required_nationality: 76n, today_days: BigInt(todayDays(new Date("2026-11-27T12:00:00Z"))) };
  test("date helpers match the contract constant", () => {
    expect(todayDays(new Date("1970-01-01T00:00:00Z"))).toBe(25567);
    expect(formatDays(25567)).toBe("1970-01-01");
    expect(formatDays(REGISTRY.holders[0].birth_days)).toBe("1990-05-17");
  });
  test("eligibility preview over the five synthetic holders", () => {
    const [adult, minor, foreign, expired, second] = REGISTRY.holders.map((h) => previewEligibility(h, params));
    expect(adult.all).toBe(true);
    expect(minor).toMatchObject({ adult: false, all: false });
    expect(foreign).toMatchObject({ nationality: false, all: false });
    expect(expired).toMatchObject({ notExpired: false, all: false });
    expect(second.all).toBe(true);
    expect(previewEligibility(REGISTRY.holders[2], { ...params, required_nationality: 0n }).all).toBe(true);
  });
  test("circuit input has every signal, decimal strings, and the path", () => {
    const h = REGISTRY.holders[0];
    const nul = nullifierOf(BigInt(h.secret), 7n).toString();
    const i = buildCircuitInput(h, REGISTRY.root, nul, { election_id: 7n, vote: 1n, ...params });
    expect(Object.keys(i).sort()).toEqual(
      ["root", "nullifier", "election_id", "vote", "min_birth_cutoff_days", "required_nationality", "today_days", "secret", "birth_days", "nationality", "expiry", "path_siblings", "path_index"].sort(),
    );
    expect(i.election_id).toBe("7");
    expect((i.path_siblings as string[]).length).toBe(10);
    expect((i.path_index as string[]).every((b) => b === "0" || b === "1")).toBe(true);
  });
  test("committed fixture matches the registrar", () => {
    expect(JSON.parse(JSON.stringify(buildRegistry()))).toEqual(JSON.parse(JSON.stringify(REGISTRY)));
  });
  test("browser poseidon2 matches the registrar implementation", () => {
    for (const [a, b] of [[1n, 2n], [123456789n, 7n], [987654321n, 8n]]) expect(poseidon2(a, b)).toBe(registrarPoseidon2(a, b));
  });
});

describe("encoding", () => {
  test("beBytes pads, orders and rejects overflow", () => {
    expect(toHex(beBytes(258n, 4))).toBe("00000102");
    expect(() => beBytes(2n ** 32n, 4)).toThrow();
  });
  test("proof layout equals scripts/vk.ts (G2 halves swapped)", () => {
    const big = (n: number) => (BigInt(n) * 10n ** 30n + 12345n).toString();
    const proof = { pi_a: [big(1), big(2), "1"], pi_b: [[big(3), big(4)], [big(5), big(6)], ["1", "0"]], pi_c: [big(7), big(8), "1"] };
    const dir = mkdtempSync(join(tmpdir(), "proof-"));
    writeFileSync(join(dir, "p.json"), JSON.stringify(proof));
    const ref = JSON.parse(proofArg(join(dir, "p.json")));
    const mine = proofToBytes(proof);
    expect(toHex(mine.a)).toBe(ref.a);
    expect(toHex(mine.b)).toBe(ref.b);
    expect(toHex(mine.c)).toBe(ref.c);
    expect(g1Bytes(proof.pi_a).length).toBe(96);
    expect(g2Bytes(proof.pi_b).length).toBe(192);
  });
  test("withSignal copies and bounds-checks", () => {
    const s = ["1", "2", "3", "4", "5", "6", "7"];
    const t = withSignal(s, SIG.nullifier, 99n);
    expect(s[1]).toBe("2");
    expect(t[1]).toBe("99");
    expect(() => withSignal(s, 7, 1)).toThrow();
    expect(signalsToBytes(s).every((b) => b.length === 32)).toBe(true);
  });
});

// Needs `bun run web:artifacts`; skipped otherwise. Uses the real witness calculator.
const haveWasm = existsSync("public/zk/main.wasm");
describe.skipIf(!haveWasm)("circuit witness (real wasm)", () => {
  const params = { min_birth_cutoff_days: 39776n, required_nationality: 76n, today_days: BigInt(todayDays()) };
  const calc = async (idx: number) => {
    const snarkjs = await import("snarkjs");
    const h = REGISTRY.holders[idx];
    const input = buildCircuitInput(h, REGISTRY.root, nullifierOf(BigInt(h.secret), 7n).toString(), { election_id: 7n, vote: 1n, ...params });
    const out = join(mkdtempSync(join(tmpdir(), "wtns-")), "w.wtns");
    await snarkjs.wtns.calculate(input, "public/zk/main.wasm", out);
  };
  test("eligible holder gets a witness", async () => {
    await calc(0);
  });
  test("underage holder fails at the age assertion", async () => {
    let msg = "";
    try {
      await calc(1);
    } catch (e) {
      msg = String(e instanceof Error ? e.message : e);
    }
    expect(parseWitnessError(msg)?.line).toBe(74);
  });
  test("expired and wrong-nationality holders fail at their assertions", async () => {
    for (const [idx, line] of [[3, 80], [2, 83]] as const) {
      let msg = "";
      await calc(idx).catch((e) => (msg = String(e.message ?? e)));
      expect(parseWitnessError(msg)?.line).toBe(line);
    }
  });
});
