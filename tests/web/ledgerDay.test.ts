import { describe, expect, test } from "bun:test";
import { currentDay, dayOfCloseTime } from "../../src/lib/ledgerDay.ts";
import { todayDays } from "../../src/lib/inputs.ts";
import { runAttack } from "../../src/lib/attacks.ts";
import type { Deployment } from "../../src/lib/config.ts";

const dep = { election: "C", verifier: "C", rpcUrl: "http://rpc.invalid", networkPassphrase: "x", explorerBase: "" } as Deployment;
const MIDNIGHT = Date.UTC(2026, 10, 28) / 1000; // 2026-11-28T00:00:00Z

describe("ledger day", () => {
  test("uses the ledger close time, not the client clock", async () => {
    const r = await currentDay(dep, { closeTime: async () => MIDNIGHT + 5, now: () => new Date("2020-01-01T00:00:00Z") });
    expect(r.source).toBe("ledger");
    expect(r.days).toBe(dayOfCloseTime(MIDNIGHT));
  });

  test("day boundary: client 1 s behind the ledger still yields the ledger day", async () => {
    // Ledger is 1 s past midnight, the client clock 1 s before it.
    const clientNow = new Date((MIDNIGHT - 1) * 1000);
    const ledgerTime = MIDNIGHT; // ledger_day = D + 1
    expect(todayDays(clientNow)).toBe(dayOfCloseTime(ledgerTime) - 1); // the old behaviour would be refused (today < ledger_day)
    const r = await currentDay(dep, { closeTime: async () => ledgerTime, now: () => clientNow });
    expect(r.days).toBe(dayOfCloseTime(ledgerTime));
    expect(r.days).toBeGreaterThanOrEqual(dayOfCloseTime(ledgerTime)); // contract: today >= ledger_day
    expect(r.days - dayOfCloseTime(ledgerTime)).toBeLessThanOrEqual(1);
  });

  test("last second of the day stays on that day", async () => {
    const r = await currentDay(dep, { closeTime: async () => MIDNIGHT - 1 });
    expect(r.days).toBe(dayOfCloseTime(MIDNIGHT) - 1);
  });

  test("falls back to the client clock only when the RPC fails", async () => {
    const now = new Date("2026-11-27T12:00:00Z");
    for (const closeTime of [async () => { throw new Error("rpc down"); }, async () => NaN, async () => 0]) {
      const r = await currentDay(dep, { closeTime, now: () => now });
      expect(r).toEqual({ days: todayDays(now), source: "client" });
    }
  });

  test("matches the contract arithmetic", () => {
    expect(dayOfCloseTime(0)).toBe(25567);
    expect(dayOfCloseTime(86_399)).toBe(25567);
    expect(dayOfCloseTime(86_400)).toBe(25568);
  });
});

describe("attack panel day source", () => {
  test("proofs for attacks are built with the supplied day", async () => {
    let seen: Record<string, unknown> | undefined;
    const params = { registrar: "", verifier: "", election_id: 7n, opens_at: 0n, closes_at: 0n, required_nationality: 76, min_birth_cutoff_days: 39776, choices: 2 };
    await runAttack("underage", {
      dep,
      params,
      today: 46000,
      prove: async (input) => { seen = input; throw new Error("stop"); },
    }).catch(() => {});
    expect(seen?.today_days).toBe("46000");
  });
});
