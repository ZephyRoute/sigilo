// Poseidon over the BLS12-381 scalar field for two inputs (state width 3), the hash behind the nullifier:
// nullifier = Poseidon2(secret, election_id). Same sponge as registrar/poseidon.ts; the constants come from
// poseidon-t3.generated.json. Parity with the registrar and with the circuit is asserted in tests/web.
import constants from "./poseidon-t3.generated.json";

export const R = 52435875175126190479447740508185965837690552500527637822603658699938581184513n;
const N_F = 8;
const N_P = 56;
const T = 3;
const C = (constants.C as string[]).map(BigInt);
const M = (constants.M as string[][]).map((row) => row.map(BigInt));

const x5 = (a: bigint) => {
  const a2 = (a * a) % R;
  const a4 = (a2 * a2) % R;
  return (a4 * a) % R;
};

export function poseidon2(a: bigint, b: bigint): bigint {
  for (const x of [a, b]) if (x < 0n || x >= R) throw new Error("input out of field");
  let state = [0n, a, b];
  for (let i = 0; i < N_P + N_F; i++) {
    state = state.map((s, j) => (s + C[i * T + j]) % R);
    const full = i < N_F / 2 || i >= N_F / 2 + N_P;
    state = state.map((s, j) => (full || j === 0 ? x5(s) : s));
    state = M.map((row) => row.reduce((acc, m, j) => (acc + m * state[j]) % R, 0n));
  }
  return state[0];
}

export const nullifierOf = (secret: bigint, electionId: bigint) => poseidon2(secret, electionId);
