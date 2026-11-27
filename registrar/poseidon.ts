// Reference Poseidon over the BLS12-381 scalar field, written independently of
// the circom template. It reads the same constants as the circuit
// (poseidon-bls12381-circom@1.0.0) and implements the same sponge:
// state = [0, ...inputs], t = n + 1, 8 full rounds, 56 or 57 partial rounds,
// x^5 S-box, output = state[0]. Parity with the circuit is checked in
// registrar/poseidon.test.ts against circuits/lib/vectors.json.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const R = 52435875175126190479447740508185965837690552500527637822603658699938581184513n;

const N_P_ARRAY = [56, 56, 56, 56, 57, 57, 57, 57, 57, 57, 57, 57, 57, 57, 57, 57];
const N_F = 8;

const CONSTANTS_PATH = fileURLToPath(
  new URL("../node_modules/poseidon-bls12381-circom/circuits/poseidon255_constants.circom", import.meta.url),
);

let source: string | undefined;
const cache = new Map<number, { C: bigint[]; M: bigint[][] }>();

export function params(t: number): { C: bigint[]; M: bigint[][] } {
  const hit = cache.get(t);
  if (hit) return hit;
  source ??= readFileSync(CONSTANTS_PATH, "utf8");
  const fn = (name: string) => {
    const start = source!.indexOf(`function ${name}(t) {`);
    const branch = source!.indexOf(`if (t == ${t}) {`, start);
    if (start < 0 || branch < 0) throw new Error(`no ${name} for t=${t}`);
    const open = source!.indexOf("return", branch);
    const end = source!.indexOf(";", open);
    return source!.slice(open + 6, end);
  };
  const hex = (s: string) => (s.match(/0x[0-9a-fA-F]+/g) ?? []).map((h) => BigInt(h));
  const C = hex(fn("CONSTANTS"));
  const flat = hex(fn("MATRIX"));
  if (flat.length !== t * t) throw new Error(`bad matrix size for t=${t}`);
  const M = Array.from({ length: t }, (_, i) => flat.slice(i * t, (i + 1) * t));
  const out = { C, M };
  cache.set(t, out);
  return out;
}

const mod = (a: bigint) => ((a % R) + R) % R;
const x5 = (a: bigint) => {
  const a2 = (a * a) % R;
  const a4 = (a2 * a2) % R;
  return (a4 * a) % R;
};

/** Poseidon(inputs), 1 <= inputs.length <= 16. Inputs must be canonical (< r). */
export function poseidon(inputs: bigint[]): bigint {
  const n = inputs.length;
  if (n < 1 || n > 16) throw new Error("arity must be 1..16");
  for (const x of inputs) if (x < 0n || x >= R) throw new Error("input out of field");
  const t = n + 1;
  const nP = N_P_ARRAY[n - 1];
  const { C, M } = params(t);
  if (C.length !== t * (nP + N_F)) throw new Error("bad constants length");
  let state = [0n, ...inputs];
  for (let i = 0; i < nP + N_F; i++) {
    state = state.map((s, j) => mod(s + C[i * t + j]));
    const full = i < N_F / 2 || i >= N_F / 2 + nP;
    state = state.map((s, j) => (full || j === 0 ? x5(s) : s));
    state = M.map((row) => row.reduce((acc, m, j) => (acc + m * state[j]) % R, 0n));
  }
  return state[0];
}

export const poseidon1 = (a: bigint) => poseidon([a]);
export const poseidon2 = (a: bigint, b: bigint) => poseidon([a, b]);
