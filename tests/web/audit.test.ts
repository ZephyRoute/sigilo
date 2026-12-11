import { describe, expect, test } from "bun:test";
import { decodeEvent, runChecks, summarize, type AuditSnapshot, type VoteEvent } from "../../src/lib/audit.ts";
import { vkHashHex } from "../../src/lib/vk.ts";
import { parseRoute } from "../../src/lib/route.ts";
import { nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { vkHash } from "../../scripts/vk.ts";
import { collectEvents, cursorLedger } from "../../src/lib/eventPaging.ts";

const n = (i: number) => i.toString(16).padStart(64, "0");
const vote = (i: number, choice: number): VoteEvent => ({ nullifier: n(i), choice, ledger: 100 + i, txHash: `tx${i}` });
const REF = "53431539c70b990d94f2fe22a43b46d8d87241401b3fdfbff0f159f5aaabada9";
const ROOT = n(900);

function snap(over: Partial<AuditSnapshot> = {}): AuditSnapshot {
  const votes = [vote(1, 0), vote(2, 1), vote(3, 1)];
  return {
    electionId: 7n,
    choices: 2,
    verifier: "CVERIFIER",
    chainVkHash: REF,
    referenceVkHash: REF,
    tally: [1, 2],
    rootCount: 1,
    currentRoot: ROOT,
    roots: [ROOT],
    votes,
    rootEvents: [{ index: 0, root: ROOT, ledger: 90, txHash: "txroot" }],
    historyComplete: true,
    nullifierUsed: Object.fromEntries(votes.map((v) => [v.nullifier, true])),
    ...over,
  };
}
const status = (s: AuditSnapshot) => Object.fromEntries(runChecks(s).map((c) => [c.id, c.status]));

describe("audit checks", () => {
  test("a consistent election passes everything and carries ledger and tx evidence", () => {
    const checks = runChecks(snap());
    expect(summarize(checks)).toEqual({ pass: 7, fail: 0, unknown: 0 });
    const tally = checks.find((c) => c.id === "tally")!;
    expect(tally.evidence[0]).toMatchObject({ ledger: 101, txHash: "tx1" });
  });

  test("tally above the recorded votes, and a vote not in the tally, both fail", () => {
    expect(status(snap({ tally: [2, 2] })).tally).toBe("fail"); // fewer events than the tally with full history
    expect(status(snap({ tally: [2, 2] })).total).toBe("fail");
    expect(status(snap({ tally: [0, 2] })).tally).toBe("fail"); // an event exists that the tally does not count
  });

  test("tally mismatch is a fail when history is complete", () => {
    const s = snap({ tally: [1, 3] });
    expect(status(s).tally).toBe("fail");
    expect(status(s).total).toBe("fail");
  });

  test("a repeated nullifier fails with both transactions as evidence", () => {
    const votes = [vote(1, 0), vote(2, 1), { ...vote(3, 1), nullifier: n(2) }];
    const c = runChecks(snap({ votes, tally: [1, 2] })).find((x) => x.id === "unique")!;
    expect(c.status).toBe("fail");
    expect(c.evidence.map((e) => e.txHash)).toEqual(["tx2", "tx3"]);
  });

  test("partial history makes missing events not conclusive instead of failing", () => {
    const s = snap({ tally: [4, 2], votes: [vote(1, 0), vote(2, 1), vote(3, 1)], historyComplete: false, rootEvents: [] });
    const st = status(s);
    expect(st.tally).toBe("unknown");
    expect(st.total).toBe("unknown");
    expect(st.unique).toBe("pass");
  });

  test("an empty event list with a non-zero tally is not a vacuous pass", () => {
    const st = status(snap({ votes: [], historyComplete: false, nullifierUsed: {} }));
    expect([st.unique, st.used, st.range, st.tally, st.total]).toEqual(["unknown", "unknown", "unknown", "unknown", "unknown"]);
    expect(status(snap({ votes: [], tally: [0, 0], nullifierUsed: {} })).unique).toBe("pass");
  });

  test("events that could not be read are not conclusive", () => {
    const st = status(snap({ votes: null, rootEvents: null }));
    expect(st.tally).toBe("unknown");
    expect(st.unique).toBe("unknown");
    expect(st.roots).toBe("pass");
  });

  test("an event nullifier that storage does not mark used fails", () => {
    const s = snap();
    s.nullifierUsed[n(2)] = false;
    expect(status(s).used).toBe("fail");
    expect(status(snap({ nullifierUsed: {} })).used).toBe("unknown");
  });

  test("choice out of range fails", () => {
    expect(status(snap({ votes: [vote(1, 0), vote(2, 5), vote(3, 1)], tally: [1, 1] })).range).toBe("fail");
  });

  test("vk hash: equal passes, different fails with both values, unreadable is not conclusive", () => {
    expect(status(snap()).vk).toBe("pass");
    const diff = runChecks(snap({ chainVkHash: n(5) })).find((c) => c.id === "vk")!;
    expect(diff.status).toBe("fail");
    expect(diff.detail).toContain(n(5));
    expect(diff.detail).toContain(REF);
    expect(status(snap({ chainVkHash: null })).vk).toBe("unknown");
    expect(status(snap({ chainVkHash: REF.toUpperCase() })).vk).toBe("pass");
  });

  test("root history: empty, wrong current, duplicate and event mismatch fail", () => {
    expect(status(snap({ rootCount: 0, roots: [], currentRoot: null })).roots).toBe("fail");
    expect(status(snap({ currentRoot: n(1) })).roots).toBe("fail");
    expect(status(snap({ rootCount: 2, roots: [ROOT, ROOT], currentRoot: ROOT })).roots).toBe("fail");
    expect(status(snap({ rootEvents: [{ index: 0, root: n(77), ledger: 1, txHash: "t" }] })).roots).toBe("fail");
  });
});

describe("event decoding", () => {
  test("vote_cast as map or array, filtered by election id", () => {
    const nul = Uint8Array.from({ length: 32 }, (_, i) => i);
    const hex = Array.from(nul, (b) => b.toString(16).padStart(2, "0")).join("");
    expect(decodeEvent(["vote_cast", 7n], { nullifier: nul, choice: 1 }, 7n)).toEqual({ kind: "vote", vote: { nullifier: hex, choice: 1 } });
    expect(decodeEvent(["vote_cast", 7n], [nul, 0], 7n)).toEqual({ kind: "vote", vote: { nullifier: hex, choice: 0 } });
    expect(decodeEvent(["vote_cast", 8n], { nullifier: nul, choice: 1 }, 7n)).toBeNull();
    expect(decodeEvent(["other", 7n], {}, 7n)).toBeNull();
    expect(decodeEvent(["root_set", 7n], { index: 2, root: nul }, 7n)).toEqual({ kind: "root", root: { index: 2, root: hex } });
  });
});

describe("event decoding from XDR", () => {
  test("a contractevent-shaped ScVal (symbol topic, u64 topic, map data) decodes after scValToNative", () => {
    const nul = Uint8Array.from({ length: 32 }, (_, i) => 255 - i);
    const topics = [xdr.ScVal.scvSymbol("vote_cast"), nativeToScVal(7n, { type: "u64" })].map((t) => scValToNative(t));
    const data = scValToNative(
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("choice"), val: nativeToScVal(1, { type: "u32" }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("nullifier"), val: xdr.ScVal.scvBytes(Buffer.from(nul)) }),
      ]),
    );
    const d = decodeEvent(topics, data, 7n);
    expect(d?.kind).toBe("vote");
    if (d?.kind === "vote") expect(d.vote.choice).toBe(1);
  });
});

describe("shared vk hash module", () => {
  test("the browser hash equals the script hash for the deployed key and for the fixture key", async () => {
    for (const path of ["tests/deployed/vk.json", "tests/attack-matrix/fixtures/vk.json"]) {
      expect(await vkHashHex(await Bun.file(path).json())).toBe(vkHash(path));
    }
    expect(await vkHashHex(await Bun.file("tests/deployed/vk.json").json())).toBe(REF);
  });
});

describe("routing", () => {
  test("audit routes and section anchors", () => {
    expect(parseRoute("#audit")).toEqual({ view: "audit", contract: undefined });
    expect(parseRoute("#audit/CABC123")).toEqual({ view: "audit", contract: "CABC123" });
    for (const h of ["", "#vote", "#attacks", "#auditor", "#audit/lower"]) expect(parseRoute(h).view).toBe("voter");
  });
});

describe("event paging", () => {
  const toid = (ledger: number, idx = 0) => `${(BigInt(ledger) << 32n).toString().padStart(19, "0")}-${idx}`;

  test("reads the ledger out of a cursor", () => {
    expect(cursorLedger(toid(5956507))).toBe(5956507);
    expect(cursorLedger("0025106450372100095-4294967295")).toBe(5845550);
    expect(cursorLedger("garbage")).toBeNull();
  });

  test("keeps paging through empty windows until the cursor reaches the latest ledger (regression: real node answers short pages)", async () => {
    const latest = 50_000;
    // The node scans 10,000 ledgers per request; only one event exists, near the end.
    const calls: unknown[] = [];
    const fetchPage = async (req: { startLedger: number } | { cursor: string }) => {
      calls.push(req);
      const from = "startLedger" in req ? req.startLedger : cursorLedger(req.cursor)!;
      const to = Math.min(from + 10_000, latest);
      return { events: from <= 45_000 && 45_000 < to ? ["vote"] : [], cursor: toid(to), latestLedger: latest };
    };
    expect(await collectEvents(fetchPage, 1_000)).toEqual(["vote"]);
    expect(calls.length).toBeGreaterThan(4);
  });

  test("stops when the cursor does not move and the page is empty", async () => {
    const fetchPage = async () => ({ events: [] as string[], cursor: toid(10), latestLedger: 99 });
    expect(await collectEvents(fetchPage, 1)).toEqual([]);
  });

  test("keeps the events of the last page it fetched", async () => {
    const fetchPage = async (req: { startLedger: number } | { cursor: string }) =>
      "startLedger" in req ? { events: ["a"], cursor: toid(10), latestLedger: 20 } : { events: ["b"], cursor: toid(20), latestLedger: 20 };
    expect(await collectEvents(fetchPage, 1)).toEqual(["a", "b"]);
  });

  test("hitting the page cap is an error, never a silently shorter history", async () => {
    let at = 0;
    const fetchPage = async () => ({ events: ["vote"], cursor: toid((at += 10)), latestLedger: 1_000 });
    await expect(collectEvents(fetchPage, 1, 3)).rejects.toThrow(/longer than 3 pages/);
  });
});

describe("RPC failures are unknown, not fail", () => {
  test("a failed root_at read makes the root check unknown", () => {
    const roots = runChecks(snap({ roots: [null], rootReadFailures: 1 })).find((c) => c.id === "roots")!;
    expect(roots.status).toBe("unknown");
  });
});
