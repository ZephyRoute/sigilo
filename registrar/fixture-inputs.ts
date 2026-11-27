// usage: bun registrar/fixture-inputs.ts <out-dir>
// Writes witness inputs for two eligible synthetic holders of the SAME tree, used to regenerate
// tests/attack-matrix fixtures: election 7, cutoff 33000, nationality 76, today 46000.
import { mkdirSync, writeFileSync } from "node:fs";
import { MerkleTree } from "./merkle.ts";
import { circuitInput, leafOf, type Credential } from "./credential.ts";

const dir = process.argv[2];
if (!dir) throw new Error("usage: fixture-inputs.ts <out-dir>");
mkdirSync(dir, { recursive: true });
// Two fictional holders, born at day 30000, valid until day 50000 (same values as the earlier fixtures).
const creds: Credential[] = [
  { secret: 123456789n, birth_days: 30_000n, nationality: 76n, expiry: 50_000n },
  { secret: 987654321n, birth_days: 30_000n, nationality: 76n, expiry: 50_000n },
];
const tree = new MerkleTree(creds.map(leafOf));
const st = { election_id: 7n, min_birth_cutoff_days: 33_000n, required_nationality: 76n, today_days: 46_000n };
const write = (name: string, idx: number, vote: bigint) =>
  writeFileSync(`${dir}/${name}.input.json`, JSON.stringify(circuitInput(creds[idx], tree, idx, { ...st, vote }), null, 2));
write("valid1", 0, 1n);
write("valid2", 1, 0n);
write("attacker", 0, 1n);
