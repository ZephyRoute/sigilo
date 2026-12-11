// Pure verification logic for the auditor page. Everything here takes plain data read from the chain and returns
// pass / fail / unknown with evidence, so it is unit tested with fixtures and never touches the network.

export interface VoteEvent {
  nullifier: string; // lowercase hex, 32 bytes
  choice: number;
  ledger: number;
  txHash: string;
}

export interface RootEvent {
  index: number;
  root: string;
  ledger: number;
  txHash: string;
}

export interface AuditSnapshot {
  electionId: bigint;
  choices: number;
  verifier: string;
  /** Hash returned by the verifier contract's vk_hash(), lowercase hex. Null when the call failed. */
  chainVkHash: string | null;
  /** Hash computed from the committed verification key of the reference deployment. */
  referenceVkHash: string;
  tally: number[];
  rootCount: number;
  currentRoot: string | null;
  /** root_at(0..rootCount-1) as returned by the contract. */
  roots: (string | null)[];
  /** The events the RPC node still holds. Null when they could not be read at all. */
  votes: VoteEvent[] | null;
  rootEvents: RootEvent[] | null;
  /** True when the event window demonstrably reaches back to the first root_set of this election. */
  historyComplete: boolean;
  /** nullifier -> result of nullifier_used(n) for the nullifiers that were checked. */
  nullifierUsed: Record<string, boolean>;
  /** root_at reads that failed on the RPC side; their entries in `roots` are null but say nothing about the contract. */
  rootReadFailures?: number;
}

export type CheckStatus = "pass" | "fail" | "unknown";

export interface Evidence {
  label: string;
  ledger?: number;
  txHash?: string;
}

export interface Check {
  id: string;
  title: string;
  status: CheckStatus;
  detail: string;
  evidence: Evidence[];
}

const MAX_EVIDENCE = 6;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
/** Nothing to inspect although the contract counts votes: the events are gone from the node, so this is not a pass. */
const missingHistory = (s: AuditSnapshot) => (s.votes?.length ?? 0) === 0 && sum(s.tally) > 0;
const NO_EVENTS = "The contract counts votes but the RPC node holds no vote events for them any more, so there is nothing to inspect.";
const ev = (v: VoteEvent, label?: string): Evidence => ({ label: label ?? `choice ${v.choice}`, ledger: v.ledger, txHash: v.txHash });

export function checkTally(s: AuditSnapshot): Check {
  const base = { id: "tally", title: "Tally per choice equals the recorded votes" } as const;
  if (!s.votes) return { ...base, status: "unknown", detail: "The vote events could not be read from the RPC node.", evidence: [] };
  const counted = Array.from({ length: s.choices }, (_, c) => s.votes!.filter((v) => v.choice === c).length);
  const perChoice = counted.map((n, c) => `choice ${c}: contract ${s.tally[c] ?? "?"}, events ${n}`).join("; ");
  const over = counted.some((n, c) => n > (s.tally[c] ?? 0));
  const differs = counted.some((n, c) => n !== (s.tally[c] ?? 0));
  if (over) return { ...base, status: "fail", detail: `More vote events than the contract tally. ${perChoice}.`, evidence: s.votes.slice(0, MAX_EVIDENCE).map((v) => ev(v)) };
  if (differs && !s.historyComplete) {
    return { ...base, status: "unknown", detail: `The RPC node no longer holds the full event history, so older votes cannot be recounted. ${perChoice}.`, evidence: [] };
  }
  if (differs) return { ...base, status: "fail", detail: `Tally differs from the recorded votes. ${perChoice}.`, evidence: s.votes.slice(0, MAX_EVIDENCE).map((v) => ev(v)) };
  return { ...base, status: "pass", detail: `${perChoice}.`, evidence: s.votes.slice(0, MAX_EVIDENCE).map((v) => ev(v)) };
}

export function checkTotalEqualsNullifiers(s: AuditSnapshot): Check {
  const base = { id: "total", title: "Total votes equals the number of nullifiers" } as const;
  const total = sum(s.tally);
  if (!s.votes) return { ...base, status: "unknown", detail: `Contract total is ${total}; the vote events could not be read.`, evidence: [] };
  const distinct = new Set(s.votes.map((v) => v.nullifier)).size;
  if (distinct > total) return { ...base, status: "fail", detail: `${distinct} distinct nullifiers but the tally totals ${total}.`, evidence: s.votes.slice(0, MAX_EVIDENCE).map((v) => ev(v, "nullifier")) };
  if (distinct < total) {
    return s.historyComplete
      ? { ...base, status: "fail", detail: `The tally totals ${total} but only ${distinct} nullifiers were recorded.`, evidence: [] }
      : { ...base, status: "unknown", detail: `The tally totals ${total}; the node still holds ${distinct} nullifiers, older events have expired from its history.`, evidence: [] };
  }
  return { ...base, status: "pass", detail: `${total} votes, ${distinct} distinct nullifiers.`, evidence: s.votes.slice(0, MAX_EVIDENCE).map((v) => ev(v, "nullifier")) };
}

export function checkNoRepeatedNullifier(s: AuditSnapshot): Check {
  const base = { id: "unique", title: "No nullifier appears twice" } as const;
  if (!s.votes) return { ...base, status: "unknown", detail: "The vote events could not be read.", evidence: [] };
  if (missingHistory(s)) return { ...base, status: "unknown", detail: NO_EVENTS, evidence: [] };
  const seen = new Map<string, VoteEvent>();
  const repeats: VoteEvent[] = [];
  for (const v of s.votes) {
    const first = seen.get(v.nullifier);
    if (first) repeats.push(first, v);
    else seen.set(v.nullifier, v);
  }
  if (repeats.length) return { ...base, status: "fail", detail: `${repeats.length / 2} repeated nullifier(s) found.`, evidence: repeats.slice(0, MAX_EVIDENCE).map((v) => ev(v, "nullifier")) };
  return { ...base, status: "pass", detail: `${s.votes.length} nullifier(s) checked, all distinct.`, evidence: [] };
}

export function checkNullifiersMarkedUsed(s: AuditSnapshot): Check {
  const base = { id: "used", title: "Every recorded nullifier is marked used in contract storage" } as const;
  if (!s.votes) return { ...base, status: "unknown", detail: "The vote events could not be read.", evidence: [] };
  if (missingHistory(s)) return { ...base, status: "unknown", detail: NO_EVENTS, evidence: [] };
  const checked = s.votes.filter((v) => v.nullifier in s.nullifierUsed);
  const bad = checked.filter((v) => !s.nullifierUsed[v.nullifier]);
  if (bad.length) return { ...base, status: "fail", detail: `${bad.length} event nullifier(s) are not marked used.`, evidence: bad.slice(0, MAX_EVIDENCE).map((v) => ev(v, "nullifier")) };
  if (checked.length < s.votes.length) return { ...base, status: "unknown", detail: `${checked.length} of ${s.votes.length} nullifiers were read; the rest were not queried or their read failed.`, evidence: [] };
  return { ...base, status: "pass", detail: `${checked.length} queried through nullifier_used, all true.`, evidence: [] };
}

export function checkVoteChoices(s: AuditSnapshot): Check {
  const base = { id: "range", title: "Every vote names a valid choice" } as const;
  if (!s.votes) return { ...base, status: "unknown", detail: "The vote events could not be read.", evidence: [] };
  if (missingHistory(s)) return { ...base, status: "unknown", detail: NO_EVENTS, evidence: [] };
  const bad = s.votes.filter((v) => !Number.isInteger(v.choice) || v.choice < 0 || v.choice >= s.choices);
  if (bad.length) return { ...base, status: "fail", detail: `${bad.length} vote(s) outside 0..${s.choices - 1}.`, evidence: bad.slice(0, MAX_EVIDENCE).map((v) => ev(v)) };
  return { ...base, status: "pass", detail: `All ${s.votes.length} vote(s) are within 0..${s.choices - 1}.`, evidence: [] };
}

export function checkVkHash(s: AuditSnapshot): Check {
  const base = { id: "vk", title: "Verifier key hash equals the committed deployed key" } as const;
  if (!s.chainVkHash) return { ...base, status: "unknown", detail: `vk_hash() could not be read from verifier ${s.verifier}.`, evidence: [] };
  const same = s.chainVkHash.toLowerCase() === s.referenceVkHash.toLowerCase();
  return {
    ...base,
    status: same ? "pass" : "fail",
    detail: same
      ? `vk_hash() of the verifier equals the SHA-256 computed in this browser from tests/deployed/vk.json: ${s.referenceVkHash}.`
      : `vk_hash() is ${s.chainVkHash} but the committed deployed key hashes to ${s.referenceVkHash}. This election pins a different key than the repository artifact (a fresh deployment does this legitimately).`,
    evidence: [],
  };
}

export function checkRootHistory(s: AuditSnapshot): Check {
  const base = { id: "roots", title: "Root history is consistent" } as const;
  if (s.rootCount === 0) return { ...base, status: "fail", detail: "The election has no registered root, so no vote can be valid.", evidence: [] };
  if (s.rootReadFailures) return { ...base, status: "unknown", detail: `${s.rootReadFailures} of ${s.rootCount} root_at reads failed on the RPC node; retry the audit.`, evidence: [] };
  const problems: string[] = [];
  if (s.roots.some((r) => r === null)) problems.push("a root_at index returned nothing");
  if (new Set(s.roots.filter(Boolean)).size !== s.roots.filter(Boolean).length) problems.push("a root appears twice");
  if (s.currentRoot !== s.roots[s.rootCount - 1]) problems.push("current_root is not the last entry of the history");
  const evs = s.rootEvents ?? [];
  for (const e of evs) if (s.roots[e.index] !== e.root) problems.push(`root_set event ${e.index} differs from root_at(${e.index})`);
  const evidence = evs.slice(0, MAX_EVIDENCE).map((e) => ({ label: `root ${e.index}`, ledger: e.ledger, txHash: e.txHash }));
  if (problems.length) return { ...base, status: "fail", detail: problems.join("; ") + ".", evidence };
  const seen = s.rootEvents ? `${evs.length} root_set event(s) match root_at` : "root_set events were not readable";
  return { ...base, status: "pass", detail: `${s.rootCount} root(s); current_root is the latest; ${seen}.`, evidence };
}

export function runChecks(s: AuditSnapshot): Check[] {
  return [
    checkTally(s),
    checkTotalEqualsNullifiers(s),
    checkNoRepeatedNullifier(s),
    checkNullifiersMarkedUsed(s),
    checkVoteChoices(s),
    checkVkHash(s),
    checkRootHistory(s),
  ];
}

export function summarize(checks: Check[]) {
  return {
    pass: checks.filter((c) => c.status === "pass").length,
    fail: checks.filter((c) => c.status === "fail").length,
    unknown: checks.filter((c) => c.status === "unknown").length,
  };
}

/** Decodes one election event. Returns null for events that are not `vote_cast` or `root_set` of this election. */
export type DecodedEvent = { kind: "vote"; vote: Omit<VoteEvent, "ledger" | "txHash"> } | { kind: "root"; root: Omit<RootEvent, "ledger" | "txHash"> };

const toHex = (v: unknown): string | null => {
  if (v instanceof Uint8Array) return Array.from(v, (x) => x.toString(16).padStart(2, "0")).join("");
  return null;
};

/** `topics` and `data` are already converted with scValToNative. */
export function decodeEvent(topics: unknown[], data: unknown, electionId: bigint): DecodedEvent | null {
  if (topics[0] !== "vote_cast" && topics[0] !== "root_set") return null;
  if (topics.length < 2 || BigInt(topics[1] as bigint) !== electionId) return null;
  const d = data as Record<string, unknown> | unknown[];
  const field = (name: string, pos: number) => (Array.isArray(d) ? d[pos] : (d as Record<string, unknown>)[name]);
  if (topics[0] === "vote_cast") {
    const nullifier = toHex(field("nullifier", 0));
    const choice = Number(field("choice", 1));
    return nullifier && Number.isFinite(choice) ? { kind: "vote", vote: { nullifier, choice } } : null;
  }
  const root = toHex(field("root", 1));
  const index = Number(field("index", 0));
  return root && Number.isFinite(index) ? { kind: "root", root: { index, root } } : null;
}
