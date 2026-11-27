// Attack lab logic. Every case takes ONE valid proof (or two), changes it or its public statement, and asks the live
// election contract to judge the result by simulation: nothing is submitted, no fee is paid, no state is written.
// Everything here is pure or takes its network and proving dependencies as arguments, so it is unit tested.
import { readNullifierUsed, readTally, simulateCast, simulateSetRoot, type ElectionParams } from "./chain";
import type { Deployment } from "./config";
import { SIG, beBytes, proofToBytes, signalsToBytes, otherChoice, type ProofBytes, type SnarkjsProof } from "./encode";
import { REGISTRY, buildCircuitInput, type CircuitInput } from "./inputs";
import { currentDay } from "./ledgerDay";
import { nullifierOf } from "./poseidon2";

/** Order of the BLS12-381 scalar field. A public signal at or above it is not canonical (docs/threat-model.md). */
export const FIELD_R = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;

export type LabCaseId =
  | "tamper-nullifier"
  | "wrong-vote"
  | "other-statement"
  | "garbled-proof"
  | "non-canonical"
  | "unknown-root"
  | "wrong-election"
  | "wrong-cutoff"
  | "wrong-nationality"
  | "stale-date"
  | "replay"
  | "set-root";

export type LabGroup = "proof" | "signals" | "rules" | "authority";

export const GROUP_TITLES: Record<LabGroup, string> = {
  proof: "Forge or alter the proof",
  signals: "Alter the public statement",
  rules: "Break the election's rules",
  authority: "Act without authority",
};

export interface Expected {
  /** Host error token the chain must return, for example `Error(Contract, #15)`. */
  exact: string;
  name: string;
}

export interface LabCase {
  id: LabCaseId;
  group: LabGroup;
  title: string;
  /** One or two sentences for a reader who has never seen a zero-knowledge proof. */
  plain: string;
  /** What the lab changes, precisely. */
  change: string;
  expected: Expected;
  /** Matching test in tests/attack-matrix/src/matrix.rs, when there is one. */
  matrixTest?: string;
  /** Which proven credentials the case needs. */
  needs: ("valid" | "replay")[];
}

export const LAB_CASES: LabCase[] = [
  {
    id: "tamper-nullifier",
    group: "proof",
    title: "Change one number in the statement",
    plain: "A proof is sealed to the exact numbers it was made for. Change one digit of the vote's serial number and the seal breaks.",
    change: "Public signal 1 (the nullifier) plus 1, on an otherwise valid proof.",
    expected: { exact: "Error(Contract, #15)", name: "InvalidProof" },
    matrixTest: "tampered_signals_fail_the_proof_and_record_nothing",
    needs: ["valid"],
  },
  {
    id: "wrong-vote",
    group: "proof",
    title: "Flip the vote after proving",
    plain: "The choice is part of what the proof covers. Swapping it for the other option afterwards is caught.",
    change: "Public signal 3 (the vote) set to the other choice. It is a legal choice, so only the proof can catch it.",
    expected: { exact: "Error(Contract, #15)", name: "InvalidProof" },
    matrixTest: "tampered_signals_fail_the_proof_and_record_nothing",
    needs: ["valid"],
  },
  {
    id: "other-statement",
    group: "proof",
    title: "Present a proof made for someone else",
    plain: "A valid proof from voter A cannot be attached to voter B's ballot, even when both are eligible.",
    change: "The proof of credential 0, sent with the public statement of credential 4 (an unused nullifier).",
    expected: { exact: "Error(Contract, #15)", name: "InvalidProof" },
    needs: ["valid", "replay"],
  },
  {
    id: "garbled-proof",
    group: "proof",
    title: "Scramble the proof bytes",
    plain: "Random edits to the proof never pass. The verifier recomputes a pairing equation and it no longer balances.",
    change: "Proof points a and c swapped. Both are valid curve points, so the bytes are well formed but the equation fails.",
    expected: { exact: "Error(Contract, #15)", name: "InvalidProof" },
    matrixTest: "garbled_proof_points_are_rejected_with_an_error",
    needs: ["valid"],
  },
  {
    id: "non-canonical",
    group: "signals",
    title: "Disguise a used number as a new one",
    plain: "In the field the proof works in, n and n + r are the same number. Without a guard a voter could write the same serial number two ways and vote twice.",
    change: "Public signal 1 (the nullifier) plus r, the field order. Same value for the verifier, different bytes.",
    expected: { exact: "Error(Contract, #7)", name: "NonCanonicalSignal" },
    matrixTest: "non_canonical_nullifier_alias_cannot_bypass_the_double_vote_check",
    needs: ["valid"],
  },
  {
    id: "unknown-root",
    group: "signals",
    title: "Claim a voter list nobody published",
    plain: "Eligibility means being in the registrar's published list. A proof about a list the registrar never posted is refused before anything else.",
    change: "Public signal 0 (the Merkle root) plus 1.",
    expected: { exact: "Error(Contract, #8)", name: "UnknownRoot" },
    matrixTest: "signals_that_disagree_with_the_election_fail_before_the_proof",
    needs: ["valid"],
  },
  {
    id: "wrong-election",
    group: "signals",
    title: "Reuse a proof from another election",
    plain: "Each proof names the election it was made for, so a ballot cannot be carried over to a different vote.",
    change: "Public signal 2 (the election id) plus 1.",
    expected: { exact: "Error(Contract, #9)", name: "ElectionIdMismatch" },
    matrixTest: "a_proof_for_one_election_does_not_replay_in_another",
    needs: ["valid"],
  },
  {
    id: "wrong-cutoff",
    group: "rules",
    title: "Quietly lower the age bar",
    plain: "The age rule is fixed by the election. A proof built against an easier rule is not accepted.",
    change: "Public signal 4 (the birth-date cutoff) plus 1 day.",
    expected: { exact: "Error(Contract, #10)", name: "CutoffMismatch" },
    matrixTest: "signals_that_disagree_with_the_election_fail_before_the_proof",
    needs: ["valid"],
  },
  {
    id: "wrong-nationality",
    group: "rules",
    title: "Claim a different nationality requirement",
    plain: "The nationality rule is also fixed by the election, not by the voter.",
    change: "Public signal 5 (required nationality) set to 55.",
    expected: { exact: "Error(Contract, #11)", name: "NationalityMismatch" },
    matrixTest: "signals_that_disagree_with_the_election_fail_before_the_proof",
    needs: ["valid"],
  },
  {
    id: "stale-date",
    group: "rules",
    title: "Prove with an expired date",
    plain: "A credential must be valid today. The proof states today's date and the contract checks it against the blockchain's own clock, not the voter's.",
    change: "Public signal 6 (today) set to the day before the ledger day.",
    expected: { exact: "Error(Contract, #13)", name: "TodayMismatch" },
    matrixTest: "the_date_signal_follows_ledger_time",
    needs: ["valid"],
  },
  {
    id: "replay",
    group: "rules",
    title: "Vote twice with the same credential",
    plain: "Each credential produces one serial number per election. This credential already voted once on this election, so its number is on the contract's list.",
    change: "A fresh, valid proof of credential 0, which has already voted here. Nothing is altered.",
    expected: { exact: "Error(Contract, #14)", name: "NullifierUsed" },
    matrixTest: "nullifier_reuse_is_rejected",
    needs: ["replay"],
  },
  {
    id: "set-root",
    group: "authority",
    title: "Add voters without being the registrar",
    plain: "Only the registrar may publish the list of eligible voters. Anyone else is refused by the network's authorization layer.",
    change: "A call to set_root from a throwaway account, simulated with authorization enforced.",
    expected: { exact: "Error(Auth, InvalidAction)", name: "InvalidAction" },
    matrixTest: "set_root_requires_the_registrar",
    needs: [],
  },
];

export const CONTROL_CASE = {
  id: "valid-control" as const,
  title: "Control: an honest vote is accepted",
  plain: "The same proof, unchanged, from a credential that has not voted. If the lab rejected this too it would prove nothing.",
  expected: { exact: "simulation succeeded", name: "Accepted" } satisfies Expected,
};

/** Cases the matrix covers that a browser cannot perform against the live election. Shown, never hidden. */
export const SKIPPED = [
  { title: "Proof under a different verification key (negative control)", why: "It needs the unpinned template verifier deployed on testnet. That control exists only as the Rust test tests/template-verifier, so the lab does not fake it." },
  { title: "Voting outside the window, frozen roots, constructor guards", why: "They depend on the ledger clock or on deploying a new election, so they cannot be triggered by a read-only simulation of this one." },
  { title: "Underage credential", why: "It fails while the proof is being built, before anything is sent. It stays in the attack panel of the voter page." },
];

// ---- pure helpers ----------------------------------------------------------------------------------

export interface Actual {
  accepted: boolean;
  /** Host error token, or "simulation succeeded". */
  exact: string;
  name: string;
  /** Raw node text, only for rejected calls. */
  raw?: string;
}

export type Verdict = "pass" | "fail";

/** A rejection case passes only when the chain returned exactly the expected error. The control passes only when accepted. */
export function compareResult(expected: Expected, actual: Actual): Verdict {
  if (expected.exact === CONTROL_CASE.expected.exact) return actual.accepted ? "pass" : "fail";
  return !actual.accepted && actual.exact === expected.exact ? "pass" : "fail";
}

export interface LabRow {
  id: LabCaseId | "valid-control";
  expected: Expected;
  actual: Actual;
  verdict: Verdict;
  /** Latest ledger the node reported with the simulation. */
  ledger?: number;
  /** ISO time of the run. */
  at: string;
  /** Extra read-only evidence (valid control only). */
  evidence?: string[];
}

export interface Proven {
  proof: ProofBytes;
  /** Decimal public signals as snarkjs printed them. */
  signals: string[];
}

export interface Material {
  params: ElectionParams;
  valid?: Proven;
  replay?: Proven;
}

export type Attempt = { kind: "cast"; proof: ProofBytes; signals: Uint8Array[] } | { kind: "set_root"; root: Uint8Array };

const plus = (dec: string, n: bigint) => (BigInt(dec) + n).toString();

function mutated(base: string[], index: number, value: string | bigint | number): string[] {
  const out = [...base];
  out[index] = value.toString();
  return out;
}

/** Builds exactly what the lab sends for a case. Pure: same material, same bytes. */
export function buildAttempt(id: LabCaseId | "valid-control", m: Material): Attempt {
  if (id === "set-root") return { kind: "set_root", root: beBytes(999n, 32) };
  const need = (p: Proven | undefined, what: string): Proven => {
    if (!p) throw new Error(`case ${id} needs the ${what} proof`);
    return p;
  };
  if (id === "replay") {
    const r = need(m.replay, "replay");
    return { kind: "cast", proof: r.proof, signals: signalsToBytes(r.signals) };
  }
  const v = need(m.valid, "valid");
  const cast = (signals: string[], proof: ProofBytes = v.proof): Attempt => ({ kind: "cast", proof, signals: signalsToBytes(signals) });
  const S = v.signals;
  switch (id) {
    case "valid-control":
      return cast(S);
    case "tamper-nullifier":
      return cast(mutated(S, SIG.nullifier, plus(S[SIG.nullifier], 1n)));
    case "wrong-vote":
      return cast(mutated(S, SIG.vote, otherChoice(Number(S[SIG.vote]))));
    case "other-statement":
      return cast(S, need(m.replay, "replay").proof);
    case "garbled-proof":
      return cast(S, { a: v.proof.c, b: v.proof.b, c: v.proof.a });
    case "non-canonical": {
      const signals = signalsToBytes(S);
      signals[SIG.nullifier] = beBytes(BigInt(S[SIG.nullifier]) + FIELD_R, 32);
      return { kind: "cast", proof: v.proof, signals };
    }
    case "unknown-root":
      return cast(mutated(S, SIG.root, plus(S[SIG.root], 1n)));
    case "wrong-election":
      return cast(mutated(S, SIG.election_id, plus(S[SIG.election_id], 1n)));
    case "wrong-cutoff":
      return cast(mutated(S, SIG.cutoff, plus(S[SIG.cutoff], 1n)));
    case "wrong-nationality":
      return cast(mutated(S, SIG.nationality, 55));
    case "stale-date":
      return cast(mutated(S, SIG.today, plus(S[SIG.today], -1n)));
  }
}

// ---- running ---------------------------------------------------------------------------------------

export type ProveFn = (input: CircuitInput) => Promise<{ proof: SnarkjsProof; publicSignals: string[] }>;

export interface LabTarget {
  election: string;
  verifier: string;
  rpcUrl: string;
  networkPassphrase: string;
  explorerBase: string;
  electionId: string;
  vkHash: string;
  deployedAt: string;
  closesAt: number;
  validHolder: number;
  replayHolder: number;
  replayVote: { tx: string; ledger: number | null };
}

export const toDeployment = (t: LabTarget): Deployment => ({
  election: t.election,
  verifier: t.verifier,
  rpcUrl: t.rpcUrl,
  networkPassphrase: t.networkPassphrase,
  explorerBase: t.explorerBase,
});

export interface LabEnv {
  dep: Deployment;
  params: ElectionParams;
  target: Pick<LabTarget, "validHolder" | "replayHolder">;
  prove: ProveFn;
  now?: () => Date;
}

/** Proves credentials once and reuses them for every case of a run. The day comes from the ledger, as in the voter flow. */
export function makeMaterial(env: LabEnv) {
  const cache: Partial<Record<"valid" | "replay", Promise<Proven>>> = {};
  const day = currentDay(env.dep);
  const proveFor = async (holderIndex: number): Promise<Proven> => {
    const h = REGISTRY.holders[holderIndex];
    if (!h) throw new Error(`no synthetic holder ${holderIndex}`);
    const input = buildCircuitInput(h, REGISTRY.root, nullifierOf(BigInt(h.secret), env.params.election_id).toString(), {
      election_id: env.params.election_id,
      vote: 1n,
      min_birth_cutoff_days: BigInt(env.params.min_birth_cutoff_days),
      required_nationality: BigInt(env.params.required_nationality),
      today_days: BigInt((await day).days),
    });
    const { proof, publicSignals } = await env.prove(input);
    return { proof: proofToBytes(proof), signals: publicSignals };
  };
  const get = (kind: "valid" | "replay") => (cache[kind] ??= proveFor(kind === "valid" ? env.target.validHolder : env.target.replayHolder));
  return {
    async resolve(needs: ("valid" | "replay")[]): Promise<Material> {
      const m: Material = { params: env.params };
      for (const n of needs) m[n] = await get(n);
      return m;
    },
  };
}

const isoNow = (env: LabEnv) => (env.now ?? (() => new Date()))().toISOString();

function toActual(r: Awaited<ReturnType<typeof simulateCast>>): Actual {
  return r.ok ? { accepted: true, exact: "simulation succeeded", name: "Accepted" } : { accepted: false, exact: r.parsed.exact, name: r.parsed.name, raw: r.raw.slice(0, 600) };
}

export async function runLabCase(id: LabCaseId, env: LabEnv, mat: ReturnType<typeof makeMaterial>): Promise<LabRow> {
  const spec = LAB_CASES.find((c) => c.id === id);
  if (!spec) throw new Error(`unknown case ${id}`);
  const attempt = buildAttempt(id, await mat.resolve(spec.needs));
  const sim = attempt.kind === "cast" ? await simulateCast(env.dep, undefined, attempt.proof, attempt.signals) : await simulateSetRoot(env.dep, undefined, attempt.root);
  const actual = toActual(sim);
  return { id, expected: spec.expected, actual, verdict: compareResult(spec.expected, actual), ledger: sim.latestLedger, at: isoNow(env) };
}

/** The honest vote. Reads the nullifier and the tally before and after to show the simulation changed nothing. */
export async function runControl(env: LabEnv, mat: ReturnType<typeof makeMaterial>): Promise<LabRow> {
  const m = await mat.resolve(["valid"]);
  const attempt = buildAttempt("valid-control", m);
  if (attempt.kind !== "cast") throw new Error("control must be a cast");
  const nullifier = attempt.signals[SIG.nullifier];
  const before = await readTally(env.dep, env.params.choices);
  const sim = await simulateCast(env.dep, undefined, attempt.proof, attempt.signals);
  const actual = toActual(sim);
  const usedAfter = await readNullifierUsed(env.dep, nullifier);
  const after = await readTally(env.dep, env.params.choices);
  return {
    id: "valid-control",
    expected: CONTROL_CASE.expected,
    actual,
    verdict: compareResult(CONTROL_CASE.expected, actual),
    ledger: sim.latestLedger,
    at: isoNow(env),
    evidence: [
      `Tally before ${before.join(", ")}, after ${after.join(", ")}.`,
      `nullifier_used for this credential after the simulation: ${usedAfter}.`,
    ],
  };
}

// ---- recording -------------------------------------------------------------------------------------

export interface LabRecording {
  version: 1;
  recordedAt: string;
  network: string;
  election: string;
  verifier: string;
  electionId: string;
  startLedger: number;
  rows: LabRow[];
}

const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const KNOWN_IDS = new Set<string>([...LAB_CASES.map((c) => c.id), CONTROL_CASE.id]);

/** Validates a recording loaded from JSON. Throws with a precise message on anything malformed. */
export function parseRecording(json: unknown): LabRecording {
  const o = json as Record<string, unknown> | null;
  if (!o || typeof o !== "object") throw new Error("recording is not an object");
  if (o.version !== 1) throw new Error("unsupported recording version");
  for (const k of ["recordedAt", "network", "election", "verifier", "electionId"] as const) if (!isStr(o[k])) throw new Error(`recording.${k} is missing`);
  if (Number.isNaN(Date.parse(o.recordedAt as string))) throw new Error("recording.recordedAt is not a date");
  if (typeof o.startLedger !== "number") throw new Error("recording.startLedger is missing");
  if (!Array.isArray(o.rows) || o.rows.length === 0) throw new Error("recording has no rows");
  const rows = o.rows.map((r, i): LabRow => {
    const x = r as LabRow;
    if (!x || !KNOWN_IDS.has(x.id)) throw new Error(`row ${i} has an unknown case id`);
    if (!isStr(x.expected?.exact) || !isStr(x.expected?.name)) throw new Error(`row ${i} lacks the expected error`);
    if (typeof x.actual?.accepted !== "boolean" || !isStr(x.actual?.exact) || !isStr(x.actual?.name)) throw new Error(`row ${i} lacks the actual result`);
    if (x.verdict !== compareResult(x.expected, x.actual)) throw new Error(`row ${i} verdict does not match its own expected and actual`);
    if (typeof x.ledger !== "number") throw new Error(`row ${i} lacks a ledger number`);
    if (!isStr(x.at)) throw new Error(`row ${i} lacks a timestamp`);
    return x;
  });
  return { ...(o as unknown as LabRecording), rows };
}
