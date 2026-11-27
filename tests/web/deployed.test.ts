import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mismatches } from "../../scripts/circuit-manifest.ts";
import { vkHash } from "../../scripts/vk.ts";

// The verification key, proof and public signals of the testnet demo verifier, committed in tests/deployed.
// The attack-matrix key (tests/attack-matrix/fixtures/vk.json, hash 768fd658...) is a different development key
// by design; this one is the key whose hash the deployed verifier returns from vk_hash().
const DEPLOYED = "tests/deployed";
const DEPLOYED_HASH = "65b73b7f766ff9d8521434f259d2f12fbc54d2c41ca6e1592691febec6130250";

describe("deployed demo key", () => {
  test("hash recomputed from the committed key equals the on-chain vk_hash", () => {
    expect(vkHash(`${DEPLOYED}/vk.json`)).toBe(DEPLOYED_HASH);
  });

  test("README and testnet transcript state the same hash", async () => {
    expect(await Bun.file("README.md").text()).toContain(DEPLOYED_HASH);
    expect(await Bun.file("docs/testnet-transcript.md").text()).toContain(DEPLOYED_HASH);
  });

  test("the committed deployed proof verifies against the committed key", async () => {
    // snarkjs CLI (the repo's pinned devDependency), run out of process.
    const verify = (pubPath: string) =>
      spawnSync("node_modules/.bin/snarkjs", ["groth16", "verify", `${DEPLOYED}/vk.json`, pubPath, `${DEPLOYED}/proof.json`], { encoding: "utf8" });
    const ok = verify(`${DEPLOYED}/public.json`);
    expect(ok.status).toBe(0);
    expect(ok.stdout + ok.stderr).toContain("OK!");
    const pub = await Bun.file(`${DEPLOYED}/public.json`).json();
    pub[3] = "0";
    const tampered = join(mkdtempSync(join(tmpdir(), "dv-")), "public.json");
    writeFileSync(tampered, JSON.stringify(pub));
    expect(verify(tampered).status).not.toBe(0);
  }, 60_000);
});

describe("circuit manifest", () => {
  test("circuit sources and committed fixtures match tests/deployed/manifest.json", () => {
    expect(mismatches()).toEqual([]);
  });
});
