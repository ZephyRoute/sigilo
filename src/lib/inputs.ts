// Pure logic: dates, eligibility preview and the circuit input builder.
import registry from "./registry.generated.json";

export interface Holder {
  index: number;
  name: string;
  secret: string;
  birth_days: string;
  nationality: string;
  expiry: string;
  leaf: string;
  path_siblings: string[];
  path_index: number[];
}

export const REGISTRY = registry as unknown as { synthetic: true; depth: number; root: string; rootHex: string; holders: Holder[] };

/** Days from 1900-01-01 to 1970-01-01. Matches DAYS_1900_TO_UNIX_EPOCH in the election contract. */
export const DAYS_1900_TO_UNIX_EPOCH = 25_567;
const DAY_MS = 86_400_000;

export const todayDays = (now: Date = new Date()) => Math.floor(now.getTime() / DAY_MS) + DAYS_1900_TO_UNIX_EPOCH;

export const daysToDate = (days: number | bigint | string): Date => new Date((Number(days) - DAYS_1900_TO_UNIX_EPOCH) * DAY_MS);

export const formatDays = (days: number | bigint | string) => daysToDate(days).toISOString().slice(0, 10);

/** ISO 3166-1 numeric codes present in the synthetic registry. */
export const COUNTRIES: Record<string, string> = { "76": "Brazil (076)", "32": "Argentina (032)" };
export const countryName = (n: string | bigint | number) => COUNTRIES[String(n)] ?? `code ${n}`;

export interface Statement {
  election_id: bigint;
  vote: bigint;
  min_birth_cutoff_days: bigint;
  required_nationality: bigint;
  today_days: bigint;
}

export interface Eligibility {
  adult: boolean;
  notExpired: boolean;
  nationality: boolean;
  all: boolean;
}

/** What the circuit will assert, previewed in plain code. The circuit itself is the authority. */
export function previewEligibility(h: Holder, st: Pick<Statement, "min_birth_cutoff_days" | "required_nationality" | "today_days">): Eligibility {
  const adult = BigInt(h.birth_days) <= st.min_birth_cutoff_days;
  const notExpired = st.today_days < BigInt(h.expiry);
  const nationality = st.required_nationality === 0n || st.required_nationality === BigInt(h.nationality);
  return { adult, notExpired, nationality, all: adult && notExpired && nationality };
}

/** Hex field element to decimal, used for the nullifier shown next to the signals. */
export const hexToDec = (hex: string) => BigInt(`0x${hex}`).toString();

export type CircuitInput = Record<string, string | string[]>;

/**
 * Witness input for circuits/eligible_vote. The caller derives the nullifier with poseidon2.ts, because the
 * registrar Poseidon reads circom constants from the filesystem and is not importable in the browser.
 */
export function buildCircuitInput(h: Holder, root: string, nullifier: string, st: Statement): CircuitInput {
  return {
    root,
    nullifier,
    election_id: st.election_id.toString(),
    vote: st.vote.toString(),
    min_birth_cutoff_days: st.min_birth_cutoff_days.toString(),
    required_nationality: st.required_nationality.toString(),
    today_days: st.today_days.toString(),
    secret: h.secret,
    birth_days: h.birth_days,
    nationality: h.nationality,
    expiry: h.expiry,
    path_siblings: h.path_siblings,
    path_index: h.path_index.map(String),
  };
}
