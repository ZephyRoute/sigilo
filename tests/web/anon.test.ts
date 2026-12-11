import { describe, expect, test } from "bun:test";
import { Keypair, TransactionBuilder, Account, Operation, BASE_FEE, Networks } from "@stellar/stellar-sdk";
import { AnonymousSubmitError, faucetFor, fundWithFriendbot, isAccountNotVisibleYet, signerFor, submitAnonymously, withBackoff } from "../../src/lib/anon.ts";
import type { Deployment } from "../../src/lib/config.ts";

const dep: Deployment = {
  election: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  verifier: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  rpcUrl: "http://rpc.invalid",
  networkPassphrase: Networks.TESTNET,
  explorerBase: "https://stellar.expert/explorer/testnet",
};
const proof = { a: new Uint8Array(96), b: new Uint8Array(192), c: new Uint8Array(96) };
const noSleep = { sleep: async () => {} };

describe("backoff", () => {
  test("waits base, 2x, 4x and returns the first success", async () => {
    const waits: number[] = [];
    let calls = 0;
    const v = await withBackoff(async () => {
      if (++calls < 4) throw new Error("x");
      return "ok";
    }, { attempts: 4, baseDelayMs: 100, sleep: async (ms) => void waits.push(ms) });
    expect(v).toBe("ok");
    expect(waits).toEqual([100, 200, 400]);
  });

  test("rethrows the last error after the attempts are used and honours shouldRetry", async () => {
    let calls = 0;
    await expect(withBackoff(async () => { calls++; throw new Error(`e${calls}`); }, { attempts: 3, ...noSleep })).rejects.toThrow("e3");
    calls = 0;
    await expect(withBackoff(async () => { calls++; throw new Error("fatal"); }, { attempts: 3, shouldRetry: () => false, ...noSleep })).rejects.toThrow("fatal");
    expect(calls).toBe(1);
  });
});

describe("friendbot", () => {
  test("retries 5xx, succeeds, and sends the address", async () => {
    const urls: string[] = [];
    const answers = [503, 500, 200];
    const fetchFn = (async (u: string) => {
      urls.push(u);
      const status = answers.shift()!;
      return new Response("", { status });
    }) as unknown as typeof fetch;
    const kp = Keypair.random();
    await fundWithFriendbot(kp.publicKey(), { fetchFn, ...noSleep });
    expect(urls).toHaveLength(3);
    expect(urls[0]).toBe(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
  });

  test("gives up after the attempts and treats already-funded as success", async () => {
    const always503 = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    await expect(fundWithFriendbot("G", { fetchFn: always503, attempts: 2, ...noSleep })).rejects.toThrow("503");
    const funded = (async () => new Response("op_already_exists", { status: 400 })) as unknown as typeof fetch;
    await fundWithFriendbot("G", { fetchFn: funded, ...noSleep });
  });

  test("only testnet has a faucet", () => {
    expect(faucetFor(Networks.TESTNET)).toContain("friendbot");
    expect(faucetFor(Networks.PUBLIC)).toBeUndefined();
  });
});

describe("submitAnonymously", () => {
  test("uses a fresh funded key as source, signs with it, and never touches a wallet", async () => {
    const funded: string[] = [];
    const sources: string[] = [];
    const stages: string[] = [];
    let signedBy = "";
    const submit = async (_d: Deployment, source: string, _p: unknown, _s: unknown, sign: (x: string) => Promise<string>) => {
      sources.push(source);
      const tx = new TransactionBuilder(new Account(source, "1"), { fee: BASE_FEE, networkPassphrase: dep.networkPassphrase })
        .addOperation(Operation.bumpSequence({ bumpTo: "5" })).setTimeout(60).build();
      const signed = TransactionBuilder.fromXDR(await sign(tx.toXDR()), dep.networkPassphrase);
      signedBy = signed.signatures.length === 1 ? source : "";
      expect(Keypair.fromPublicKey(source).verify(signed.hash(), signed.signatures[0].signature())).toBe(true);
      return { hash: "h", ledger: 7 };
    };
    const r = await submitAnonymously(dep, proof, [], { fund: async (k) => void funded.push(k), submit, onStage: (s) => stages.push(s) });
    expect(funded).toEqual(sources);
    expect(r.ephemeralAccount).toBe(sources[0]);
    expect(signedBy).toBe(sources[0]);
    expect(stages).toEqual(["funding", "submitting"]);
    expect(Object.keys(r)).not.toContain("secret");
  });

  test("every vote gets a different account", async () => {
    const seen = new Set<string>();
    const submit = async (_d: Deployment, s: string) => (seen.add(s), { hash: "h" });
    for (let i = 0; i < 3; i++) await submitAnonymously(dep, proof, [], { fund: async () => {}, submit });
    expect(seen.size).toBe(3);
  });

  test("a funding failure sends nothing", async () => {
    let submitted = false;
    const submit = async () => ((submitted = true), { hash: "h" });
    await expect(submitAnonymously(dep, proof, [], { fund: async () => { throw new Error("down"); }, submit })).rejects.toThrow(/Could not fund/);
    expect(submitted).toBe(false);
  });

  test("retries only while the new account is not visible, never a contract rejection", async () => {
    let calls = 0;
    const flaky = async () => {
      if (++calls < 3) throw new Error("Account not found: G...");
      return { hash: "h" };
    };
    await submitAnonymously(dep, proof, [], { fund: async () => {}, submit: flaky, retry: noSleep });
    expect(calls).toBe(3);
    calls = 0;
    const rejected = async () => { calls++; throw new Error("Error(Contract, #3)"); };
    await expect(submitAnonymously(dep, proof, [], { fund: async () => {}, submit: rejected, retry: noSleep })).rejects.toThrow("#3");
    expect(calls).toBe(1);
  });

  test("refuses networks without a faucet", async () => {
    await expect(submitAnonymously({ ...dep, networkPassphrase: Networks.PUBLIC }, proof, [])).rejects.toBeInstanceOf(AnonymousSubmitError);
  });

  test("signerFor signs XDR for the given network", async () => {
    const kp = Keypair.random();
    const tx = new TransactionBuilder(new Account(kp.publicKey(), "1"), { fee: BASE_FEE, networkPassphrase: dep.networkPassphrase })
      .addOperation(Operation.bumpSequence({ bumpTo: "5" })).setTimeout(60).build();
    const out = TransactionBuilder.fromXDR(await signerFor(kp, dep.networkPassphrase)(tx.toXDR()), dep.networkPassphrase);
    expect(out.signatures).toHaveLength(1);
  });
});

describe("retry policy", () => {
  test("retries only an account that the RPC cannot see yet", () => {
    expect(isAccountNotVisibleYet(new Error("Account not found: GABC"))).toBe(true);
  });
  test("never resends a transaction that was sent but not confirmed", () => {
    expect(isAccountNotVisibleYet(new Error("transaction abc was sent but is not confirmed yet; check it on the explorer before voting again"))).toBe(false);
    expect(isAccountNotVisibleYet(new Error("transaction NOT_FOUND: abc"))).toBe(false);
    expect(isAccountNotVisibleYet(new Error("Error(Contract, #14)"))).toBe(false);
  });
});
