// Pure encoders: snarkjs output to the byte layout the verifier contract expects
// (see docs/threat-model.md, "Byte layout"; same conversion as scripts/vk.ts and tests/attack-matrix).

export interface SnarkjsProof {
  pi_a: string[];
  pi_b: string[][];
  pi_c: string[];
}

export interface ProofBytes {
  a: Uint8Array; // G1, 96 bytes X || Y
  b: Uint8Array; // G2, 192 bytes X.c1 || X.c0 || Y.c1 || Y.c0
  c: Uint8Array; // G1, 96 bytes
}

export function beBytes(dec: string | bigint, len: number): Uint8Array {
  let v = BigInt(dec);
  const out = new Uint8Array(len);
  for (let i = len - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  if (v !== 0n) throw new Error(`value does not fit in ${len} bytes`);
  return out;
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

export const g1Bytes = (p: string[]) => concat(beBytes(p[0], 48), beBytes(p[1], 48));
// snarkjs prints Fp2 as [c0, c1]; Soroban wants c1 first.
export const g2Bytes = (p: string[][]) => concat(beBytes(p[0][1], 48), beBytes(p[0][0], 48), beBytes(p[1][1], 48), beBytes(p[1][0], 48));

export const proofToBytes = (p: SnarkjsProof): ProofBytes => ({ a: g1Bytes(p.pi_a), b: g2Bytes(p.pi_b), c: g1Bytes(p.pi_c) });

/** Public signal (decimal string) to a 32-byte big-endian value. */
export const signalBytes = (dec: string) => beBytes(dec, 32);
export const signalsToBytes = (sigs: string[]) => sigs.map(signalBytes);

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export const SIGNAL_NAMES = ["root", "nullifier", "election_id", "vote", "min_birth_cutoff_days", "required_nationality", "today_days"] as const;
export const SIG = { root: 0, nullifier: 1, election_id: 2, vote: 3, cutoff: 4, nationality: 5, today: 6 } as const;

/** Copy of the signals with one replaced. Used by the attack panel; never mutates the input. */
export function withSignal(sigs: string[], index: number, value: string | bigint): string[] {
  if (index < 0 || index >= sigs.length) throw new Error("signal index out of range");
  const copy = [...sigs];
  copy[index] = value.toString();
  return copy;
}

/** Flips a binary vote choice. The contract has 2 choices in the demo election. */
export const otherChoice = (vote: number) => (vote === 0 ? 1 : 0);
