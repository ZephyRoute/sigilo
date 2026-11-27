// ICAO Doc 9303 part 4 (TD3, passport): two lines of 44 characters.
// SYNTHETIC DATA ONLY. This parses text that someone already extracted; it does not read a chip,
// does not verify a SOD and cannot tell a genuine document from a well-formed forgery.
import { daysSince1900 } from "./credential.ts";

/**
 * ISO 3166-1 alpha-3 to the numeric code the circuit uses as `nationality` (< 2^16).
 * Only these codes are accepted; anything else is rejected rather than guessed. The German MRZ
 * code is the single letter "D" (padded as "D<<"), mapped to 276. Add rows from ISO 3166-1 as needed.
 */
export const NATIONALITY_NUMERIC: Readonly<Record<string, bigint>> = {
  ARG: 32n,
  BRA: 76n,
  CAN: 124n,
  CHL: 152n,
  COL: 170n,
  ESP: 724n,
  FRA: 250n,
  GBR: 826n,
  ITA: 380n,
  JPN: 392n,
  MEX: 484n,
  PER: 604n,
  PRT: 620n,
  PRY: 600n,
  URY: 858n,
  USA: 840n,
  "D<<": 276n,
};

export class MrzError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MrzError";
  }
}

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

export interface ParsedMrz {
  /** Document number with trailing filler removed. */
  documentNumber: string;
  /** Issuing state exactly as printed in line 1 (3 chars). */
  issuingState: string;
  /** Nationality exactly as printed in line 2. */
  nationalityCode: string;
  /** ISO 3166-1 numeric, the value placed in the leaf. */
  nationality: bigint;
  birth: Ymd;
  expiry: Ymd;
  /** Days since 1900-01-01, as the circuit expects. */
  birthDays: bigint;
  expiryDays: bigint;
}

const CHARSET = /^[A-Z0-9<]+$/;

const charValue = (c: string): number => {
  if (c >= "0" && c <= "9") return c.charCodeAt(0) - 48;
  if (c >= "A" && c <= "Z") return c.charCodeAt(0) - 55; // A=10 .. Z=35
  if (c === "<") return 0;
  throw new MrzError(`invalid character ${JSON.stringify(c)}`);
};

/** ICAO 9303 check digit: weights 7,3,1 repeating, sum mod 10. */
export function checkDigit(field: string): number {
  const w = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < field.length; i++) sum += charValue(field[i]) * w[i % 3];
  return sum % 10;
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const DIM = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function validDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= (m === 2 && isLeap(y) ? 29 : DIM[m - 1]);
}

const cmp = (a: Ymd, b: Ymd) => a.y - b.y || a.m - b.m || a.d - b.d;
const addYears = (a: Ymd, n: number): Ymd => ({ y: a.y + n, m: a.m, d: a.m === 2 && a.d === 29 && !isLeap(a.y + n) ? 28 : a.d });

/** Longest plausible validity window of a passport past `today`, used to bound the expiry. */
export const MAX_EXPIRY_YEARS_AHEAD = 20;

/**
 * Century inference for two-digit years (the MRZ has no century).
 *  - Date of birth: the latest century that does not put the birth after `today`
 *    (YY 30 read in 2026 is 1930, YY 10 is 2010). A holder over 100 years old would be misread
 *    as young; that case is not supported.
 *  - Expiry: always 20YY. ICAO machine readable passports expire in the 2000s, and an expired
 *    document is refused at issuance anyway. The result must be after the birth date and at most
 *    MAX_EXPIRY_YEARS_AHEAD years after `today`; otherwise the document is rejected as implausible.
 */
export function inferBirth(yy: number, m: number, d: number, today: Ymd): Ymd {
  const cur = Math.floor(today.y / 100) * 100;
  for (const base of [cur, cur - 100]) {
    if (base < 1900) continue; // the circuit's epoch is 1900-01-01
    if (validDate(base + yy, m, d) && cmp({ y: base + yy, m, d }, today) <= 0) return { y: base + yy, m, d };
  }
  throw new MrzError("date of birth is not a valid past date");
}

const ymd = (dt: Date): Ymd => ({ y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() });

function digits(s: string, what: string): number {
  if (!/^[0-9]+$/.test(s)) throw new MrzError(`${what} must be digits`);
  return Number(s);
}

function verify(field: string, check: string, what: string, filler = false) {
  if (filler && check === "<") {
    if (!/^<*$/.test(field)) throw new MrzError(`${what} check digit missing`);
    return;
  }
  if (!/^[0-9]$/.test(check)) throw new MrzError(`${what} check digit must be a digit`);
  if (checkDigit(field) !== Number(check)) throw new MrzError(`${what} check digit mismatch`);
}

/**
 * Parse and validate a TD3 MRZ. `mrz` is either "line1\nline2" or a two element array.
 * `today` fixes century inference and is injected so tests are deterministic.
 * Names are intentionally not returned: the registrar needs no personal name.
 */
export function parseTd3(mrz: string | [string, string], today: Date): ParsedMrz {
  const lines = typeof mrz === "string" ? mrz.replace(/\r/g, "").replace(/\n$/, "").split("\n") : mrz;
  if (lines.length !== 2) throw new MrzError("TD3 needs exactly 2 lines");
  const [l1, l2] = lines;
  if (l1.length !== 44 || l2.length !== 44) throw new MrzError("each TD3 line must be 44 characters");
  if (!CHARSET.test(l1) || !CHARSET.test(l2)) throw new MrzError("only A-Z, 0-9 and < are allowed");
  if (l1[0] !== "P") throw new MrzError("not a passport (line 1 must start with P)");
  if (!/[A-Z<]/.test(l1[1])) throw new MrzError("invalid document type character");
  const issuingState = l1.slice(2, 5);
  if (!/^[A-Z][A-Z<]{2}$/.test(issuingState)) throw new MrzError("invalid issuing state");

  const docField = l2.slice(0, 9);
  verify(docField, l2[9], "document number");
  const documentNumber = docField.replace(/<+$/, "");
  if (documentNumber === "" || documentNumber.includes("<")) throw new MrzError("invalid document number filler");

  const nationalityCode = l2.slice(10, 13);
  const nationality = NATIONALITY_NUMERIC[nationalityCode];
  if (nationality === undefined) throw new MrzError(`unsupported nationality code ${nationalityCode}`);

  const dobField = l2.slice(13, 19);
  verify(dobField, l2[19], "date of birth");
  if (!/^[MF<]$/.test(l2[20])) throw new MrzError("invalid sex character");
  const expField = l2.slice(21, 27);
  verify(expField, l2[27], "expiry date");
  verify(l2.slice(28, 42), l2[42], "optional data", true);
  verify(l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 43), l2[43], "composite");

  const t = ymd(today);
  const birth = inferBirth(digits(dobField.slice(0, 2), "birth year"), digits(dobField.slice(2, 4), "birth month"), digits(dobField.slice(4), "birth day"), t);
  const ey = 2000 + digits(expField.slice(0, 2), "expiry year");
  const em = digits(expField.slice(2, 4), "expiry month");
  const ed = digits(expField.slice(4), "expiry day");
  if (!validDate(ey, em, ed)) throw new MrzError("impossible expiry date");
  const expiry = { y: ey, m: em, d: ed };
  if (cmp(expiry, birth) <= 0) throw new MrzError("expiry is not after birth");
  if (cmp(expiry, addYears(t, MAX_EXPIRY_YEARS_AHEAD)) > 0) throw new MrzError("expiry too far in the future");

  return {
    documentNumber,
    issuingState,
    nationalityCode,
    nationality,
    birth,
    expiry,
    birthDays: daysSince1900(birth.y, birth.m, birth.d),
    expiryDays: daysSince1900(expiry.y, expiry.m, expiry.d),
  };
}

/** Test helper: build a TD3 MRZ with correct check digits from fictional fields. */
export function buildTd3(f: {
  issuing: string;
  documentNumber: string;
  nationality: string;
  birth: string; // YYMMDD
  expiry: string; // YYMMDD
  sex?: string;
  optional?: string;
}): [string, string] {
  const pad = (s: string, n: number) => s.padEnd(n, "<");
  const l1 = pad(`P<${f.issuing}TESTER<<SYNTHETIC`, 44);
  const doc = pad(f.documentNumber, 9);
  const opt = pad(f.optional ?? "", 14);
  const optCheck = /^<*$/.test(opt) ? "<" : String(checkDigit(opt));
  const body =
    doc + checkDigit(doc) + f.nationality + f.birth + checkDigit(f.birth) + (f.sex ?? "<") + f.expiry + checkDigit(f.expiry) + opt + optCheck;
  const composite = body.slice(0, 10) + body.slice(13, 20) + body.slice(21, 43);
  return [l1, body + checkDigit(composite)];
}
