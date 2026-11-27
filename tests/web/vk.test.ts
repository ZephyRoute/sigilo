import { describe, expect, test } from "bun:test";
import { vkHash, vkHashFromJson } from "../../scripts/vk.ts";

// Same vector as `vk_hash_matches_the_known_vector_computed_off_chain` in contracts/verifier/src/test.rs:
// the contract's vk_hash() for the fixture key is this SHA-256 (Soroban layout, see scripts/vk.ts).
const FIXTURE_VK = "tests/attack-matrix/fixtures/vk.json";
const FIXTURE_HASH = "768fd658c66a7d7dedbeec9ee92e2661efaffc43cab387fedd18b2dabc69ec62";

describe("vk hash", () => {
  test("equals the verifier's on-chain vk_hash for the fixture key", () => {
    expect(vkHash(FIXTURE_VK)).toBe(FIXTURE_HASH);
  });

  test("changes with any key component and with the IC length", async () => {
    const vk = await Bun.file(FIXTURE_VK).json();
    const base = vkHashFromJson(vk);
    expect(base).toBe(FIXTURE_HASH);
    expect(vkHashFromJson({ ...vk, IC: vk.IC.slice(0, -1) })).not.toBe(base);
    expect(vkHashFromJson({ ...vk, vk_alpha_1: vk.vk_alpha_1.map((x: string, i: number) => (i === 0 ? (BigInt(x) + 1n).toString() : x)) })).not.toBe(base);
    expect(vkHashFromJson({ ...vk, vk_delta_2: [...vk.vk_delta_2].reverse() })).not.toBe(base);
  });
});
