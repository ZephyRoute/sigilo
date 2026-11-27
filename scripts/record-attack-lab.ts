// Records one real run of the attack lab against the live lab election and writes src/lib/lab.recording.json.
//   bun scripts/record-attack-lab.ts      (needs .artifacts from `npx ctg zk build eligible_vote`)
// Read-only: every call is a simulation, so nothing is submitted and no key is involved. The app shows this file,
// labelled as a recorded run, only when the live election or the RPC node cannot be reached.
import { writeFileSync } from "node:fs";
import { readParams, server } from "../src/lib/chain.ts";
import { CONTROL_CASE, LAB_CASES, makeMaterial, runControl, runLabCase, toDeployment, type LabEnv, type LabRecording, type LabRow, type LabTarget } from "../src/lib/lab.ts";
import target from "../src/lib/lab.target.json";
import { proveOutOfProcess } from "./lab-common.ts";

// Read the target JSON directly: labData.ts also imports the recording this script is about to write.
const LAB_TARGET = target as unknown as LabTarget;
const dep = toDeployment(LAB_TARGET);
const params = await readParams(dep);
const env: LabEnv = { dep, params, target: LAB_TARGET, prove: async (input) => proveOutOfProcess(input) };
const mat = makeMaterial(env);
const startLedger = (await server(dep).getLatestLedger()).sequence;

const rows: LabRow[] = [await runControl(env, mat)];
for (const c of LAB_CASES) rows.push(await runLabCase(c.id, env, mat));
for (const r of rows) console.log(`${r.verdict.toUpperCase()}  ${r.id}: expected ${r.expected.exact}, got ${r.actual.exact} (${r.actual.name}) ledger ${r.ledger}`);

const rec: LabRecording = {
  version: 1,
  recordedAt: new Date().toISOString(),
  network: "Stellar testnet",
  election: LAB_TARGET.election,
  verifier: LAB_TARGET.verifier,
  electionId: LAB_TARGET.electionId,
  startLedger,
  rows,
};
const bad = rows.filter((r) => r.verdict !== "pass");
if (bad.length) {
  console.error(`not writing the recording: ${bad.length} case(s) did not behave as expected: ${bad.map((r) => r.id).join(", ")} (${CONTROL_CASE.id} included in the list above)`);
  process.exit(1);
}
writeFileSync("src/lib/lab.recording.json", `${JSON.stringify(rec, null, 2)}\n`);
console.log(`wrote src/lib/lab.recording.json with ${rows.length} rows`);
