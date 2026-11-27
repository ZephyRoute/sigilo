// The day the circuit proves as `today_days`. The election contract requires it to lie in
// [ledger_day, ledger_day + 1], where ledger_day comes from the ledger close time, not from any client clock.
// A client clock that runs even one second behind the ledger across a UTC midnight would produce
// ledger_day - 1 and make every valid vote revert with TodayMismatch, so the day is read from the RPC.
import type { Deployment } from "./config";
import { server } from "./chain";
import { DAYS_1900_TO_UNIX_EPOCH, todayDays } from "./inputs";

const SECONDS_PER_DAY = 86_400;

export interface DayReading {
  /** Days since 1900-01-01, the unit of the circuit's `today_days`. */
  days: number;
  /** "ledger" when read from the latest ledger close time, "client" when the RPC could not be read. */
  source: "ledger" | "client";
  /** Ledger close time in unix seconds, present when source is "ledger". */
  closeTime?: number;
}

export interface DayDeps {
  /** Returns the latest ledger close time in unix seconds. Defaults to the RPC `getLatestLedger`. */
  closeTime?: (d: Deployment) => Promise<number>;
  /** Client clock, used only when the RPC fails. */
  now?: () => Date;
}

/** Day number of a ledger close time (unix seconds). Same arithmetic as `ledger_day` in the election contract. */
export const dayOfCloseTime = (unixSeconds: number) => Math.floor(unixSeconds / SECONDS_PER_DAY) + DAYS_1900_TO_UNIX_EPOCH;

const rpcCloseTime = async (d: Deployment) => Number((await server(d).getLatestLedger()).closeTime);

/**
 * Picks `ledger_day` exactly, the smallest value the contract accepts. Not `ledger_day + 1`: the circuit proves
 * `today_days < expiry`, so +1 would refuse a credential that is still valid today (expiry == ledger_day + 1) a day early.
 * Residual risk: a proof generated just before UTC midnight and submitted after it carries yesterday's day and is
 * refused; generating the proof again fixes it. Falls back to the client clock only when the RPC call fails.
 */
export async function currentDay(d: Deployment, deps: DayDeps = {}): Promise<DayReading> {
  try {
    const t = await (deps.closeTime ?? rpcCloseTime)(d);
    if (!Number.isFinite(t) || t <= 0) throw new Error(`implausible close time ${t}`);
    return { days: dayOfCloseTime(t), source: "ledger", closeTime: t };
  } catch {
    return { days: todayDays((deps.now ?? (() => new Date()))()), source: "client" };
  }
}
