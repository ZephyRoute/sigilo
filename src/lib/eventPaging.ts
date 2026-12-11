// Paging over RPC `getEvents`. The node scans a bounded ledger range per request (about 10,000 ledgers on the public
// testnet node) and returns an EMPTY or short page with an advanced cursor when that range holds few matching events.
// A short page therefore does not mean "end of history": paging stops only when the cursor reaches the latest ledger
// or stops moving.

export interface EventPage<E> {
  events: E[];
  cursor: string;
  /** Latest ledger known to the node when it answered. */
  latestLedger: number;
}

/** Ledger encoded in an RPC event cursor (`<toid>-<event index>`: the TOID holds the ledger in its high 32 bits). */
export function cursorLedger(cursor: string): number | null {
  const head = /^(\d{1,20})(?:-\d+)?$/.exec(cursor)?.[1];
  if (!head) return null;
  return Number(BigInt(head) >> 32n);
}

export async function collectEvents<E>(
  fetchPage: (req: { startLedger: number } | { cursor: string }) => Promise<EventPage<E>>,
  startLedger: number,
  maxPages = 2000,
): Promise<E[]> {
  const all: E[] = [];
  let page = await fetchPage({ startLedger });
  all.push(...page.events);
  for (let fetched = 1; ; fetched++) {
    const at = cursorLedger(page.cursor);
    if (at === null || at >= page.latestLedger) return all;
    // Stopping here would return a history that silently misses its newest events; callers report "unknown" instead.
    if (fetched >= maxPages) throw new Error(`event history is longer than ${maxPages} pages; stopped at ledger ${at}`);
    const next = await fetchPage({ cursor: page.cursor });
    if (next.cursor === page.cursor && next.events.length === 0) return all;
    all.push(...next.events);
    page = next;
  }
}
