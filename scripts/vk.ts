// snarkjs verification_key.json (BLS12-381) -> the JSON that `stellar contract deploy -- --vk '<json>'`
// accepts for the verifier's `VerificationKey` struct. Byte layout (see contracts/verifier/src/lib.rs):
// G1 = X||Y (96 B), G2 = X.c1||X.c0||Y.c1||Y.c0 (192 B), all big-endian, hex encoded.
import { readFileSync } from "node:fs";

const hex48 = (v: string) => BigInt(v).toString(16).padStart(96, "0");
const g1 = (p: string[]) => hex48(p[0]) + hex48(p[1]);
// snarkjs prints Fp2 as [c0, c1]; Soroban wants c1 first.
const g2 = (p: string[][]) => hex48(p[0][1]) + hex48(p[0][0]) + hex48(p[1][1]) + hex48(p[1][0]);

export function vkArg(vkPath = ".artifacts/zk/eligible_vote/verification_key.json"): string {
  const vk = JSON.parse(readFileSync(vkPath, "utf8"));
  return JSON.stringify({
    alpha: g1(vk.vk_alpha_1),
    beta: g2(vk.vk_beta_2),
    gamma: g2(vk.vk_gamma_2),
    delta: g2(vk.vk_delta_2),
    ic: (vk.IC as string[][]).map(g1),
  });
}

export function proofArg(proofPath: string): string {
  const p = JSON.parse(readFileSync(proofPath, "utf8"));
  return JSON.stringify({ a: g1(p.pi_a), b: g2(p.pi_b), c: g1(p.pi_c) });
}

/** Decimal string to 32-byte big-endian hex. */
export const fr = (dec: string) => BigInt(dec).toString(16).padStart(64, "0");
