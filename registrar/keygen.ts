// Voter-side secret generation. The secret never leaves the voter's machine: only
// c = Poseidon(secret) is sent to the registrar.
import { createHash, randomBytes } from "node:crypto";
import { commitment } from "./credential.ts";

export type Rng = (n: number) => Uint8Array;

/** A 31-byte secret is below 2^248, always below the BLS12-381 scalar field order r (about 2^254.9). */
export const SECRET_BYTES = 31;

const csprng: Rng = (n) => randomBytes(n);

/** Secret from `SECRET_BYTES` random bytes. Redraws on zero. Default RNG is the OS CSPRNG. */
export function generateSecret(rng: Rng = csprng): bigint {
  for (;;) {
    const b = rng(SECRET_BYTES);
    if (b.length !== SECRET_BYTES) throw new Error(`rng must return ${SECRET_BYTES} bytes`);
    const s = BigInt("0x" + Buffer.from(b).toString("hex"));
    if (s !== 0n) return s;
  }
}

/** Fresh secret and its commitment. Callers decide where the secret goes; this never logs it. */
export function voterKeygen(rng: Rng = csprng): { secret: bigint; commitment: bigint } {
  const secret = generateSecret(rng);
  return { secret, commitment: commitment(secret) };
}

/**
 * Deterministic byte stream (SHA-256 in counter mode) for TESTS AND SYNTHETIC DEMO DATA ONLY.
 * Secrets derived from a public seed are public; never use this for a real voter.
 */
export function unsafeDeterministicRng(seed: string): Rng {
  let counter = 0;
  return (n) => {
    const out = Buffer.alloc(n);
    let off = 0;
    while (off < n) {
      const block = createHash("sha256").update(`${seed}\0${counter++}`).digest();
      off += block.copy(out, off, 0, Math.min(block.length, n - off));
    }
    return out;
  };
}

/**
 * Seed of the synthetic demo registry. Its secrets are derivable by anyone: demo data only.
 * Protocol constant: the seed determines every synthetic credential, and therefore the committed fixtures, Merkle roots,
 * circuit inputs and proofs. Do not change the string, whatever the project is called.
 */
export const SYNTHETIC_SEED = "duplicata/synthetic-demo/v1";
