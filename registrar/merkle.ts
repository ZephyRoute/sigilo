import { poseidon2 } from "./poseidon.ts";

export const DEPTH = 10;
/** Empty leaf. A real leaf is a Poseidon output, so it is 0 only with negligible probability. */
export const EMPTY_LEAF = 0n;

/** zeros[i] is the root of an all-empty subtree of height i. */
export function zeroHashes(depth = DEPTH): bigint[] {
  const z = [EMPTY_LEAF];
  for (let i = 0; i < depth; i++) z.push(poseidon2(z[i], z[i]));
  return z;
}

export interface MerklePath {
  siblings: bigint[];
  /** index bits, least significant first; 1 means the node is the right child */
  indices: number[];
}

/** Fixed-depth Poseidon-2 Merkle tree; node = Poseidon2(left, right). */
export class MerkleTree {
  readonly levels: bigint[][];
  private readonly zeros: bigint[];

  constructor(leaves: bigint[], readonly depth = DEPTH) {
    if (leaves.length > 2 ** depth) throw new Error("too many leaves");
    this.zeros = zeroHashes(depth);
    this.levels = [leaves.slice()];
    for (let d = 0; d < depth; d++) {
      const cur = this.levels[d];
      const next: bigint[] = [];
      for (let i = 0; i < cur.length; i += 2) {
        next.push(poseidon2(cur[i], i + 1 < cur.length ? cur[i + 1] : this.zeros[d]));
      }
      this.levels.push(next);
    }
  }

  get root(): bigint {
    return this.levels[this.depth][0] ?? this.zeros[this.depth];
  }

  path(index: number): MerklePath {
    if (index < 0 || index >= this.levels[0].length) throw new Error("leaf index out of range");
    const siblings: bigint[] = [];
    const indices: number[] = [];
    let i = index;
    for (let d = 0; d < this.depth; d++) {
      siblings.push(this.levels[d][i ^ 1] ?? this.zeros[d]);
      indices.push(i & 1);
      i >>= 1;
    }
    return { siblings, indices };
  }
}

export function rootFromPath(leaf: bigint, path: MerklePath): bigint {
  let cur = leaf;
  for (let d = 0; d < path.siblings.length; d++) {
    cur = path.indices[d] ? poseidon2(path.siblings[d], cur) : poseidon2(cur, path.siblings[d]);
  }
  return cur;
}
