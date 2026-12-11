// Reads everything the auditor page needs from chain data only: contract views and contract events, no wallet.
import { nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import type { Deployment } from "./config";
import { read, readParams, server } from "./chain";
import { decodeEvent, type AuditSnapshot, type RootEvent, type VoteEvent } from "./audit";
import { collectEvents } from "./eventPaging";
import { vkHashHex, type SnarkjsVk } from "./vk";
import deployedVk from "../../tests/deployed/vk.json";

const hex = (v: unknown) => (v ? Array.from(v as Uint8Array, (x) => x.toString(16).padStart(2, "0")).join("") : null);
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
const bytes = (h: string) => nativeToScVal(Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16)), { type: "bytes" });

/** SHA-256 of the committed deployed-demo key, in the verifier's byte layout, computed in the browser. */
export const referenceVkHash = () => vkHashHex(deployedVk as unknown as SnarkjsVk);

const NULLIFIER_QUERY_CAP = 200;
/** Parallel simulations against the public RPC node; a larger burst gets rate limited. */
const READ_CONCURRENCY = 6;

/** Runs `work` over `items` with at most `limit` calls in flight. */
async function pool<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  const lane = async () => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}
const EVENT_PAGE = 200;

async function readEvents(d: Deployment, electionId: bigint) {
  const srv = server(d);
  const health = await srv.getHealth();
  const filters = [{ type: "contract" as const, contractIds: [d.election] }];
  const votes: VoteEvent[] = [];
  const roots: RootEvent[] = [];
  const pages = await collectEvents(
    async (req) => {
      const r = await srv.getEvents({ ...req, filters, limit: EVENT_PAGE });
      return { events: r.events, cursor: r.cursor, latestLedger: r.latestLedger };
    },
    health.oldestLedger,
  );
  for (const e of pages) {
    // Recent RPC versions no longer send `inSuccessfulContractCall` (they only return events of successful calls);
    // older ones send it. Skip only an explicit false.
    if ((e as { inSuccessfulContractCall?: boolean }).inSuccessfulContractCall === false) continue;
    const decoded = decodeEvent(e.topic.map((t) => scValToNative(t)), scValToNative(e.value), electionId);
    if (!decoded) continue;
    const where = { ledger: e.ledger, txHash: e.txHash };
    if (decoded.kind === "vote") votes.push({ ...decoded.vote, ...where });
    else roots.push({ ...decoded.root, ...where });
  }
  return { votes, roots, oldestLedger: health.oldestLedger, latestLedger: health.latestLedger };
}

export interface AuditLoad {
  snapshot: AuditSnapshot;
  ledgers: { oldest: number | null; latest: number | null };
  eventsError?: string;
}

export async function loadAuditSnapshot(d: Deployment): Promise<AuditLoad> {
  const params = await readParams(d);
  const rootCount = Number(await read<number>(d, "root_count"));
  const [tally, roots, current, chainVk] = await Promise.all([
    Promise.all(Array.from({ length: params.choices }, async (_, c) => Number(await read<number>(d, "tally", [u32(c)])))),
    Promise.all(Array.from({ length: rootCount }, async (_, i) => read<unknown>(d, "root_at", [u32(i)]).then(hex, () => undefined))),
    read<unknown>(d, "current_root").catch(() => null),
    read<unknown>(d, "vk_hash", [], params.verifier).catch(() => null),
  ]);

  let votes: VoteEvent[] | null = null;
  let rootEvents: RootEvent[] | null = null;
  let eventsError: string | undefined;
  let ledgers = { oldest: null as number | null, latest: null as number | null };
  try {
    const r = await readEvents(d, params.election_id);
    votes = r.votes;
    rootEvents = r.roots;
    ledgers = { oldest: r.oldestLedger, latest: r.latestLedger };
  } catch (e) {
    eventsError = e instanceof Error ? e.message : String(e);
  }

  // A failed read leaves the nullifier out of the map, so the check reports it as not queried (unknown), never as unused.
  const nullifierUsed: Record<string, boolean> = {};
  if (votes) {
    await pool(votes.slice(0, NULLIFIER_QUERY_CAP), READ_CONCURRENCY, async (v) => {
      const used = await read<boolean>(d, "nullifier_used", [bytes(v.nullifier)]).catch(() => undefined);
      if (used !== undefined) nullifierUsed[v.nullifier] = Boolean(used);
    });
  }

  return {
    ledgers,
    eventsError,
    snapshot: {
      electionId: params.election_id,
      choices: params.choices,
      verifier: params.verifier,
      chainVkHash: hex(chainVk),
      referenceVkHash: await referenceVkHash(),
      tally,
      rootCount,
      currentRoot: hex(current),
      // `undefined` marks a root_at read that failed on the RPC side; null is a root the contract does not hold.
      roots: roots.map((r) => r ?? null),
      rootReadFailures: roots.filter((r) => r === undefined).length,
      votes,
      rootEvents,
      // The first root_set of an election is emitted before the window opens; seeing index 0 means the node's history reaches it.
      historyComplete: rootCount === 0 || Boolean(rootEvents?.some((e) => e.index === 0)),
      nullifierUsed,
    },
  };
}

