import { defineConfig } from "@caatinga/core";
import { existsSync } from "node:fs";
import { vkArg, vkHash } from "./scripts/vk.ts";

// `ctg zk build` loads this file before it has produced the verification key, so the key is read only when it exists.
// A deploy without a build then fails loudly on the placeholder instead of publishing a wrong key.
const VK_PATH = ".artifacts/zk/eligible_vote/verification_key.json";
const vk = existsSync(VK_PATH) ? vkArg(VK_PATH) : "MISSING_VERIFICATION_KEY_run_ctg_zk_build_eligible_vote_first";
// The election constructor compares this with the verifier's on-chain `vk_hash()` and refuses to deploy on a mismatch.
const expectedVkHash = existsSync(VK_PATH) ? vkHash(VK_PATH) : "MISSING_VK_HASH_run_ctg_zk_build_eligible_vote_first";

// `ctg build` runs cargo, which honors CARGO_TARGET_DIR; point the deploy at the WASM wherever cargo put it.
const wasm = (crate: string) =>
  `${process.env.CARGO_TARGET_DIR ?? `./contracts/${crate}/target`}/wasm32v1-none/release/${crate}.wasm`;

const now = Math.floor(Date.now() / 1000);
// Born on or before the same calendar day 18 years ago (UTC), as days since 1900-01-01. Calendar arithmetic, not
// 18 * 365 plus a guessed leap-day count, so a voter who turns 18 today is eligible. The cutoff is fixed when the
// election is deployed: someone who turns 18 during the voting window stays ineligible for that election.
const today = new Date(now * 1000);
const adultCutoffDays = Math.round(
  (Date.UTC(today.getUTCFullYear() - 18, today.getUTCMonth(), today.getUTCDate()) - Date.UTC(1900, 0, 1)) / 86_400_000,
);

export default defineConfig({
  project: "sigilo",
  defaultNetwork: "testnet",
  contracts: {
    // Immutable verifier: the verification key is a constructor argument, there is no admin and no upgrade.
    // `ctg deploy` passes every deployArgs value as a string after `--`; the Stellar CLI parses a JSON object for the
    // `VerificationKey` struct, so the key is encoded by scripts/vk.ts from `ctg zk build` output (docs/deploy.md).
    verifier: {
      path: "./contracts/verifier",
      wasm: wasm("verifier"),
      deployArgs: { vk },
    },
    // One election pins one verifier (by address, signal count and key hash) and one registrar at construction.
    // Roots can only be posted before `opens_at`, so the window opens ELECTION_OPENS_IN_SECONDS (default 120) after
    // this config is loaded and closes after ELECTION_HOURS (default 48). The deploying identity is the registrar
    // unless REGISTRAR_ADDRESS is set.
    election: {
      path: "./contracts/election",
      wasm: wasm("election"),
      dependsOn: ["verifier"],
      deployArgs: {
        registrar: process.env.REGISTRAR_ADDRESS ?? "${source.address}",
        verifier: "${contracts.verifier.contractId}",
        expected_vk_hash: expectedVkHash,
        election_id: process.env.ELECTION_ID ?? "7",
        opens_at: String(now + Number(process.env.ELECTION_OPENS_IN_SECONDS ?? 120)),
        closes_at: String(now + Number(process.env.ELECTION_HOURS ?? 48) * 3600),
        required_nationality: "76",
        // Born on or before this day (days since 1900-01-01): 18 or older on the deploy date.
        min_birth_cutoff_days: String(adultCutoffDays),
        choices: "2",
      },
    },
  },
  // `ctg smoke` (read-only, nothing signed) checks a deployment against these: the verifier takes seven signals and
  // pins the ceremony key, and the election has the rules this config deploys. `ctg ci` runs it after `ctg doctor`.
  smoke: {
    reads: [
      { contract: "verifier", method: "signal_count", expect: "7" },
      { contract: "verifier", method: "vk_hash", expect: { matcher: "contains", value: expectedVkHash } },
      { contract: "election", method: "params", expect: { matcher: "contains", value: '"required_nationality":76' } },
      { contract: "election", method: "params", expect: { matcher: "contains", value: '"choices":2' } },
      { contract: "election", method: "root_count", expect: { matcher: "reachable" } },
    ],
  },
  networks: {
    testnet: {
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: "Test SDF Network ; September 2015",
    },
    mainnet: {
      rpcUrl: "https://mainnet.sorobanrpc.com",
      networkPassphrase: "Public Global Stellar Network ; September 2015",
    },
  },
  frontend: {
    framework: "vite-react",
    // Written on `ctg deploy` / `ctg sync-env`; read by src/network.ts.
    envFile: ".env.local",
    env: {
      network: "VITE_CAATINGA_NETWORK",
      rpcUrl: "VITE_CAATINGA_RPC_URL",
      networkPassphrase: "VITE_CAATINGA_NETWORK_PASSPHRASE",
    },
    bindingsOutput: "./src/bindings",
  },
  zk: {
    circuits: {
      eligible_vote: {
        path: "./circuits/eligible_vote",
        protocol: "groth16",
        curve: "bls12381",
        verifierContract: "verifier",
      },
    },
  },
});
