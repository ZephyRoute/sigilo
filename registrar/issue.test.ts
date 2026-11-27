import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileStore, IssuanceError, MemoryStore, Registrar } from "./issue.ts";
import { buildTd3 } from "./mrz.ts";
import { rootFromPath } from "./merkle.ts";
import { daysSince1900, leafFromCommitment, leafOf } from "./credential.ts";
import { generateSecret, unsafeDeterministicRng, voterKeygen } from "./keygen.ts";
import { R } from "./poseidon.ts";

const NOW = new Date(Date.UTC(2026, 10, 27));
const SALT = "0123456789abcdef0123456789abcdef";
const mrz = (doc = "FX123456", over: Partial<Parameters<typeof buildTd3>[0]> = {}) =>
  buildTd3({ issuing: "BRA", documentNumber: doc, nationality: "BRA", birth: "900517", expiry: "320101", ...over });
const reg = (store = new MemoryStore()) => new Registrar({ salt: SALT, store, now: () => NOW });
const refused = (f: () => unknown, code: string) => {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(IssuanceError);
    expect((e as IssuanceError).code).toBe(code);
    return;
  }
  throw new Error("expected refusal " + code);
};
const rng = unsafeDeterministicRng("issue-tests");

describe("issuance", () => {
  test("builds the circuit leaf, appends and returns a verifiable path", () => {
    const r = reg();
    const v = voterKeygen(rng);
    const out = r.issue(mrz(), v.commitment);
    expect(out.leafIndex).toBe(0);
    const expected = leafOf({ secret: v.secret, birth_days: daysSince1900(1990, 5, 17), nationality: 76n, expiry: daysSince1900(2032, 1, 1) });
    expect(out.leaf).toBe(expected);
    expect(rootFromPath(out.leaf, out.path)).toBe(out.root);
    expect(out.root).toBe(r.root);
  });
  test("indices are sequential and every path verifies against the latest root", () => {
    const r = reg();
    const leaves: bigint[] = [];
    for (let i = 0; i < 5; i++) {
      const o = r.issue(mrz(`DOC${i}0000`), voterKeygen(rng).commitment);
      expect(o.leafIndex).toBe(i);
      leaves.push(o.leaf);
    }
    leaves.forEach((l, i) => expect(rootFromPath(l, r.path(i))).toBe(r.root));
  });
  test("duplicate document with a different secret is refused and changes nothing", () => {
    const r = reg();
    r.issue(mrz(), voterKeygen(rng).commitment);
    const root = r.root;
    refused(() => r.issue(mrz(), voterKeygen(rng).commitment), "duplicate-document");
    expect(r.size).toBe(1);
    expect(r.root).toBe(root);
  });
  test("same document number from another issuing state is a different document", () => {
    const r = reg();
    r.issue(mrz(), voterKeygen(rng).commitment);
    r.issue(mrz("FX123456", { issuing: "ARG", nationality: "ARG" }), voterKeygen(rng).commitment);
    expect(r.size).toBe(2);
  });
  test("a refused expired document does not consume its dedupe slot", () => {
    const r = reg();
    refused(() => r.issue(mrz("AB123456", { expiry: "200101" }), voterKeygen(rng).commitment), "expired");
    expect(r.size).toBe(0);
  });
  test("document expiring today is refused, tomorrow is accepted", () => {
    refused(() => reg().issue(mrz("AB123456", { expiry: "261127" }), voterKeygen(rng).commitment), "expired");
    expect(reg().issue(mrz("AB123456", { expiry: "261128" }), voterKeygen(rng).commitment).leafIndex).toBe(0);
  });
  test("bad MRZ is refused", () => {
    const [l1, l2] = mrz();
    refused(() => reg().issue([l1, l2.slice(0, 43) + "0"], 5n), "bad-mrz");
  });
  test("commitment range: zero, r and negative refused", () => {
    for (const c of [0n, R, R + 1n, -1n]) refused(() => reg().issue(mrz(), c), "bad-commitment");
  });
  test("the same commitment cannot be registered for two documents", () => {
    const r = reg();
    const c = voterKeygen(rng).commitment;
    r.issue(mrz(), c);
    refused(() => r.issue(mrz("OTHER123"), c), "duplicate-commitment");
  });
  test("the registrar API takes a commitment only: leaf equals Poseidon4 over c", () => {
    const c = voterKeygen(rng).commitment;
    const out = reg().issue(mrz(), c);
    expect(out.leaf).toBe(leafFromCommitment(c, daysSince1900(1990, 5, 17), 76n, daysSince1900(2032, 1, 1)));
  });
  test("salt must be at least 16 bytes; different salts give different document keys", () => {
    expect(() => new Registrar({ salt: "short" })).toThrow();
    const a = reg().documentKey("BRA", "X1");
    const b = new Registrar({ salt: "ffffffffffffffffffffffff", now: () => NOW }).documentKey("BRA", "X1");
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
  test("tree full is refused", () => {
    // fabricate a full store without issuing 1024 documents
    const store = new MemoryStore(Array.from({ length: 1024 }, (_, i) => ({ doc: "d" + i, commitment: String(i + 1), leaf: String(i + 1) })));
    refused(() => reg(store).issue(mrz(), generateSecret(rng)), "tree-full");
  });
});

describe("persistence", () => {
  let dir = "";
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));
  test("file store round trips, keeps dedupe and root, never stores document numbers", () => {
    dir = mkdtempSync(join(tmpdir(), "reg-"));
    const f = join(dir, "registry.json");
    const r1 = reg(new FileStore(f));
    r1.issue(mrz("FX123456"), voterKeygen(rng).commitment);
    r1.issue(mrz("GH765432"), voterKeygen(rng).commitment);
    const text = readFileSync(f, "utf8");
    expect(text).not.toContain("FX123456");
    expect(JSON.parse(text).version).toBe(1);
    const r2 = reg(new FileStore(f));
    expect(r2.size).toBe(2);
    expect(r2.root).toBe(r1.root);
    refused(() => r2.issue(mrz("FX123456"), voterKeygen(rng).commitment), "duplicate-document");
    expect(existsSync(f + ".tmp")).toBe(false);
  });
  test("a different salt does not recognise old documents (documented hazard)", () => {
    dir = mkdtempSync(join(tmpdir(), "reg-"));
    const f = join(dir, "registry.json");
    reg(new FileStore(f)).issue(mrz(), voterKeygen(rng).commitment);
    const other = new Registrar({ salt: "ffffffffffffffffffffffff", store: new FileStore(f), now: () => NOW });
    expect(other.issue(mrz(), voterKeygen(rng).commitment).leafIndex).toBe(1);
  });
  test("unsupported file version is rejected", () => {
    dir = mkdtempSync(join(tmpdir(), "reg-"));
    const f = join(dir, "registry.json");
    writeFileSync(f, '{"version":2}');
    expect(() => reg(new FileStore(f))).toThrow(/unsupported/);
  });
});
