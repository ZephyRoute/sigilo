import { poseidon, poseidon1, poseidon2 } from "./poseidon.ts";
import { MerkleTree, type MerklePath } from "./merkle.ts";

/** Synthetic credential. Never populate from a real passport. */
export interface Credential {
  secret: bigint;
  birth_days: bigint; // days since 1900-01-01
  nationality: bigint; // ISO 3166-1 numeric
  expiry: bigint; // days since 1900-01-01
}

const EPOCH = Date.UTC(1900, 0, 1);
/** Days since 1900-01-01 for a UTC calendar date. */
export const daysSince1900 = (y: number, m: number, d: number): bigint =>
  BigInt(Math.round((Date.UTC(y, m - 1, d) - EPOCH) / 86_400_000));

/** c = Poseidon1(secret): the value the voter sends to the registrar. */
export const commitment = (secret: bigint) => poseidon1(secret);

/** leaf = Poseidon4(c, birth_days, nationality, expiry). */
export const leafOf = (c: Credential) =>
  poseidon([commitment(c.secret), c.birth_days, c.nationality, c.expiry]);

/** nullifier = Poseidon2(secret, election_id). */
export const nullifierOf = (secret: bigint, electionId: bigint) => poseidon2(secret, electionId);

export interface Statement {
  election_id: bigint;
  vote: bigint;
  min_birth_cutoff_days: bigint;
  required_nationality: bigint; // 0 = any
  today_days: bigint;
}

const s = (x: bigint) => x.toString();

/** Witness input JSON for circuits/eligible_vote (all values decimal strings). */
export function circuitInput(cred: Credential, tree: MerkleTree, index: number, st: Statement) {
  const p: MerklePath = tree.path(index);
  return {
    root: s(tree.root),
    nullifier: s(nullifierOf(cred.secret, st.election_id)),
    election_id: s(st.election_id),
    vote: s(st.vote),
    min_birth_cutoff_days: s(st.min_birth_cutoff_days),
    required_nationality: s(st.required_nationality),
    today_days: s(st.today_days),
    secret: s(cred.secret),
    birth_days: s(cred.birth_days),
    nationality: s(cred.nationality),
    expiry: s(cred.expiry),
    path_siblings: p.siblings.map(s),
    path_index: p.indices.map(String),
  };
}

/** Fixed synthetic registry used by the demo and the tests. Fictional holders only. */
export function syntheticRegistry(): Credential[] {
  return [
    { secret: 123456789n, birth_days: daysSince1900(1990, 5, 17), nationality: 76n, expiry: daysSince1900(2032, 1, 1) },
    { secret: 987654321n, birth_days: daysSince1900(2012, 3, 2), nationality: 76n, expiry: daysSince1900(2033, 6, 30) },
    { secret: 555000111n, birth_days: daysSince1900(1985, 11, 9), nationality: 32n, expiry: daysSince1900(2031, 9, 12) },
    { secret: 424242424n, birth_days: daysSince1900(1978, 2, 28), nationality: 76n, expiry: daysSince1900(2025, 12, 31) },
  ];
}
