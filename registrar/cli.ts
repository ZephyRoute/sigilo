// usage:
//   bun registrar/cli.ts <demo|leaf|path|input> [index] [--out file]   synthetic demo registry
//   bun registrar/cli.ts voter keygen (--out secret-file | --print-secret)
//   REGISTRAR_SALT=<hex, 16+ bytes> bun registrar/cli.ts issue <mrz-file> <commitment> --registry file
// Synthetic data only. `demo` writes the witness input for credential 0.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { MerkleTree } from "./merkle.ts";
import { circuitInput, commitment, daysSince1900, leafOf, syntheticRegistry } from "./credential.ts";
import { SYNTHETIC_SEED, unsafeDeterministicRng, voterKeygen } from "./keygen.ts";
import { FileStore, IssuanceError, Registrar } from "./issue.ts";

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const emit = (v: unknown, out?: string) => {
  const text = JSON.stringify(v, null, 2) + "\n";
  if (out) writeFileSync(out, text);
  else process.stdout.write(text);
};
const fail = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};

if (argv[0] === "voter") {
  if (argv[1] !== "keygen") fail("usage: voter keygen (--out secret-file | --print-secret)");
  const printSecret = argv.includes("--print-secret");
  const outFile = flag("--out");
  if (!printSecret && !outFile) fail("refusing to generate a secret that would be lost: pass --out <file> or --print-secret");
  const { secret, commitment: c } = voterKeygen();
  // The secret goes to a new 0600 file (never overwritten) or is printed once on request.
  if (outFile) {
    if (existsSync(outFile)) fail(`${outFile} exists; refusing to overwrite a secret`);
    writeFileSync(outFile, secret.toString() + "\n", { mode: 0o600, flag: "wx" });
  }
  emit(printSecret ? { secret: secret.toString(), commitment: c.toString() } : { commitment: c.toString() });
} else if (argv[0] === "issue") {
  const [, mrzFile, c] = argv;
  const registry = flag("--registry");
  const salt = process.env.REGISTRAR_SALT;
  if (!mrzFile || !c || !registry || !salt) fail("usage: REGISTRAR_SALT=<hex> issue <mrz-file> <commitment> --registry <file>");
  try {
    const r = new Registrar({ salt: Buffer.from(salt!, "hex"), store: new FileStore(registry!) }).issue(readFileSync(mrzFile!, "utf8"), BigInt(c));
    emit({ leaf_index: r.leafIndex, leaf: r.leaf.toString(), root: r.root.toString(), siblings: r.path.siblings.map(String), indices: r.path.indices });
  } catch (e) {
    if (e instanceof IssuanceError) fail(`refused (${e.code}): ${e.message}`);
    throw e;
  }
} else {
  const [cmd = "demo", ...rest] = argv;
  const idx = Number(rest.find((a) => /^\d+$/.test(a)) ?? 0);
  const creds = syntheticRegistry(unsafeDeterministicRng(SYNTHETIC_SEED));
  const tree = new MerkleTree(creds.map(leafOf));
  const input = circuitInput(creds[idx], tree, idx, {
    election_id: 7n,
    vote: 1n,
    min_birth_cutoff_days: daysSince1900(2008, 12, 1), // born on or before 2008-12-01: 18 or older on the reference day below
    required_nationality: 76n,
    today_days: daysSince1900(2026, 12, 1),
  });
  const out = flag("--out");
  switch (cmd) {
    case "leaf":
      emit({ commitment: commitment(creds[idx].secret).toString(), leaf: leafOf(creds[idx]).toString(), root: tree.root.toString() }, out);
      break;
    case "path":
      emit({ siblings: input.path_siblings, indices: input.path_index, root: input.root }, out);
      break;
    case "input":
    case "demo":
      emit(input, out);
      break;
    default:
      fail("unknown command");
  }
}
