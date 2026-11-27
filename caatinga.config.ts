import { defineConfig } from "@caatinga/core";
import { existsSync } from "node:fs";
import { vkArg } from "./scripts/vk.ts";

// `ctg zk build` loads this file before it has produced the verification key, so the key is read only when it exists.
// A deploy without a build then fails loudly on the placeholder instead of publishing a wrong key.
const VK_PATH = ".artifacts/zk/eligible_vote/verification_key.json";
const vk = existsSync(VK_PATH) ? vkArg(VK_PATH) : "MISSING_VERIFICATION_KEY_run_ctg_zk_build_eligible_vote_first";

const now = Math.floor(Date.now() / 1000);
const todayDays = Math.floor(now / 86_400) + 25_567; // days since 1900-01-01

export default defineConfig({
  project: "duplicata-zk",
  defaultNetwork: "testnet",
  contracts: {
    // Immutable verifier: the verification key is a constructor argument, there is no admin and no upgrade.
    // `ctg deploy` passes every deployArgs value as a string after `--`; the Stellar CLI parses a JSON object for the
    // `VerificationKey` struct, so the key is encoded by scripts/vk.ts from `ctg zk build` output (docs/deploy.md).
    verifier: {
      path: "./contracts/verifier",
      wasm: "./contracts/verifier/target/wasm32v1-none/release/verifier.wasm",
      deployArgs: { vk },
    },
    // One election pins one verifier and one registrar at construction. Window: opens now, closes after
    // ELECTION_HOURS (default 48). The deploying identity is the registrar unless REGISTRAR_ADDRESS is set.
    election: {
      path: "./contracts/election",
      wasm: "./contracts/election/target/wasm32v1-none/release/election.wasm",
      dependsOn: ["verifier"],
      deployArgs: {
        registrar: process.env.REGISTRAR_ADDRESS ?? "${source.address}",
        verifier: "${contracts.verifier.contractId}",
        election_id: process.env.ELECTION_ID ?? "7",
        opens_at: String(now - 600),
        closes_at: String(now + Number(process.env.ELECTION_HOURS ?? 48) * 3600),
        required_nationality: "76",
        // Born on or before this day (days since 1900-01-01): 18 or older today.
        min_birth_cutoff_days: String(todayDays - 18 * 365 - 5),
        choices: "2",
      },
    },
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
