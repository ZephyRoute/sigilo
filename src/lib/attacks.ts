// The attack panel's logic. Each attack builds its malicious input, runs it against the live election by
// SIMULATION (nothing is submitted, no fee is paid), and reports the exact error the contract or the circuit raises.
import { simulateCast, simulateSetRoot, type ElectionParams } from "./chain";
import type { Deployment } from "./config";
import { SIG, otherChoice, proofToBytes, signalsToBytes, withSignal, beBytes, type SnarkjsProof } from "./encode";
import { parseWitnessError } from "./errors";
import { REGISTRY, buildCircuitInput, type CircuitInput } from "./inputs";
import { currentDay } from "./ledgerDay";
import { nullifierOf } from "./poseidon2";

export type AttackId = "replay" | "tamper" | "other-election" | "underage" | "set-root";

export interface AttackSpec {
  id: AttackId;
  title: string;
  /** Error the attack is expected to produce on a correctly configured election. */
  expects: string;
  proves: string;
  whyFails: string;
}

export const ATTACKS: AttackSpec[] = [
  {
    id: "replay",
    title: "Replay: vote twice with the same credential",
    expects: "Error(Contract, #14) NullifierUsed",
    proves: "Every credential yields exactly one nullifier per election: Poseidon(secret, election_id). The contract stores each nullifier it has accepted.",
    whyFails: "A second vote from the same credential produces the same nullifier, which is already in the contract's set, so the call is rejected before the proof is even checked. This needs a credential that has already voted on this election.",
  },
  {
    id: "tamper",
    title: "Tampered public signal",
    expects: "Error(Contract, #15) InvalidProof",
    proves: "A Groth16 proof is bound to its exact public signals. Changing any one of them breaks the pairing equation the verifier checks.",
    whyFails: "The attacker adds 1 to the nullifier so it looks fresh and slips past the replay check. The proof was made for the original nullifier, so verification returns false.",
  },
  {
    id: "other-election",
    title: "Proof made for another election",
    expects: "Error(Contract, #9) ElectionIdMismatch",
    proves: "The election id is a public signal and is mixed into the nullifier, so a proof is tied to one election.",
    whyFails: "The proof names election id + 1. The contract compares signal 2 with its stored id and refuses. If the id were relabeled to match, the proof itself would fail instead (second line of the result).",
  },
  {
    id: "underage",
    title: "Underage credential",
    expects: "Assert Failed in template EligibleVote (age predicate)",
    proves: "The circuit asserts birth_days <= the election's age cutoff, without revealing the birth date.",
    whyFails: "For a holder born after the cutoff no witness satisfies the constraint, so proof generation itself aborts in the browser. No proof exists to submit.",
  },
  {
    id: "set-root",
    title: "set_root by a non-registrar",
    expects: "Error(Auth, InvalidAction)",
    proves: "Only the registrar pinned at deployment may add Merkle roots, so only it decides who is eligible.",
    whyFails: "The call needs the registrar's authorization. A transaction from any other account carries none, and the network refuses it (simulated with authorization enforced).",
  },
];

export interface AttackOutcome {
  /** True when the attempt was refused. A correctly built election refuses every attack. */
  rejected: boolean;
  /** Exact error text: host error for contract calls, assertion text for the circuit. */
  exact: string;
  /** Full text as returned by the node or the witness calculator. */
  raw?: string;
  name: string;
  lines: string[];
}

export type ProveFn = (input: CircuitInput) => Promise<{ proof: SnarkjsProof; publicSignals: string[] }>;

export interface AttackContext {
  dep: Deployment;
  params: ElectionParams;
  prove: ProveFn;
  /** Wallet address when connected; simulations otherwise use a throwaway unfunded key. */
  source?: string;
  /** today_days to prove. Defaults to the ledger day read from the RPC (see ledgerDay.ts), the same source the voter flow uses. */
  today?: number;
}

const holder = (i: number) => {
  const h = REGISTRY.holders[i];
  if (!h) throw new Error(`no synthetic holder ${i}`);
  return h;
};

async function proofFor(ctx: AttackContext, holderIndex: number, electionId: bigint, vote: bigint) {
  const h = holder(holderIndex);
  const nullifier = nullifierOf(BigInt(h.secret), electionId).toString();
  const input = buildCircuitInput(h, REGISTRY.root, nullifier, {
    election_id: electionId,
    vote,
    min_birth_cutoff_days: BigInt(ctx.params.min_birth_cutoff_days),
    required_nationality: BigInt(ctx.params.required_nationality),
    today_days: BigInt(ctx.today ?? (await currentDay(ctx.dep)).days),
  });
  return ctx.prove(input);
}

async function submitSim(ctx: AttackContext, proof: SnarkjsProof, signals: string[]) {
  return simulateCast(ctx.dep, ctx.source, proofToBytes(proof), signalsToBytes(signals));
}

function describeSim(r: Awaited<ReturnType<typeof submitSim>>): AttackOutcome {
  if (r.ok) {
    return { rejected: false, exact: "simulation succeeded", name: "Accepted", lines: ["The contract would accept this call."] };
  }
  return { rejected: true, exact: r.parsed.exact, raw: r.raw, name: r.parsed.name, lines: [r.parsed.plain] };
}

export async function runAttack(id: AttackId, ctx: AttackContext): Promise<AttackOutcome> {
  const electionId = ctx.params.election_id;
  switch (id) {
    case "replay": {
      const { proof, publicSignals } = await proofFor(ctx, 0, electionId, 1n);
      const out = describeSim(await submitSim(ctx, proof, publicSignals));
      if (!out.rejected) out.lines = ["Accepted by simulation: this credential has not voted on this election yet. Cast its vote in step 3, then run the replay again."];
      return out;
    }
    case "tamper": {
      const { proof, publicSignals } = await proofFor(ctx, 0, electionId, 1n);
      const bumped = (BigInt(publicSignals[SIG.nullifier]) + 1n).toString();
      const out = describeSim(await submitSim(ctx, proof, withSignal(publicSignals, SIG.nullifier, bumped)));
      out.lines.unshift("Edited signal 1 (nullifier) by +1 on an otherwise valid proof.");
      return out;
    }
    case "other-election": {
      const { proof, publicSignals } = await proofFor(ctx, 0, electionId + 1n, BigInt(otherChoice(1)));
      const asIs = describeSim(await submitSim(ctx, proof, publicSignals));
      const relabeled = describeSim(await submitSim(ctx, proof, withSignal(publicSignals, SIG.election_id, electionId)));
      return {
        ...asIs,
        lines: [
          `Proof for election ${electionId + 1n}, submitted as is: ${asIs.exact}. ${asIs.lines[0] ?? ""}`,
          `Same proof relabeled to election ${electionId}: ${relabeled.exact}. ${relabeled.lines[0] ?? ""}`,
        ],
      };
    }
    case "underage": {
      try {
        await proofFor(ctx, 1, electionId, 1n);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const w = parseWitnessError(msg);
        if (w) return { rejected: true, exact: w.exact, raw: msg.trim().slice(0, 400), name: "WitnessAssertion", lines: [`Failed constraint: ${w.constraint}.`, "No proof was produced and nothing was sent to the network."] };
        throw e;
      }
      return { rejected: false, exact: "proof generated", name: "Accepted", lines: ["The holder satisfies the age predicate for this election's cutoff."] };
    }
    case "set-root": {
      const r = await simulateSetRoot(ctx.dep, ctx.source, beBytes(999n, 32));
      const out = describeSim(r);
      if (r.ok) out.lines = ["Accepted by simulation: the source account is the registrar."];
      return out;
    }
  }
}
