// Anonymous submission: each vote is sent from a throwaway Stellar account created in the browser, funded by the
// testnet faucet, used once and discarded. This removes the voter's own wallet account from the transaction.
// It does not hide the faucet funding event, timing, network address or the public vote content (docs/threat-model.md).
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { submitCast, type SubmitResult } from "./chain";
import type { Deployment } from "./config";
import type { ProofBytes } from "./encode";

export const FRIENDBOT_TESTNET = "https://friendbot.stellar.org";
const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

export class AnonymousSubmitError extends Error {}

export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Return false to stop retrying on this error. Default: retry every error. */
  shouldRetry?: (e: Error) => boolean;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Runs `fn` up to `attempts` times with exponential backoff (base, 2x base, 4x base, ...). Rethrows the last error. */
export async function withBackoff<T>(fn: (attempt: number) => Promise<T>, o: RetryOptions = {}): Promise<T> {
  const attempts = o.attempts ?? 4;
  const base = o.baseDelayMs ?? 1000;
  const sleep = o.sleep ?? realSleep;
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn(i);
    } catch (e) {
      last = e;
      if (o.shouldRetry && !o.shouldRetry(e instanceof Error ? e : new Error(String(e)))) break;
      if (i < attempts - 1) await sleep(base * 2 ** i);
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/** Friendbot only exists on testnet. Returns the faucet base URL for a network, or undefined when there is none. */
export const faucetFor = (networkPassphrase: string): string | undefined => (networkPassphrase === TESTNET_PASSPHRASE ? FRIENDBOT_TESTNET : undefined);

/** Funds `publicKey` through friendbot. An "already funded" answer (400) counts as success. */
export async function fundWithFriendbot(
  publicKey: string,
  o: RetryOptions & { faucetUrl?: string; fetchFn?: typeof fetch } = {},
): Promise<void> {
  const base = o.faucetUrl ?? FRIENDBOT_TESTNET;
  const f = o.fetchFn ?? fetch;
  await withBackoff(async () => {
    const res = await f(`${base}?addr=${encodeURIComponent(publicKey)}`);
    if (res.ok) return;
    const body = await res.text().catch(() => "");
    if (res.status === 400 && /already funded|op_already_exists/i.test(body)) return;
    throw new Error(`friendbot answered ${res.status}`);
  }, o);
}

/** Signs a prepared transaction XDR with a local keypair. */
export function signerFor(kp: Keypair, networkPassphrase: string) {
  return async (xdr: string) => {
    const tx = TransactionBuilder.fromXDR(xdr, networkPassphrase);
    tx.sign(kp);
    return tx.toXDR();
  };
}

/** Only the "account not visible yet" case is retried; a contract rejection or a failed transaction must not be resent. */
export const isAccountNotVisibleYet = (e: Error) => /account not found|not found|404/i.test(e.message);

export interface AnonymousDeps {
  newKeypair?: () => Keypair;
  fund?: (publicKey: string) => Promise<void>;
  submit?: typeof submitCast;
  retry?: RetryOptions;
  onStage?: (stage: "funding" | "submitting") => void;
}

export interface AnonymousResult extends SubmitResult {
  /** Public key of the throwaway account that was the transaction source. The secret never leaves this function. */
  ephemeralAccount: string;
}

/**
 * Generates a fresh keypair, funds it, submits `cast_vote` from it and lets the key go out of scope.
 * The secret is never stored, logged or returned. A new keypair is generated on every call, including retries by the caller.
 */
export async function submitAnonymously(
  d: Deployment,
  proof: ProofBytes,
  signals: Uint8Array[],
  deps: AnonymousDeps = {},
): Promise<AnonymousResult> {
  const faucet = faucetFor(d.networkPassphrase);
  if (!deps.fund && !faucet) {
    throw new AnonymousSubmitError(
      "Anonymous submission needs a faucet to fund the throwaway account, and this network has none. A production deployment uses a fee-bump relayer instead (docs/web.md).",
    );
  }
  const kp = deps.newKeypair ? deps.newKeypair() : Keypair.random();
  const pub = kp.publicKey();
  deps.onStage?.("funding");
  try {
    await (deps.fund ?? ((k: string) => fundWithFriendbot(k, { ...deps.retry, faucetUrl: faucet })))(pub);
  } catch (e) {
    throw new AnonymousSubmitError(`Could not fund the throwaway account: ${e instanceof Error ? e.message : String(e)}. No vote was sent; try again.`);
  }
  deps.onStage?.("submitting");
  // The funded account can take a moment to show up on the RPC node, so the load-account step is retried too.
  const submit = deps.submit ?? submitCast;
  const r = await withBackoff(() => submit(d, pub, proof, signals, signerFor(kp, d.networkPassphrase)), { attempts: 3, baseDelayMs: 1500, shouldRetry: isAccountNotVisibleYet, ...deps.retry });
  return { ...r, ephemeralAccount: pub };
}
