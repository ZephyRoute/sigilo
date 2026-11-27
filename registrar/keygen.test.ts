import { describe, expect, test } from "bun:test";
import { generateSecret, SECRET_BYTES, unsafeDeterministicRng, voterKeygen } from "./keygen.ts";
import { commitment } from "./credential.ts";
import { R } from "./poseidon.ts";

describe("voter keygen", () => {
  test("secret is nonzero, below 2^248 and below r", () => {
    for (let i = 0; i < 200; i++) {
      const s = generateSecret();
      expect(s > 0n).toBe(true);
      expect(s < 2n ** 248n).toBe(true);
      expect(s < R).toBe(true);
    }
  });
  test("uses 31 bytes from the rng and interprets them big endian", () => {
    let asked = 0;
    const s = generateSecret((n) => {
      asked = n;
      return new Uint8Array(n).fill(0xff);
    });
    expect(asked).toBe(SECRET_BYTES);
    expect(s).toBe(2n ** 248n - 1n);
  });
  test("redraws on an all-zero draw", () => {
    let calls = 0;
    const s = generateSecret((n) => (calls++ === 0 ? new Uint8Array(n) : new Uint8Array(n).fill(1)));
    expect(calls).toBe(2);
    expect(s > 0n).toBe(true);
  });
  test("rejects an rng returning the wrong length", () => {
    expect(() => generateSecret(() => new Uint8Array(30))).toThrow();
  });
  test("secrets are unique across calls", () => {
    const seen = new Set<bigint>();
    for (let i = 0; i < 500; i++) seen.add(generateSecret());
    expect(seen.size).toBe(500);
  });
  test("secrets are not low entropy (high bytes are used)", () => {
    const big = Array.from({ length: 50 }, () => generateSecret()).filter((s) => s > 2n ** 200n);
    expect(big.length).toBeGreaterThan(40);
  });
  test("commitment is Poseidon(secret) and deterministic", () => {
    const { secret, commitment: c } = voterKeygen();
    expect(c).toBe(commitment(secret));
    expect(commitment(secret)).toBe(c);
    expect(c > 0n && c < R).toBe(true);
  });
  test("deterministic test rng reproduces and differs by seed", () => {
    const a = generateSecret(unsafeDeterministicRng("x"));
    expect(generateSecret(unsafeDeterministicRng("x"))).toBe(a);
    expect(generateSecret(unsafeDeterministicRng("y"))).not.toBe(a);
    const r = unsafeDeterministicRng("x");
    expect(generateSecret(r)).not.toBe(generateSecret(r));
  });
});
