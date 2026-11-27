// Deployment configuration. IDs are never hard-coded: testnet resets, so they come from
// public/deployments.json (runtime) or VITE_* variables (build time).

export interface Deployment {
  election: string;
  verifier: string;
  rpcUrl: string;
  networkPassphrase: string;
  explorerBase: string;
}

export type ConfigState =
  | { status: "ready"; deployment: Deployment }
  | { status: "empty"; problems: string[] }
  | { status: "invalid"; problems: string[] };

export const TESTNET = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  explorerBase: "https://stellar.expert/explorer/testnet",
};

const CONTRACT_ID = /^C[A-Z2-7]{55}$/;

type Source = Record<string, unknown> | null | undefined;

const str = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

/** Resolves config from the JSON file first, then env values. Pure, so it is unit tested. */
export function resolveConfig(json: Source, env: Source): ConfigState {
  const pick = (jsonKey: string, envKey: string) => str(json?.[jsonKey]) ?? str(env?.[envKey]);
  const election = pick("election", "VITE_ELECTION_ID");
  const verifier = pick("verifier", "VITE_VERIFIER_ID");
  if (!election && !verifier) {
    return { status: "empty", problems: ["No election or verifier contract ID is configured."] };
  }
  const problems: string[] = [];
  if (!election) problems.push("Election contract ID is missing.");
  else if (!CONTRACT_ID.test(election)) problems.push("Election contract ID is not a valid contract address (C..., 56 characters).");
  if (!verifier) problems.push("Verifier contract ID is missing.");
  else if (!CONTRACT_ID.test(verifier)) problems.push("Verifier contract ID is not a valid contract address (C..., 56 characters).");
  if (problems.length || !election || !verifier) return { status: "invalid", problems };
  return {
    status: "ready",
    deployment: {
      election,
      verifier,
      rpcUrl: pick("rpcUrl", "VITE_RPC_URL") ?? TESTNET.rpcUrl,
      networkPassphrase: pick("networkPassphrase", "VITE_NETWORK_PASSPHRASE") ?? TESTNET.networkPassphrase,
      explorerBase: pick("explorerBase", "VITE_EXPLORER_BASE") ?? TESTNET.explorerBase,
    },
  };
}

export async function loadConfig(env: Source): Promise<ConfigState> {
  let json: Source;
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}deployments.json`, { cache: "no-store" });
    const type = res.headers.get("content-type") ?? "";
    if (res.ok && type.includes("json")) json = (await res.json()) as Source;
  } catch {
    json = undefined;
  }
  return resolveConfig(json, env);
}
