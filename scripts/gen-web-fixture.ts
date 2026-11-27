// Writes src/lib/registry.generated.json: the synthetic registry the web app uses.
// Same five fictional holders and tree as scripts/demo-testnet.ts, so the root posted by the demo
// (or by `set_root` with the hex printed here) is the root the app proves membership against.
// usage: bun scripts/gen-web-fixture.ts [--check]
import { readFileSync, writeFileSync } from "node:fs";
import { params } from "../registrar/poseidon.ts";
import { MerkleTree } from "../registrar/merkle.ts";
import { daysSince1900, leafOf, syntheticRegistry, type Credential } from "../registrar/credential.ts";
import { SYNTHETIC_SEED, unsafeDeterministicRng } from "../registrar/keygen.ts";

const OUT = new URL("../src/lib/registry.generated.json", import.meta.url);
const OUT_P = new URL("../src/lib/poseidon-t3.generated.json", import.meta.url);
const NAMES = ["Marisol Teixeira Duarte", "Joaquim Pereira Lins", "Imogen Hartwell Reyes", "Anselmo Carvalho Brito", "Leocadia Mendes Faro"];

export function buildRegistry() {
  const second: Credential = { secret: 777000333n, birth_days: daysSince1900(1995, 3, 3), nationality: 76n, expiry: daysSince1900(2033, 1, 1) };
  const creds = [...syntheticRegistry(unsafeDeterministicRng(SYNTHETIC_SEED)), second];
  const tree = new MerkleTree(creds.map(leafOf));
  const s = (x: bigint) => x.toString();
  return {
    synthetic: true,
    depth: tree.depth,
    root: s(tree.root),
    rootHex: tree.root.toString(16).padStart(64, "0"),
    holders: creds.map((c, i) => {
      const p = tree.path(i);
      return {
        index: i,
        name: NAMES[i],
        secret: s(c.secret),
        birth_days: s(c.birth_days),
        nationality: s(c.nationality),
        expiry: s(c.expiry),
        leaf: s(leafOf(c)),
        path_siblings: p.siblings.map(s),
        path_index: p.indices,
      };
    }),
  };
}

if (import.meta.main) {
  const text = JSON.stringify(buildRegistry(), null, 2) + "\n";
  // Poseidon constants for t = 3 (two inputs), the width of the nullifier hash, so the browser can derive it.
  const { C, M } = params(3);
  const ptext = JSON.stringify({ t: 3, C: C.map(String), M: M.map((r) => r.map(String)) }) + "\n";
  if (process.argv.includes("--check")) {
    if (readFileSync(OUT, "utf8") !== text || readFileSync(OUT_P, "utf8") !== ptext) throw new Error("web fixtures are stale; run bun run web:fixture");
    console.log("web fixtures are up to date");
  } else {
    writeFileSync(OUT, text);
    writeFileSync(OUT_P, ptext);
    console.log(`wrote ${OUT.pathname}; root 0x${buildRegistry().rootHex}`);
  }
}
