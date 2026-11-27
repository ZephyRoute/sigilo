// Soroban byte layout of a snarkjs BLS12-381 verification key and the hash the verifier's `vk_hash()` returns.
// Shared by the browser (auditor page) and scripts/vk.ts so both compute the same bytes. No node imports here.
// G1 = X||Y (96 B), G2 = X.c1||X.c0||Y.c1||Y.c0 (192 B), all big-endian, hex encoded.

export interface SnarkjsVk {
  vk_alpha_1: string[];
  vk_beta_2: string[][];
  vk_gamma_2: string[][];
  vk_delta_2: string[][];
  IC: string[][];
}

const hex48 = (v: string) => BigInt(v).toString(16).padStart(96, "0");
export const g1 = (p: string[]) => hex48(p[0]) + hex48(p[1]);
// snarkjs prints Fp2 as [c0, c1]; Soroban wants c1 first.
export const g2 = (p: string[][]) => hex48(p[0][1]) + hex48(p[0][0]) + hex48(p[1][1]) + hex48(p[1][0]);

/** alpha || beta || gamma || delta || ic[0] || ... || ic[n], hex. */
export function vkLayoutHex(vk: SnarkjsVk): string {
  return g1(vk.vk_alpha_1) + g2(vk.vk_beta_2) + g2(vk.vk_gamma_2) + g2(vk.vk_delta_2) + vk.IC.map(g1).join("");
}

export function hexToBytes(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** SHA-256 of the layout, lowercase hex, through Web Crypto (browser, bun and node 20+). */
export async function vkHashHex(vk: SnarkjsVk): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", hexToBytes(vkLayoutHex(vk)) as BufferSource);
  return bytesToHex(new Uint8Array(digest));
}
