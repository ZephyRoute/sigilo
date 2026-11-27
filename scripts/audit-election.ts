// Read-only audit of a deployed election: `bun scripts/audit-election.ts <election-contract-id> [--rpc <url>]
//   [--verifier-wasm <path>] [--election-wasm <path>]`.
//
// The election pins its verifier only by comparing `vk_hash()` (a value any contract can return), and Soroban offers
// no contract-side way to read another contract's WASM hash. So the check happens here, off chain. The script reads
// the verifier address from `params()`, the verifier's WASM hash from the ledger, its `vk_hash()` and `signal_count()`,
// and prints them next to the repository expectations. Only simulations and ledger reads: no transaction is signed or
// submitted and no key is used (simulation uses a placeholder source account).
//
// Expected WASM hashes are the SHA-256 of a locally built artifact:
//   stellar contract build --manifest-path contracts/verifier/Cargo.toml
// then pass the file with --verifier-wasm (default: contracts/verifier/target/wasm32v1-none/release/verifier.wasm).
// A byte-identical match needs the same toolchain as the deployment (see CI for the pinned versions); a mismatch
// means "not the same build", not necessarily "malicious".
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { Account, Contract, Networks, TransactionBuilder, rpc, scValToNative } from "@stellar/stellar-sdk";
import { vkHash } from "./vk.ts";

const args = process.argv.slice(2);
const flag = (name: string, fallback?: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const electionId = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (!electionId) {
  console.error("usage: bun scripts/audit-election.ts <election-contract-id> [--rpc <url>] [--verifier-wasm <path>] [--election-wasm <path>]");
  process.exit(2);
}
const RPC = flag("--rpc", process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org")!;
const PASSPHRASE = flag("--passphrase", Networks.TESTNET)!;
const server = new rpc.Server(RPC, { allowHttp: RPC.startsWith("http://") });
// Placeholder source for simulation only; it never signs.
const SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

async function view(contractId: string, method: string): Promise<unknown> {
  const tx = new TransactionBuilder(new Account(SOURCE, "0"), { fee: "100", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error(`${method} on ${contractId} failed: ${JSON.stringify((sim as any).error ?? sim)}`);
  return scValToNative(sim.result.retval);
}

async function wasmHash(contractId: string): Promise<string> {
  const key = new Contract(contractId).getFootprint();
  const { entries } = await server.getLedgerEntries(key);
  const exec = entries[0]?.val.contractData().val().instance().executable();
  if (!exec) throw new Error(`no contract instance for ${contractId}`);
  return exec.switch().name === "contractExecutableWasm" ? Buffer.from(exec.wasmHash()).toString("hex") : `(${exec.switch().name}, not a WASM contract)`;
}

const hex = (v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString("hex") : String(v));
const sha256File = (p: string) => (existsSync(p) ? createHash("sha256").update(readFileSync(p)).digest("hex") : undefined);
const row = (label: string, onChain: string, expected: string | undefined) => {
  const verdict = expected === undefined ? "no local expectation" : onChain === expected ? "MATCH" : "DIFFERS";
  console.log(`${label.padEnd(26)} ${onChain}\n${"".padEnd(26)} expected ${expected ?? "-"}  [${verdict}]`);
  return verdict;
};

const params = (await view(electionId, "params")) as Record<string, unknown>;
const verifierId = String(params.verifier);
console.log(`rpc        ${RPC}`);
console.log(`election   ${electionId}`);
console.log(`verifier   ${verifierId}   (as stored in election params; immutable)`);
console.log(`registrar  ${String(params.registrar)}`);
console.log(`election_id ${params.election_id}  window [${params.opens_at}, ${params.closes_at})  choices ${params.choices}`);
console.log(`required_nationality ${params.required_nationality}  min_birth_cutoff_days ${params.min_birth_cutoff_days}\n`);

const verdicts = [
  row("verifier vk_hash()", hex(await view(verifierId, "vk_hash")), vkHash("tests/deployed/vk.json")),
  row("verifier wasm hash", await wasmHash(verifierId), sha256File(flag("--verifier-wasm", "contracts/verifier/target/wasm32v1-none/release/verifier.wasm")!)),
  row("election wasm hash", await wasmHash(electionId), sha256File(flag("--election-wasm", "contracts/election/target/wasm32v1-none/release/election.wasm")!)),
];
console.log(`\nverifier signal_count()    ${await view(verifierId, "signal_count")}  (expected 7)`);
console.log(`election current_root()    ${hex(await view(electionId, "current_root"))}`);
console.log(`election root_count()      ${await view(electionId, "root_count")}`);
console.log("\nA matching vk_hash() alone proves little: any contract can return it. The WASM hash is the evidence, and only if it");
console.log("equals the hash of a build you made yourself from the audited source. This script cannot sign or submit anything.");
process.exit(verdicts.includes("DIFFERS") ? 1 : 0);
