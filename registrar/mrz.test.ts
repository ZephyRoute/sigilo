import { describe, expect, test } from "bun:test";
import { buildTd3, checkDigit, inferBirth, MrzError, NATIONALITY_NUMERIC, parseTd3 } from "./mrz.ts";
import { daysSince1900 } from "./credential.ts";

const TODAY = new Date(Date.UTC(2026, 10, 27));
const ok = () => buildTd3({ issuing: "BRA", documentNumber: "FX123456", nationality: "BRA", birth: "900517", expiry: "320101", sex: "F" });
const rejects = (m: [string, string], re: RegExp, today = TODAY) => expect(() => parseTd3(m, today)).toThrow(re);
const setChar = (s: string, i: number, c: string) => s.slice(0, i) + c + s.slice(i + 1);

describe("check digit", () => {
  test("ICAO 9303 specimen fields (fictional state UTO)", () => {
    expect(checkDigit("L898902C3")).toBe(6);
    expect(checkDigit("740812")).toBe(2);
    expect(checkDigit("120415")).toBe(9);
    expect(checkDigit("ZE184226B<<<<<")).toBe(1);
    expect(checkDigit("L898902C36" + "7408122" + "1204159" + "ZE184226B<<<<<1")).toBe(0);
  });
  test("weights 7,3,1 and filler is zero", () => {
    expect(checkDigit("<<<")).toBe(0);
    expect(checkDigit("A")).toBe(10 * 7 % 10);
    expect(checkDigit("111")).toBe((7 + 3 + 1) % 10);
  });
});

describe("valid TD3", () => {
  test("fields, numeric nationality and day counts", () => {
    const p = parseTd3(ok(), TODAY);
    expect(p.documentNumber).toBe("FX123456");
    expect(p.issuingState).toBe("BRA");
    expect(p.nationality).toBe(76n);
    expect(p.birth).toEqual({ y: 1990, m: 5, d: 17 });
    expect(p.expiry).toEqual({ y: 2032, m: 1, d: 1 });
    expect(p.birthDays).toBe(daysSince1900(1990, 5, 17));
    expect(p.expiryDays).toBe(daysSince1900(2032, 1, 1));
    expect(daysSince1900(1900, 1, 1)).toBe(0n);
    expect(daysSince1900(1900, 1, 2)).toBe(1n);
  });
  test("accepts a newline separated string and a trailing newline", () => {
    expect(parseTd3(ok().join("\n") + "\n", TODAY).documentNumber).toBe("FX123456");
  });
  test("mapping covers several states and fits in 16 bits", () => {
    for (const [code, n] of [["BRA", 76n], ["ARG", 32n], ["USA", 840n], ["PRT", 620n], ["D<<", 276n]] as const) {
      expect(NATIONALITY_NUMERIC[code]).toBe(n);
    }
    for (const n of Object.values(NATIONALITY_NUMERIC)) expect(n < 2n ** 16n).toBe(true);
    const p = parseTd3(buildTd3({ issuing: "ARG", documentNumber: "AB1234567", nationality: "ARG", birth: "850101", expiry: "300101" }), TODAY);
    expect(p.nationality).toBe(32n);
  });
  test("issuing state and nationality may differ", () => {
    const p = parseTd3(buildTd3({ issuing: "PRT", documentNumber: "P1234567", nationality: "BRA", birth: "850101", expiry: "300101" }), TODAY);
    expect(p.issuingState).toBe("PRT");
    expect(p.nationality).toBe(76n);
  });
  test("filler: short document number and non-empty optional data", () => {
    const p = parseTd3(buildTd3({ issuing: "BRA", documentNumber: "AB12", nationality: "BRA", birth: "900517", expiry: "320101", optional: "SYNTH123" }), TODAY);
    expect(p.documentNumber).toBe("AB12");
  });
  test("optional data check digit may be 0 when the field is all filler", () => {
    const [l1, l2] = ok();
    // 42 is '<' for an empty field; '0' is the digit of an all-filler field and must also verify
    const body = setChar(l2, 42, "0").slice(0, 43);
    const composite = body.slice(0, 10) + body.slice(13, 20) + body.slice(21, 43);
    expect(parseTd3([l1, body + checkDigit(composite)], TODAY).documentNumber).toBe("FX123456");
  });
});

describe("century inference", () => {
  const t = { y: 2026, m: 11, d: 27 };
  test("birth: latest century not in the future", () => {
    expect(inferBirth(10, 1, 1, t).y).toBe(2010);
    expect(inferBirth(26, 11, 27, t).y).toBe(2026); // today
    expect(inferBirth(26, 11, 28, t).y).toBe(1926); // tomorrow in 2026 would be future
    expect(inferBirth(99, 12, 31, t).y).toBe(1999);
    expect(inferBirth(30, 6, 1, t).y).toBe(1930);
  });
  test("birth: Feb 29 only in leap centuries years", () => {
    expect(inferBirth(0, 2, 29, t).y).toBe(2000);
    expect(() => inferBirth(26, 2, 29, t)).toThrow(MrzError); // neither 2026 nor 1926 is leap
  });
  test("expiry is read as 20YY and must follow the birth date", () => {
    const m = buildTd3({ issuing: "BRA", documentNumber: "AB123456", nationality: "BRA", birth: "990101", expiry: "050101" });
    const early = new Date(Date.UTC(2003, 0, 1));
    expect(parseTd3(m, early).birth.y).toBe(1999);
    expect(parseTd3(m, early).expiry.y).toBe(2005);
  });
  test("expiry before birth is rejected", () => {
    // born 2010, expiry YY 05 -> 2005 < 2010
    rejects(buildTd3({ issuing: "BRA", documentNumber: "AB123456", nationality: "BRA", birth: "100101", expiry: "050101" }), /expiry is not after birth/);
  });
  test("expiry too far ahead is rejected", () => {
    rejects(buildTd3({ issuing: "BRA", documentNumber: "AB123456", nationality: "BRA", birth: "900101", expiry: "990101" }), /too far/);
  });
  test("an expired document still parses (refusal is the registrar's job)", () => {
    const p = parseTd3(buildTd3({ issuing: "BRA", documentNumber: "AB123456", nationality: "BRA", birth: "900101", expiry: "200101" }), TODAY);
    expect(p.expiry.y).toBe(2020);
  });
});

describe("invalid TD3", () => {
  test("bad check digit in each field", () => {
    const [l1, l2] = ok();
    const bump = (i: number) => setChar(l2, i, String((Number(l2[i]) + 1) % 10));
    rejects([l1, bump(9)], /document number check/);
    rejects([l1, bump(19)], /date of birth check/);
    rejects([l1, bump(27)], /expiry date check/);
    rejects([l1, bump(43)], /composite/);
  });
  test("bad optional data check digit", () => {
    const m = buildTd3({ issuing: "BRA", documentNumber: "AB123456", nationality: "BRA", birth: "900517", expiry: "320101", optional: "ABC" });
    const bad = setChar(m[1], 42, String((Number(m[1][42]) + 1) % 10));
    rejects([m[0], bad], /optional data/);
  });
  test("a tampered field with a stale check digit fails", () => {
    const [l1, l2] = ok();
    rejects([l1, setChar(l2, 0, "G")], /check digit/);
    rejects([l1, setChar(l2, 15, "9")], /check digit/);
  });
  test("bad length and line count", () => {
    const [l1, l2] = ok();
    rejects([l1.slice(1), l2], /44/);
    rejects([l1, l2 + "<"], /44/);
    rejects([l1, ""], /44/);
    expect(() => parseTd3(l1, TODAY)).toThrow(/2 lines/);
    expect(() => parseTd3(`${l1}\n${l2}\n${l2}`, TODAY)).toThrow(/2 lines/);
  });
  test("bad characters", () => {
    const [l1, l2] = ok();
    rejects([l1, setChar(l2, 3, "a")], /only A-Z/);
    rejects([l1, setChar(l2, 3, " ")], /only A-Z/);
    rejects([setChar(l1, 10, "-"), l2], /only A-Z/);
    rejects([l1, setChar(l2, 3, "É")], /only A-Z/);
  });
  test("not a passport, bad type, bad issuing state", () => {
    const [l1, l2] = ok();
    rejects([setChar(l1, 0, "I"), l2], /passport/);
    rejects([setChar(l1, 1, "7"), l2], /document type/);
    rejects([setChar(l1, 2, "<"), l2], /issuing state/);
    rejects([setChar(l1, 3, "1"), l2], /issuing state|only/);
  });
  test("letters where digits belong", () => {
    const m = buildTd3({ issuing: "BRA", documentNumber: "AB123456", nationality: "BRA", birth: "9A0517", expiry: "320101" });
    rejects(m, /must be digits/);
  });
  test("document number filler: all filler or interior filler", () => {
    rejects(buildTd3({ issuing: "BRA", documentNumber: "", nationality: "BRA", birth: "900517", expiry: "320101" }), /filler/);
    rejects(buildTd3({ issuing: "BRA", documentNumber: "AB<CD1234", nationality: "BRA", birth: "900517", expiry: "320101" }), /filler/);
  });
  test("unsupported nationality, including the ICAO test state", () => {
    rejects(buildTd3({ issuing: "BRA", documentNumber: "AB123456", nationality: "UTO", birth: "900517", expiry: "320101" }), /unsupported nationality/);
    rejects(buildTd3({ issuing: "BRA", documentNumber: "AB123456", nationality: "<<<", birth: "900517", expiry: "320101" }), /unsupported nationality/);
  });
  test("bad sex character", () => {
    rejects(buildTd3({ issuing: "BRA", documentNumber: "AB123456", nationality: "BRA", birth: "900517", expiry: "320101", sex: "X" }), /sex/);
  });
  test("impossible dates", () => {
    const mk = (birth: string, expiry = "320101") => buildTd3({ issuing: "BRA", documentNumber: "AB123456", nationality: "BRA", birth, expiry });
    rejects(mk("901301"), /past date/); // month 13
    rejects(mk("900001"), /past date/); // month 0
    rejects(mk("900532"), /past date/); // day 32
    rejects(mk("900500"), /past date/); // day 0
    rejects(mk("900231"), /past date/); // Feb 31
    rejects(mk("910229"), /past date/); // 1991 and 2091 are not leap
    rejects(mk("900517", "321301"), /impossible expiry/);
    rejects(mk("900517", "310229"), /impossible expiry/); // 2031 not leap
    rejects(mk("900517", "320100"), /impossible expiry/);
  });
  test("birth in the future relative to a past 'today'", () => {
    // YY 99 in 1995 can only be 1899: not representable, rejected
    rejects(ok(), /past date|expiry/, new Date(Date.UTC(1985, 0, 1)));
  });
});
