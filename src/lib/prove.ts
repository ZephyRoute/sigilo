// Browser proving with snarkjs. The wasm and zkey are fetched from /zk/ (copied by scripts/copy-web-artifacts.ts).
import type { CircuitInput } from "./inputs";
import type { SnarkjsProof } from "./encode";

export interface ProveResult {
  proof: SnarkjsProof;
  publicSignals: string[];
  ms: number;
  verifiedLocally: boolean;
}

const base = () => `${import.meta.env.BASE_URL}zk`;

export class ArtifactsMissingError extends Error {
  constructor() {
    super("Proving artifacts not found under /zk/. Run `bun run web:artifacts` after `npx ctg zk build eligible_vote`.");
    this.name = "ArtifactsMissingError";
  }
}

export async function artifactsAvailable(): Promise<boolean> {
  try {
    const r = await fetch(`${base()}/circuit_final.zkey`, { method: "HEAD" });
    const type = r.headers.get("content-type") ?? "";
    return r.ok && !type.includes("html");
  } catch {
    return false;
  }
}

/** Generates a Groth16 proof. Throws the raw snarkjs error (an assertion message when a predicate fails). */
export async function prove(input: CircuitInput): Promise<ProveResult> {
  if (!(await artifactsAvailable())) throw new ArtifactsMissingError();
  const snarkjs = await import("snarkjs");
  const t0 = performance.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, `${base()}/main.wasm`, `${base()}/circuit_final.zkey`);
  const ms = performance.now() - t0;
  const vk = await (await fetch(`${base()}/verification_key.json`)).json();
  const verifiedLocally = await snarkjs.groth16.verify(vk, publicSignals, proof);
  return { proof: proof as SnarkjsProof, publicSignals, ms, verifiedLocally };
}
