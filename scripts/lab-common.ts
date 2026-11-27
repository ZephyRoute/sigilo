// Shared by scripts/setup-lab-election.ts and scripts/record-attack-lab.ts: proves out of process (snarkjs worker
// threads hang under bun, see docs/web.md) and shapes the lab's proving material the way the browser does.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CircuitInput } from "../src/lib/inputs.ts";
import type { SnarkjsProof } from "../src/lib/encode.ts";

export const ART = ".artifacts/zk/eligible_vote";

export function proveOutOfProcess(input: CircuitInput): { proof: SnarkjsProof; publicSignals: string[] } {
  const work = mkdtempSync(join(tmpdir(), "lab-proof-"));
  writeFileSync(join(work, "input.json"), JSON.stringify(input));
  const r = spawnSync(
    "node_modules/.bin/snarkjs",
    ["groth16", "fullprove", join(work, "input.json"), `${ART}/main_js/main.wasm`, `${ART}/circuit_final.zkey`, join(work, "proof.json"), join(work, "public.json")],
    { encoding: "utf8", maxBuffer: 1 << 26 },
  );
  if (r.status !== 0) throw new Error(`snarkjs fullprove failed: ${(r.stderr ?? "").slice(0, 400)}`);
  return { proof: JSON.parse(readFileSync(join(work, "proof.json"), "utf8")), publicSignals: JSON.parse(readFileSync(join(work, "public.json"), "utf8")) };
}
