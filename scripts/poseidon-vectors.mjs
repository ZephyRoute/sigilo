// usage: node poseidon-vectors.mjs <build-dir> <snarkjs-bin> <r>
import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, snarkjs, rStr] = process.argv.slice(2);
const r = BigInt(rStr);
const cases = {
  2: [[0n, 0n], [1n, 2n], [2n, 1n], [r - 1n, 1n], [1n, r - 1n], [2n ** 64n, 7n], [123456789n, 987654321n]],
  1: [[0n], [1n], [r - 1n], [2n ** 128n]],
};
const out = { field: "BLS12-381 scalar", r: r.toString(), package: "poseidon-bls12381-circom@1.0.0", vectors: [] };
for (const [n, list] of Object.entries(cases)) {
  const base = join(dir, `poseidon${n}_js`);
  for (const ins of list) {
    const input = join(dir, "in.json");
    const wtns = join(dir, "w.wtns");
    const wjson = join(dir, "w.json");
    writeFileSync(input, JSON.stringify({ in: Number(n) === 1 ? ins[0].toString() : ins.map(String) }));
    execFileSync("node", [snarkjs, "wtns", "calculate", join(base, `poseidon${n}.wasm`), input, wtns], { stdio: "ignore" });
    execFileSync("node", [snarkjs, "wtns", "export", "json", wtns, wjson], { stdio: "ignore" });
    const w = JSON.parse(readFileSync(wjson, "utf8"));
    // witness layout: [1, out, inputs...]
    out.vectors.push({ inputs: ins.map((x) => "0x" + x.toString(16).padStart(64, "0")), output: "0x" + BigInt(w[1]).toString(16).padStart(64, "0") });
  }
}
writeFileSync("circuits/lib/vectors.json", JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${out.vectors.length} vectors`);
