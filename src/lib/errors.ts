// Maps the exact errors the election contract and the circuit produce to names and plain explanations.
// Codes mirror `ElectionError` in contracts/election/src/lib.rs.

export interface ErrorInfo {
  name: string;
  plain: string;
}

export const ELECTION_ERRORS: Record<number, ErrorInfo> = {
  1: { name: "InvalidWindow", plain: "The election was deployed with an invalid voting window." },
  2: { name: "InvalidChoices", plain: "The election was deployed with an invalid number of choices." },
  3: { name: "NonCanonicalRoot", plain: "A root must be a number below the scalar field order." },
  4: { name: "VotingNotOpen", plain: "Voting has not opened yet." },
  5: { name: "VotingClosed", plain: "Voting has closed." },
  6: { name: "BadSignalCount", plain: "The call did not carry exactly 7 public signals." },
  7: { name: "NonCanonicalSignal", plain: "A public signal was not a canonical field element (value at or above the field order)." },
  8: { name: "UnknownRoot", plain: "The Merkle root in the proof was never posted by the registrar." },
  9: { name: "ElectionIdMismatch", plain: "The proof names a different election than this contract." },
  10: { name: "CutoffMismatch", plain: "The age cutoff in the proof differs from the election parameter." },
  11: { name: "NationalityMismatch", plain: "The required nationality in the proof differs from the election parameter." },
  12: { name: "InvalidChoice", plain: "The vote is not one of the election's choices." },
  13: { name: "TodayMismatch", plain: "The date in the proof is more than one day away from the ledger date." },
  14: { name: "NullifierUsed", plain: "This nullifier already voted in this election." },
  15: { name: "InvalidProof", plain: "The Groth16 proof does not verify against the public signals." },
  16: { name: "VerifierFailed", plain: "The verifier contract could not process the proof encoding." },
  17: { name: "VerifierSignalCountMismatch", plain: "The election was deployed against a verifier that does not expect 7 public signals." },
  18: { name: "VerifierKeyMismatch", plain: "The election was deployed against a verifier whose key hash is not the expected one." },
  19: { name: "RootsFrozen", plain: "Roots can only be posted before voting opens." },
  20: { name: "TooManyChoices", plain: "The election was deployed with more choices than the circuit's vote range check allows (at most 8)." },
  21: { name: "NationalityOutOfRange", plain: "The election was deployed with a required nationality outside the circuit's 16-bit range." },
};

export type ParsedChainError =
  | { kind: "contract"; code: number; name: string; plain: string; exact: string }
  | { kind: "auth"; name: string; plain: string; exact: string }
  | { kind: "unknown"; name: string; plain: string; exact: string };

/** Extracts the exact host error (`Error(Contract, #15)` or `Error(Auth, InvalidAction)`) from simulation text. */
export function parseChainError(text: string): ParsedChainError {
  const contract = /Error\(Contract, #(\d+)\)/.exec(text);
  if (contract) {
    const code = Number(contract[1]);
    const info = ELECTION_ERRORS[code] ?? { name: "UnknownContractError", plain: "A contract error code this app does not know." };
    return { kind: "contract", code, exact: contract[0], ...info };
  }
  const auth = /Error\(Auth, (\w+)\)/.exec(text);
  if (auth) {
    return {
      kind: "auth",
      name: auth[1],
      exact: auth[0],
      plain: "The transaction lacks the authorization the contract demands (only the registrar may call this).",
    };
  }
  return { kind: "unknown", name: "Unrecognized", exact: text.trim().slice(0, 300), plain: "The error did not match a known contract or auth error." };
}

/** A thrown error as one line for the voter: the exact host error with its name and explanation, or the message as is. */
export function explainChainError(message: string): string {
  const p = parseChainError(message);
  return p.kind === "unknown" ? message : `${p.exact} ${p.name}: ${p.plain}`;
}

// Line numbers of the constraints in circuits/eligible_vote/main.circom that can fail with a witness assertion.
// Re-check with `grep -n "===" circuits/eligible_vote/main.circom` if the circuit changes.
export const CIRCUIT_ASSERT_LINES: Record<number, string> = {
  34: "a Merkle path index is not a bit",
  74: "age predicate: birth_days <= min_birth_cutoff_days",
  80: "expiry predicate: today_days < expiry",
  83: "nationality predicate: required_nationality is 0 or equal to the holder's",
  108: "Merkle membership: the computed root differs from the public root",
  114: "nullifier: the public nullifier is not Poseidon(secret, election_id)",
};

export interface WitnessFailure {
  exact: string;
  template?: string;
  line?: number;
  constraint: string;
}

/** Parses the assertion that snarkjs/circom raises while computing the witness. Returns null if it is not one. */
export function parseWitnessError(message: string): WitnessFailure | null {
  const m = /Assert Failed\.?\s*Error in template (\w+) line: (\d+)/.exec(message);
  if (!m) {
    return /Assert Failed/.test(message) ? { exact: message.trim().slice(0, 300), constraint: "an assertion in the circuit" } : null;
  }
  const line = Number(m[2]);
  return { exact: m[0], template: m[1], line, constraint: CIRCUIT_ASSERT_LINES[line] ?? `constraint at main.circom line ${line}` };
}
