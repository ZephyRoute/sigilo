// Downloads the proving artifacts of the deployed key from the public `ceremony-v1` GitHub release into public/zk/
// and checks each file against ceremony/transcript.json (and the verification key against tests/deployed/vk.json).
//   bun scripts/fetch-ceremony.ts
// Plain HTTPS, no GitHub CLI or token, so it runs in CI and in the Vercel build. Use it instead of `ctg zk build`
// when the browser must prove against the verifier deployed on testnet.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { vkHash } from "./vk.ts";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "public/zk");
const REPO = process.env.CEREMONY_REPO ?? "ZephyRoute/sigilo";
const TAG = process.env.CEREMONY_TAG ?? "ceremony-v1";
const transcript = JSON.parse(readFileSync(join(ROOT, "ceremony/transcript.json"), "utf8"));
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

const files: [string, string][] = [
  ["circuit_final.zkey", transcript.final.zkeySha256],
  ["verification_key.json", transcript.final.verificationKeySha256],
  ["main.wasm", transcript.final.wasmSha256],
];

mkdirSync(OUT, { recursive: true });
for (const [name, want] of files) {
  const url = `https://github.com/${REPO}/releases/download/${TAG}/${name}`;
  let body: Uint8Array | undefined;
  for (let attempt = 1; attempt <= 4 && !body; attempt++) {
    const res = await fetch(url, { redirect: "follow" }).catch(() => undefined);
    if (res?.ok) body = new Uint8Array(await res.arrayBuffer());
    else if (attempt < 4) await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    else throw new Error(`could not download ${url} (${res?.status ?? "network error"})`);
  }
  const got = sha(body!);
  if (got !== want) throw new Error(`${name}: sha256 ${got} does not match ceremony/transcript.json (${want})`);
  writeFileSync(join(OUT, name), body!);
  console.log(`ok  ${name}  ${got}`);
}
const deployed = vkHash(join(ROOT, "tests/deployed/vk.json"));
const fetched = vkHash(join(OUT, "verification_key.json"));
if (deployed !== fetched) throw new Error(`vk hash ${fetched} differs from tests/deployed/vk.json (${deployed})`);
console.log(`ok  vk hash matches tests/deployed/vk.json  ${fetched}`);
