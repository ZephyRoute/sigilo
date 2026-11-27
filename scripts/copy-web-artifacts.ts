// Copies the browser proving artifacts into public/zk/ (gitignored). The browser needs three files:
// the witness wasm, the proving key and the verification key. They must come from the SAME `ctg zk build`
// whose verification key was pinned in the deployed verifier, otherwise on-chain verification fails.
// usage: ZK_ARTIFACTS_DIR=<dir> bun scripts/copy-web-artifacts.ts   (default .artifacts/zk/eligible_vote)
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";

const src = process.env.ZK_ARTIFACTS_DIR ?? ".artifacts/zk/eligible_vote";
const files: [string, string][] = [
  [`${src}/main_js/main.wasm`, "public/zk/main.wasm"],
  [`${src}/circuit_final.zkey`, "public/zk/circuit_final.zkey"],
  [`${src}/verification_key.json`, "public/zk/verification_key.json"],
];
const missing = files.filter(([from]) => !existsSync(from));
if (missing.length) {
  console.error(`missing: ${missing.map(([f]) => f).join(", ")}\nrun \`npx ctg zk build eligible_vote\` first, or set ZK_ARTIFACTS_DIR`);
  process.exit(1);
}
mkdirSync("public/zk", { recursive: true });
for (const [from, to] of files) {
  copyFileSync(from, to);
  console.log(`${to}  ${(statSync(to).size / 1024).toFixed(1)} KiB`);
}
