import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ELECTION_ERRORS } from "../../src/lib/errors";
import { SIG, proofToBytes, toHex, type SnarkjsProof } from "../../src/lib/encode";
import { CONTROL_CASE, FIELD_R, LAB_CASES, buildAttempt, compareResult, parseRecording, type Material, type LabRow } from "../../src/lib/lab";
import { loadRecording } from "../../src/lib/labData";
import type { ElectionParams } from "../../src/lib/chain";

const proof = JSON.parse(readFileSync("tests/deployed/proof.json", "utf8")) as SnarkjsProof;
const publicSignals = JSON.parse(readFileSync("tests/deployed/public.json", "utf8")) as string[];
const other = { ...proof, pi_a: [...proof.pi_a].reverse() } as SnarkjsProof;
const params = { election_id: 7n } as ElectionParams;
const valid = { proof: proofToBytes(proof), signals: publicSignals };
const replay = { proof: proofToBytes(other), signals: publicSignals.map((s, i) => (i === SIG.nullifier ? (BigInt(s) + 2n).toString() : s)) };
const mat: Material = { params, valid, replay };
const dec = (b: Uint8Array) => BigInt(`0x${toHex(b)}`);

describe("case catalog", () => {
  test("ids are unique and every expected error is a real election error or the auth error", () => {
    expect(new Set(LAB_CASES.map((c) => c.id)).size).toBe(LAB_CASES.length);
    for (const c of LAB_CASES) {
      const m = /^Error\(Contract, #(\d+)\)$/.exec(c.expected.exact);
      if (m) expect(ELECTION_ERRORS[Number(m[1])]?.name).toBe(c.expected.name);
      else expect(c.expected.exact).toBe("Error(Auth, InvalidAction)");
    }
  });
  test("every cited Rust test exists in the attack matrix", () => {
    const src = readFileSync("tests/attack-matrix/src/matrix.rs", "utf8");
    for (const c of LAB_CASES) if (c.matrixTest) expect(src).toContain(`fn ${c.matrixTest}(`);
  });
  test("no em dashes in the visible text", () => {
    expect(JSON.stringify([LAB_CASES, CONTROL_CASE])).not.toContain(String.fromCharCode(8212));
  });
});

describe("attack construction", () => {
  const sig = (id: Parameters<typeof buildAttempt>[0]) => {
    const a = buildAttempt(id, mat);
    if (a.kind !== "cast") throw new Error("not a cast");
    return a.signals.map(dec);
  };
  const base = publicSignals.map(BigInt);
  const diff = (id: Parameters<typeof buildAttempt>[0]) => sig(id).map((v, i) => (v === base[i] ? null : i)).filter((x) => x !== null);
  test("the control changes nothing", () => expect(diff("valid-control")).toEqual([]));
  test("each signal case changes exactly the signal it names", () => {
    expect(diff("tamper-nullifier")).toEqual([SIG.nullifier]);
    expect(diff("wrong-vote")).toEqual([SIG.vote]);
    expect(diff("unknown-root")).toEqual([SIG.root]);
    expect(diff("wrong-election")).toEqual([SIG.election_id]);
    expect(diff("wrong-cutoff")).toEqual([SIG.cutoff]);
    expect(diff("wrong-nationality")).toEqual([SIG.nationality]);
    expect(diff("stale-date")).toEqual([SIG.today]);
    expect(sig("stale-date")[SIG.today]).toBe(base[SIG.today] - 1n);
  });
  test("the non-canonical alias is n + r: the same field element, different bytes", () => {
    const s = sig("non-canonical")[SIG.nullifier];
    expect(s).toBe(base[SIG.nullifier] + FIELD_R);
    expect(s >= FIELD_R).toBe(true);
    expect(s % FIELD_R).toBe(base[SIG.nullifier]);
  });
  test("proof cases keep or swap the proof as described", () => {
    const g = buildAttempt("garbled-proof", mat);
    if (g.kind !== "cast") throw new Error();
    expect(g.proof.a).toEqual(valid.proof.c);
    expect(g.proof.c).toEqual(valid.proof.a);
    const o = buildAttempt("other-statement", mat);
    if (o.kind !== "cast") throw new Error();
    expect(o.proof).toEqual(replay.proof);
    expect(o.signals.map(dec)).toEqual(base);
  });
  test("replay sends the replay credential's own proof and signals untouched", () => {
    const r = buildAttempt("replay", mat);
    if (r.kind !== "cast") throw new Error();
    expect(r.proof).toEqual(replay.proof);
    expect(r.signals.map(dec)).toEqual(replay.signals.map(BigInt));
  });
  test("set_root needs no proof and a missing proof is reported", () => {
    expect(buildAttempt("set-root", { params }).kind).toBe("set_root");
    expect(() => buildAttempt("tamper-nullifier", { params })).toThrow(/valid proof/);
  });
});

describe("result comparison", () => {
  const exp = { exact: "Error(Contract, #15)", name: "InvalidProof" };
  test("a rejection passes only with the exact expected error", () => {
    expect(compareResult(exp, { accepted: false, exact: "Error(Contract, #15)", name: "InvalidProof" })).toBe("pass");
    expect(compareResult(exp, { accepted: false, exact: "Error(Contract, #14)", name: "NullifierUsed" })).toBe("fail");
  });
  test("acceptance of an attack is a failure", () => {
    expect(compareResult(exp, { accepted: true, exact: "simulation succeeded", name: "Accepted" })).toBe("fail");
  });
  test("the control passes only when accepted", () => {
    expect(compareResult(CONTROL_CASE.expected, { accepted: true, exact: "simulation succeeded", name: "Accepted" })).toBe("pass");
    expect(compareResult(CONTROL_CASE.expected, { accepted: false, exact: "Error(Contract, #15)", name: "InvalidProof" })).toBe("fail");
  });
});

describe("recording loader", () => {
  test("the bundled recording is valid, covers every case and the control, and all rows pass", () => {
    const r = loadRecording();
    if (!r.ok) throw new Error(r.error);
    const ids = r.recording.rows.map((x) => x.id).sort();
    expect(ids).toEqual([...LAB_CASES.map((c) => c.id), CONTROL_CASE.id].sort());
    for (const row of r.recording.rows) {
      expect(row.verdict).toBe("pass");
      expect(row.ledger).toBeGreaterThan(0);
    }
  });
  test("expected errors in the recording match the catalog", () => {
    const r = loadRecording();
    if (!r.ok) throw new Error(r.error);
    for (const row of r.recording.rows) {
      const spec = LAB_CASES.find((c) => c.id === row.id);
      expect(row.expected).toEqual(spec ? spec.expected : CONTROL_CASE.expected);
    }
  });
  test("malformed or doctored recordings are refused", () => {
    const good = loadRecording();
    if (!good.ok) throw new Error(good.error);
    const rec = JSON.parse(JSON.stringify(good.recording));
    expect(loadRecording(null).ok).toBe(false);
    expect(loadRecording({ ...rec, version: 2 }).ok).toBe(false);
    expect(loadRecording({ ...rec, rows: [] }).ok).toBe(false);
    expect(loadRecording({ ...rec, recordedAt: "yesterday" }).ok).toBe(false);
    const lie: LabRow[] = rec.rows.map((r: LabRow, i: number) => (i === 1 ? { ...r, actual: { ...r.actual, exact: "Error(Contract, #1)" } } : r));
    expect(() => parseRecording({ ...rec, rows: lie })).toThrow(/verdict/);
    const noLedger = rec.rows.map((r: LabRow) => ({ ...r, ledger: undefined }));
    expect(() => parseRecording({ ...rec, rows: noLedger })).toThrow(/ledger/);
  });
});
