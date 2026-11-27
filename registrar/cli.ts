// usage: bun registrar/cli.ts <demo|leaf|path|input> [--out file]
// Synthetic data only. `demo` writes the witness input for credential 0.
import { writeFileSync } from "node:fs";
import { MerkleTree } from "./merkle.ts";
import { circuitInput, commitment, daysSince1900, leafOf, syntheticRegistry } from "./credential.ts";

const [cmd = "demo", ...rest] = process.argv.slice(2);
const outIdx = rest.indexOf("--out");
const out = outIdx >= 0 ? rest[outIdx + 1] : undefined;
const idx = Number(rest.find((a) => /^\d+$/.test(a)) ?? 0);

const creds = syntheticRegistry();
const tree = new MerkleTree(creds.map(leafOf));
const input = circuitInput(creds[idx], tree, idx, {
  election_id: 7n,
  vote: 1n,
  min_birth_cutoff_days: daysSince1900(2008, 12, 1), // born on or before 2008-12-01: 18 or older on the reference day below
  required_nationality: 76n,
  today_days: daysSince1900(2026, 12, 1),
});

const emit = (v: unknown) => {
  const text = JSON.stringify(v, null, 2) + "\n";
  if (out) writeFileSync(out, text);
  else process.stdout.write(text);
};

switch (cmd) {
  case "leaf":
    emit({ commitment: commitment(creds[idx].secret).toString(), leaf: leafOf(creds[idx]).toString(), root: tree.root.toString() });
    break;
  case "path":
    emit({ siblings: input.path_siblings, indices: input.path_index, root: input.root });
    break;
  case "input":
  case "demo":
    emit(input);
    break;
  default:
    console.error("unknown command");
    process.exit(1);
}
