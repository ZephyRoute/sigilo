// Reads and simulations against the election contract, and the wallet-signed submission of cast_vote.
import { Account, Address, BASE_FEE, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { Deployment } from "./config";
import type { ProofBytes } from "./encode";
import { parseChainError, type ParsedChainError } from "./errors";

export interface ElectionParams {
  registrar: string;
  verifier: string;
  election_id: bigint;
  opens_at: bigint;
  closes_at: bigint;
  required_nationality: number;
  min_birth_cutoff_days: number;
  choices: number;
}

export const server = (d: Deployment) => new rpc.Server(d.rpcUrl, { allowHttp: d.rpcUrl.startsWith("http://") });

// Simulation needs a source account but never submits. An unfunded random key is enough for read calls
// and for rejection checks; the wallet account is used when the user connects one.
const readSource = (() => {
  let k: string | undefined;
  return () => (k ??= Keypair.random().publicKey());
})();

const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));
const sym = (s: string) => xdr.ScVal.scvSymbol(s);

/** `Proof { a, b, c }` as a contract struct: a map with symbol keys in sorted order. */
export function proofScVal(p: ProofBytes): xdr.ScVal {
  const entry = (k: string, v: Uint8Array) => new xdr.ScMapEntry({ key: sym(k), val: bytes(v) });
  return xdr.ScVal.scvMap([entry("a", p.a), entry("b", p.b), entry("c", p.c)]);
}

export const signalsScVal = (sigs: Uint8Array[]) => xdr.ScVal.scvVec(sigs.map(bytes));

function buildTx(d: Deployment, source: string, method: string, args: xdr.ScVal[], contractId = d.election) {
  const account = new Account(source, "0");
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: d.networkPassphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(300)
    .build();
}

export interface SimOk {
  ok: true;
  retval?: xdr.ScVal;
  instructions?: number;
  minResourceFee?: string;
  /** Latest ledger the node had when it ran the simulation. */
  latestLedger?: number;
}
export interface SimRejected {
  ok: false;
  raw: string;
  parsed: ParsedChainError;
  /** Latest ledger the node had when it ran the simulation, when the node reported it. */
  latestLedger?: number;
}
export type SimResult = SimOk | SimRejected;

export async function simulate(
  d: Deployment,
  source: string,
  method: string,
  args: xdr.ScVal[],
  authMode?: "enforce" | "record" | "record_allow_nonroot",
  contractId?: string,
): Promise<SimResult> {
  const tx = buildTx(d, source, method, args, contractId);
  let sim: rpc.Api.SimulateTransactionResponse;
  try {
    sim = await server(d).simulateTransaction(tx, undefined, authMode);
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e);
    return { ok: false, raw, parsed: parseChainError(raw) };
  }
  if (rpc.Api.isSimulationError(sim)) return { ok: false, raw: sim.error, parsed: parseChainError(sim.error), latestLedger: sim.latestLedger };
  const success = sim as rpc.Api.SimulateTransactionSuccessResponse;
  let instructions: number | undefined;
  try {
    instructions = success.transactionData.build().resources().instructions();
  } catch {
    instructions = undefined;
  }
  return { ok: true, retval: success.result?.retval, instructions, minResourceFee: success.minResourceFee, latestLedger: success.latestLedger };
}

/** Read-only call on any contract of the deployment's network (default: the election). */
export async function read<T>(d: Deployment, method: string, args: xdr.ScVal[] = [], contractId?: string): Promise<T> {
  const r = await simulate(d, readSource(), method, args, undefined, contractId);
  if (!r.ok) throw new Error(r.raw);
  if (!r.retval) throw new Error(`${method} returned nothing`);
  return scValToNative(r.retval) as T;
}

export async function readParams(d: Deployment): Promise<ElectionParams> {
  const p = await read<Record<string, unknown>>(d, "params");
  return {
    registrar: String(p.registrar),
    verifier: String(p.verifier),
    election_id: BigInt(p.election_id as bigint),
    opens_at: BigInt(p.opens_at as bigint),
    closes_at: BigInt(p.closes_at as bigint),
    required_nationality: Number(p.required_nationality),
    min_birth_cutoff_days: Number(p.min_birth_cutoff_days),
    choices: Number(p.choices),
  };
}

const hex = (v: unknown) => Buffer.from(v as Uint8Array).toString("hex");

export async function readCurrentRoot(d: Deployment): Promise<string | null> {
  const v = await read<unknown>(d, "current_root").catch(() => null);
  return v ? hex(v) : null;
}

export async function readRootCount(d: Deployment): Promise<number> {
  return Number(await read<number>(d, "root_count"));
}

export async function readTally(d: Deployment, choices: number): Promise<number[]> {
  return Promise.all(Array.from({ length: choices }, async (_, c) => Number(await read<number>(d, "tally", [u32(c)]))));
}

export async function readNullifierUsed(d: Deployment, nullifier: Uint8Array): Promise<boolean> {
  return Boolean(await read<boolean>(d, "nullifier_used", [bytes(nullifier)]));
}

export const simulateCast = (d: Deployment, source: string | undefined, proof: ProofBytes, signals: Uint8Array[]) =>
  simulate(d, source ?? readSource(), "cast_vote", [proofScVal(proof), signalsScVal(signals)]);

/** set_root as an arbitrary account, simulated with auth enforced, as the network treats a real submission. */
export const simulateSetRoot = (d: Deployment, source: string | undefined, root: Uint8Array) =>
  simulate(d, source ?? readSource(), "set_root", [bytes(root)], "enforce");

export const isValidAddress = (a: string) => {
  try {
    Address.fromString(a);
    return true;
  } catch {
    return false;
  }
};

export interface SubmitResult {
  hash: string;
  ledger?: number;
}

/** Simulates, has the wallet sign, submits and waits. `sign` is the wallet's signTransaction. */
export async function submitCast(
  d: Deployment,
  source: string,
  proof: ProofBytes,
  signals: Uint8Array[],
  sign: (xdr: string) => Promise<string>,
): Promise<SubmitResult> {
  const srv = server(d);
  const account = await srv.getAccount(source);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: d.networkPassphrase })
    .addOperation(new Contract(d.election).call("cast_vote", proofScVal(proof), signalsScVal(signals)))
    .setTimeout(120)
    .build();
  const prepared = await srv.prepareTransaction(tx);
  const signedXdr = await sign(prepared.toXDR());
  const signed = TransactionBuilder.fromXDR(signedXdr, d.networkPassphrase);
  const sent = await srv.sendTransaction(signed);
  if (sent.status === "ERROR") throw new Error(`submission rejected: ${sent.errorResult?.toXDR("base64") ?? "unknown"}`);
  const done = await srv.pollTransaction(sent.hash, { attempts: 60 });
  // NOT_FOUND after polling means "sent, not confirmed yet", not "lost": the vote may still land, so it must not be resent.
  if (done.status === "NOT_FOUND") throw new Error(`transaction ${sent.hash} was sent but is not confirmed yet; check it on the explorer before voting again`);
  if (done.status !== "SUCCESS") throw new Error(`transaction ${done.status}: ${sent.hash}`);
  return { hash: sent.hash, ledger: done.ledger };
}
