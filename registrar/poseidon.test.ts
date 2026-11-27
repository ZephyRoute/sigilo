import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { poseidon, R } from "./poseidon.ts";
import { MerkleTree, rootFromPath, zeroHashes } from "./merkle.ts";
import { unsafeDeterministicRng, SYNTHETIC_SEED } from "./keygen.ts";
import { commitment, leafOf, nullifierOf, syntheticRegistry } from "./credential.ts";

const vectors = JSON.parse(readFileSync(new URL("../circuits/lib/vectors.json", import.meta.url), "utf8"));

describe("poseidon matches circuits/lib/vectors.json", () => {
  test("field modulus", () => expect(BigInt(vectors.r)).toBe(R));
  for (const [i, v] of (vectors.vectors as { inputs: string[]; output: string }[]).entries()) {
    test(`vector ${i} (arity ${v.inputs.length})`, () => {
      expect(poseidon(v.inputs.map((x) => BigInt(x)))).toBe(BigInt(v.output));
    });
  }
  test("rejects non-canonical input", () => expect(() => poseidon([R])).toThrow());
});

describe("merkle tree", () => {
  const leaves = syntheticRegistry(unsafeDeterministicRng(SYNTHETIC_SEED)).map(leafOf);
  const tree = new MerkleTree(leaves);
  test("every path recomputes the root", () => {
    for (let i = 0; i < leaves.length; i++) expect(rootFromPath(leaves[i], tree.path(i))).toBe(tree.root);
  });
  test("wrong leaf gives a different root", () => {
    expect(rootFromPath(leaves[0] + 1n, tree.path(0))).not.toBe(tree.root);
  });
  test("empty tree root is the all-zero subtree root", () => {
    expect(new MerkleTree([]).root).toBe(zeroHashes()[10]);
  });
});

describe("nullifier", () => {
  test("deterministic per (secret, election_id)", () => {
    expect(nullifierOf(5n, 7n)).toBe(nullifierOf(5n, 7n));
  });
  test("differs across elections and secrets", () => {
    expect(nullifierOf(5n, 7n)).not.toBe(nullifierOf(5n, 8n));
    expect(nullifierOf(5n, 7n)).not.toBe(nullifierOf(6n, 7n));
  });
  test("is not the commitment", () => expect(nullifierOf(5n, 7n)).not.toBe(commitment(5n)));
});
