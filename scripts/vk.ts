// snarkjs verification_key.json (BLS12-381) -> the JSON that `stellar contract deploy -- --vk '<json>'`
// accepts for the verifier's `VerificationKey` struct. Byte layout (see contracts/verifier/src/lib.rs):
// G1 = X||Y (96 B), G2 = X.c1||X.c0||Y.c1||Y.c0 (192 B), all big-endian, hex encoded.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// The layout code lives in src/lib/vk.ts so the browser auditor page computes the same bytes.
import { g1, g2, vkLayoutHex, type SnarkjsVk } from "../src/lib/vk.ts";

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

/**
 * The hash the verifier's `vk_hash()` returns: SHA-256 of alpha || beta || gamma || delta || ic[0] || ... || ic[n]
 * in the byte layouts above (G1 96 B, G2 192 B). Hex, lowercase. Computed from verification_key.json, so it proves
 * that the key deployed on chain is the key of the repository artifact.
 */
export function vkHashFromJson(vk: SnarkjsVk): string {
  return createHash("sha256").update(Buffer.from(vkLayoutHex(vk), "hex")).digest("hex");
}

export function vkHash(vkPath = ".artifacts/zk/eligible_vote/verification_key.json"): string {
  return vkHashFromJson(JSON.parse(readFileSync(vkPath, "utf8")));
}

export function proofArg(proofPath: string): string {
  const p = JSON.parse(readFileSync(proofPath, "utf8"));
  return JSON.stringify({ a: g1(p.pi_a), b: g2(p.pi_b), c: g1(p.pi_c) });
}

/** Decimal string to 32-byte big-endian hex. */
export const fr = (dec: string) => BigInt(dec).toString(16).padStart(64, "0");
