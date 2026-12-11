// Downloads the proving artifacts of the deployed key from the `ceremony-v1` GitHub release into public/zk/ and
// checks each file against ceremony/transcript.json (and the verification key against tests/deployed/vk.json).
//   bun scripts/fetch-ceremony.ts            needs the `gh` CLI (GH_TOKEN in CI)
// Use it instead of `ctg zk build` when you want the browser to prove against the verifier deployed on testnet.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { vkHash } from "./vk.ts";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "public/zk");
const TAG = process.env.CEREMONY_TAG ?? "ceremony-v1";
const transcript = JSON.parse(readFileSync(join(ROOT, "ceremony/transcript.json"), "utf8"));
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

mkdirSync(OUT, { recursive: true });
const r = spawnSync("gh", ["release", "download", TAG, "--clobber", "--dir", OUT, "--pattern", "main.wasm", "--pattern", "circuit_final.zkey", "--pattern", "verification_key.json"], { stdio: "inherit", cwd: ROOT });
if (r.status !== 0) throw new Error(`could not download the ${TAG} release assets`);

const checks: [string, string, string][] = [
  ["circuit_final.zkey", sha(join(OUT, "circuit_final.zkey")), transcript.final.zkeySha256],
  ["verification_key.json", sha(join(OUT, "verification_key.json")), transcript.final.verificationKeySha256],
  ["main.wasm", sha(join(OUT, "main.wasm")), transcript.final.wasmSha256],
  ["vk hash vs tests/deployed/vk.json", vkHash(join(OUT, "verification_key.json")), vkHash(join(ROOT, "tests/deployed/vk.json"))],
];
for (const [what, got, want] of checks) {
  if (got !== want) throw new Error(`${what}: ${got} does not match ${want}`);
  console.log(`ok  ${what}  ${got}`);
}
