import { describe, expect, it } from "vitest";
import { archivedWala, computeBill, dayConfirmBlock, isPausedOn, pausedWala, resumedWala, restoredWala } from "../src/domain/bill";
import { periodEnd, periodLabel, periodOf, periodStart } from "../src/domain/dates";
import { emptyState } from "../src/domain/seed";
import { validateState } from "../src/domain/validate";
import { mergeStates } from "../src/domain/merge";
import { milao } from "../src/domain/milao";
import { billText } from "../src/domain/share";
import { createPinRecord, makeRecoveryCode, parsePinRecord, verifyPin, verifyRecoveryCode } from "../src/domain/pin";
import { decryptBackupText, encryptBackupText, isEncryptedBackupText } from "../src/domain/backupCrypto";
import type { AppState, Wala } from "../src/domain/types";

const wala = (patch: Partial<Wala> = {}): Wala => ({
  id: "w1",
  preset: "doodh",
  name: "Doodh wala",
  rateType: "perUnit",
  unitLabel: "litre",
  rateHistory: [{ from: "2026-11-01", ratePaisa: 22000 }],
  defaultQtyMilli: 2000,
  qtyStepMilli: 500,
  schedule: [0, 1, 2, 3, 4, 5, 6],
  scheduleHistory: [],
  startDate: "2026-11-01",
  sentMonths: [],
  sortOrder: 1,
  ...patch
});
const state = (patch: Partial<AppState> = {}): AppState => ({
  ...emptyState(),
  onboarded: true,
  walay: [wala()],
  entries: [],
  money: [],
  ...patch
});
const aaya = (date: string, ratePaisa = 22000) => ({ walaId: "w1", date, status: "aaya" as const, qtyMilli: 2000, ratePaisa });

describe("flexible month start", () => {
  it("period helpers keep calendar month at day 1 and cross the year at day 10", () => {
    expect(periodStart("2026-12", 1)).toBe("2026-12-01");
    expect(periodEnd("2026-12", 1)).toBe("2026-12-31");
    expect(periodStart("2026-12", 10)).toBe("2026-12-10");
    expect(periodEnd("2026-12", 10)).toBe("2027-01-09");
    expect(periodOf("2027-01-09", 10)).toBe("2026-12");
    expect(periodOf("2027-01-10", 10)).toBe("2027-01");
    expect(periodEnd("2027-02", 28)).toBe("2027-03-27");
    expect(periodLabel("2026-12", 10, "en")).toContain("10 December 2026");
  });

  it("entries and money bucket by period, pichla carries across the boundary", () => {
    const s = state({
      billingStartDay: 10,
      entries: [aaya("2026-12-09"), aaya("2026-12-10"), aaya("2027-01-09"), aaya("2027-01-10")],
      money: [{ id: "m1", walaId: "w1", date: "2026-12-15", appliesToMonth: "2026-12", kind: "payment", amountPaisa: 10000 }]
    });
    const dec = computeBill(s, "w1", "2026-12", "2027-01-10")!;
    expect(dec.periodStart).toBe("2026-12-10");
    expect(dec.periodEnd).toBe("2027-01-09");
    expect(dec.chargesPaisa).toBe(88000); // 10 Dec + 9 Jan only
    expect(dec.diyePaisa).toBe(10000);
    expect(dec.pichlaBaqiPaisa).toBe(44000); // 9 Dec belongs to November period
    const jan = computeBill(s, "w1", "2027-01", "2027-01-10")!;
    expect(jan.chargesPaisa).toBe(44000);
    expect(jan.pichlaBaqiPaisa).toBe(44000 + 88000 - 10000);
    expect(billText(s.walay[0]!, dec, "en", false, "2027-01-10")).toContain("10 December 2026");
  });

  it("fixed charge uses period rate and validates start day roundtrip", () => {
    const s = state({
      billingStartDay: 15,
      walay: [
        wala({
          preset: "cable",
          name: "Cable wala",
          rateType: "fixed",
          unitLabel: "mahina",
          schedule: [],
          rateHistory: [
            { from: "2026-11-01", ratePaisa: 150000 },
            { from: "2026-12-20", ratePaisa: 180000 }
          ]
        })
      ]
    });
    expect(computeBill(s, "w1", "2026-12", "2027-01-14")?.fixedPaisa).toBe(150000);
    expect(computeBill(s, "w1", "2027-01", "2027-01-15")?.fixedPaisa).toBe(180000);
    const roundtrip = validateState(JSON.parse(JSON.stringify(s)), "2027-01-15");
    expect(roundtrip.ok && roundtrip.state.billingStartDay).toBe(15);
    expect(validateState({ ...s, billingStartDay: 29 }).ok).toBe(false);
  });
});

describe("pause and resume", () => {
  it("paused daily days are separate from nagha and khali and charge nothing", () => {
    const paused = pausedWala(wala(), "2026-12-03");
    const resumed = resumedWala(paused, "2026-12-06");
    expect(resumed.pauses).toEqual([{ from: "2026-12-03", to: "2026-12-05" }]);
    const s = state({
      walay: [resumed],
      entries: [aaya("2026-12-01"), { walaId: "w1", date: "2026-12-02", status: "nagha" }, aaya("2026-12-04"), aaya("2026-12-06")]
    });
    const bill = computeBill(s, "w1", "2026-12", "2026-12-07")!;
    expect(bill.aayaDays).toBe(3); // confirmed aaya wins over pause
    expect(bill.naghaDays).toBe(1);
    expect(bill.pausedDays).toBe(2);
    expect(bill.khaliDays).toBe(0);
    expect(bill.aayaDays + bill.naghaDays + bill.khaliDays + bill.pausedDays + bill.pendingDays).toBe(bill.scheduledDays);
    expect(bill.chargesPaisa).toBe(132000);
    expect(dayConfirmBlock(resumed, "2026-12-04", "2026-12-07")).toBe("paused");
    expect(billText(resumed, bill, "en")).toContain("Paused 2");
  });

  it("resume on the pause day cancels it; pause spanning a period charges neither side", () => {
    expect(resumedWala(pausedWala(wala(), "2026-12-20"), "2026-12-20").pauses).toBeUndefined();
    const s = state({
      billingStartDay: 10,
      walay: [wala({ pauses: [{ from: "2027-01-05", to: "2027-01-15" }] })],
      entries: [aaya("2027-01-09"), aaya("2027-01-10")]
    });
    // Confirmed aaya wins over pause on both sides of the period.
    expect(computeBill(s, "w1", "2026-12", "2027-01-20")?.chargesPaisa).toBe(44000);
    expect(computeBill(s, "w1", "2027-01", "2027-01-20")?.chargesPaisa).toBe(44000);
    expect(isPausedOn(s.walay[0]!, "2027-01-15")).toBe(true);
  });

  it("fixed pause reduces pro-rata and a whole-period pause charges zero", () => {
    const fixed = wala({
      preset: "kaam",
      name: "Kaam wali",
      rateType: "fixed",
      unitLabel: "mahina",
      schedule: [1, 2, 3, 4, 5, 6],
      rateHistory: [{ from: "2026-11-01", ratePaisa: 3100000 }],
      pauses: [{ from: "2026-12-01", to: "2026-12-10" }]
    });
    const bill = computeBill(state({ walay: [fixed] }), "w1", "2026-12", "2026-12-31")!;
    expect(bill.fixedFullPaisa).toBe(3100000);
    expect(bill.fixedPausedDays).toBe(9); // 1-10 Dec minus Sunday 6th (off day)
    expect(bill.fixedPaisa).toBe(2066667); // 27 scheduled days in Dec
    const sundayOnly = { ...fixed, pauses: [{ from: "2026-12-06", to: "2026-12-06" }] };
    expect(computeBill(state({ walay: [sundayOnly] }), "w1", "2026-12", "2026-12-31")?.fixedPaisa).toBe(3100000);
    const whole = { ...fixed, pauses: [{ from: "2026-12-01", to: "2026-12-31" }] };
    expect(computeBill(state({ walay: [whole] }), "w1", "2026-12", "2026-12-31")?.fixedPaisa).toBe(0);
  });

  it("pause and billing start survive validation and cross-tab merge", () => {
    const base = state();
    const local = state({ billingStartDay: 10, walay: [pausedWala(wala(), "2026-12-20")] });
    const remote = state({ walay: [{ ...wala(), name: "Doodh bhai" }] });
    const merged = mergeStates(base, local, remote);
    expect(merged.billingStartDay).toBe(10);
    expect(merged.walay[0]?.name).toBe("Doodh bhai");
    expect(merged.walay[0]?.pauses).toEqual([{ from: "2026-12-20" }]);
    const roundtrip = validateState(JSON.parse(JSON.stringify(local)), "2026-12-20");
    expect(roundtrip.ok && roundtrip.state.walay[0]?.pauses).toEqual([{ from: "2026-12-20" }]);
    expect(validateState(state({ walay: [wala({ pauses: [{ from: "2026-12-10", to: "2026-12-09" }] })] })).ok).toBe(false);
  });
});

describe("farq and khali differentiation proof", () => {
  it("khali is exact, residual is named, and paused days are a farq cause", () => {
    const s = state({
      walay: [wala({ pauses: [{ from: "2026-12-03", to: "2026-12-03" }] })],
      entries: [aaya("2026-12-01"), { walaId: "w1", date: "2026-12-02", status: "nagha" }]
    });
    const bill = computeBill(s, "w1", "2026-12", "2026-12-05")!;
    expect(bill.khaliDays).toBe(1); // 4 Dec; 5 Dec pending, 3 Dec paused
    expect(bill.pausedDays).toBe(1);
    const khaliFarq = milao(s, "w1", "2026-12", "2026-12-05", bill.baqiPaisa + 44000)!;
    // nagha, khali and pause each equal Rs 440 here, so no single cause is claimed.
    expect(khaliFarq.exact).toBe(false);
    expect(khaliFarq.parts).toEqual([]);
    expect(khaliFarq.candidates.map((c) => c.kind)).toEqual(expect.arrayContaining(["nagha", "khali", "pause"]));
    const residual = milao(s, "w1", "2026-12", "2026-12-05", bill.baqiPaisa + 3700)!;
    expect(residual.exact).toBe(false);
    expect(residual.residualPaisa).toBe(3700);
  });

  it("fixed pause farq names pause, not a phantom old rate", () => {
    const fixed = wala({
      preset: "kaam",
      name: "Kaam wali",
      rateType: "fixed",
      unitLabel: "mahina",
      schedule: [0, 1, 2, 3, 4, 5, 6],
      rateHistory: [{ from: "2026-11-01", ratePaisa: 3100000 }],
      pauses: [{ from: "2026-12-01", to: "2026-12-10" }]
    });
    const s = state({ walay: [fixed] });
    const bill = computeBill(s, "w1", "2026-12", "2026-12-31")!;
    const result = milao(s, "w1", "2026-12", "2026-12-31", bill.baqiPaisa + 1000000)!;
    expect(result.exact).toBe(true);
    expect(result.parts).toEqual([{ kind: "pause", amountPaisa: 1000000, days: 10 }]);
    expect(result.candidates.map((c) => c.kind)).not.toContain("oldRate");
  });

  it("archive closes an open pause so restore does not revive it", () => {
    const paused = pausedWala(wala(), "2026-12-05");
    const archived = archivedWala(paused, "2026-12-10");
    expect(archived.pauses).toEqual([{ from: "2026-12-05", to: "2026-12-10" }]);
    const restored = restoredWala(archived, "2027-03-01");
    expect(isPausedOn(restored, "2027-03-01")).toBe(false);
  });

  it("backup kind marker survives validation; old backups stay unmarked", () => {
    const marked = validateState({ ...state(), backupKind: "operator" }, "2026-12-20");
    expect(marked.ok && marked.backupKind).toBe("operator");
    const old = validateState(state(), "2026-12-20");
    expect(old.ok && old.backupKind).toBeUndefined();
    const junk = validateState({ ...state(), backupKind: "banana" }, "2026-12-20");
    expect(junk.ok && junk.backupKind).toBeUndefined();
  });
});

describe("PIN lock and protected backup recovery", () => {
  it("PIN and recovery code verify without storing either secret", async () => {
    const code = makeRecoveryCode();
    const record = await createPinRecord("2468", code);
    expect(JSON.stringify(record)).not.toContain("2468");
    expect(JSON.stringify(record)).not.toContain(code.replace(/-/g, ""));
    expect(await verifyPin(record, "2468")).toBe(true);
    expect(await verifyPin(record, "1357")).toBe(false);
    expect(await verifyRecoveryCode(record, code.toLowerCase())).toBe(true);
    expect(parsePinRecord(JSON.stringify(record))).toEqual(record);
    expect(parsePinRecord('{"version":1}')).toBeNull();
  });

  it("protected backup roundtrips and wrong password cannot open it", async () => {
    const plain = JSON.stringify({ ...state(), exportedAt: "2026-12-20T00:00:00.000Z" });
    const encrypted = await encryptBackupText(plain, "correct horse");
    expect(isEncryptedBackupText(encrypted)).toBe(true);
    expect(encrypted).not.toContain("Doodh wala");
    expect(await decryptBackupText(encrypted, "correct horse")).toBe(plain);
    await expect(decryptBackupText(encrypted, "wrong horse")).rejects.toThrow();
    expect(isEncryptedBackupText(plain)).toBe(false);
  });
});

describe("operator demo reseed", () => {
  it("pristine stale operator demo reseeds, edited does not", async () => {
    const { buildOperatorSeed } = await import("../src/domain/operator");
    const { reseedIfStaleDemo } = await import("../src/domain/seed");
    const stale = buildOperatorSeed("2026-12-20");
    expect(reseedIfStaleDemo(stale, "2027-03-15", buildOperatorSeed).seedStamp).toBe("2027-03-15");
    const edited = { ...stale, money: stale.money.slice(1) };
    expect(reseedIfStaleDemo(edited, "2027-03-15", buildOperatorSeed)).toBe(edited);
  });
});

describe("opening baqi (purana baqi)", () => {
  it("counts once from start period, negative is advance credit, caps on import", () => {
    const s = state({
      walay: [wala({ openingBaqiPaisa: 80000, startDate: "2026-12-01" })],
      entries: [aaya("2026-12-01")]
    });
    const dec = computeBill(s, "w1", "2026-12", "2026-12-31")!;
    expect(dec.pichlaBaqiPaisa).toBe(80000);
    expect(dec.baqiPaisa).toBe(80000 + 44000);
    const jan = computeBill(s, "w1", "2027-01", "2027-01-31")!;
    expect(jan.pichlaBaqiPaisa).toBe(80000 + 44000); // once, carried
    const before = computeBill(s, "w1", "2026-11", "2026-12-31")!;
    expect(before.pichlaBaqiPaisa).toBe(0);
    const credit = state({ walay: [wala({ openingBaqiPaisa: -50000, startDate: "2026-12-01" })] });
    expect(computeBill(credit, "w1", "2026-12", "2026-12-31")!.baqiPaisa).toBe(-50000);
    const roundtrip = validateState(JSON.parse(JSON.stringify(s)), "2026-12-31");
    expect(roundtrip.ok && roundtrip.state.walay[0]?.openingBaqiPaisa).toBe(80000);
    expect(validateState(state({ walay: [wala({ openingBaqiPaisa: 100_000_001 })] }), "2026-12-31").ok).toBe(false);
  });
});

describe("operator load, cash today, CSV", () => {
  it("load sums routine minus nagha/paused; cash is by cash date; CSV escapes formulas", async () => {
    const { routeLoad, cashCollectedOn, operatorCsv } = await import("../src/domain/operator");
    const s = state({
      walay: [
        wala({ id: "a", name: "=cmd", defaultQtyMilli: 2000 }),
        wala({ id: "b", name: "B", defaultQtyMilli: 1000 }),
        wala({ id: "c", name: "C", defaultQtyMilli: 3000, pauses: [{ from: "2026-12-01" }] })
      ],
      entries: [
        { walaId: "b", date: "2026-12-19", status: "nagha" },
        { walaId: "a", date: "2026-12-19", status: "aaya", qtyMilli: 2500, ratePaisa: 22000 }
      ],
      money: [
        { id: "m1", walaId: "a", date: "2026-12-19", appliesToMonth: "2026-11", kind: "payment", amountPaisa: 50000 },
        { id: "m2", walaId: "a", date: "2026-12-18", appliesToMonth: "2026-12", kind: "advance", amountPaisa: 70000 },
        { id: "m3", walaId: "a", date: "2026-12-19", appliesToMonth: "2026-12", kind: "deduction", amountPaisa: 9000 }
      ]
    });
    expect(routeLoad(s, "2026-12-19")).toEqual([{ unitLabel: "litre", qtyMilli: 2500 }]);
    expect(cashCollectedOn(s, "2026-12-19")).toBe(50000);
    const csv = operatorCsv(s, "2026-12", "2026-12-19");
    expect(csv).toContain("'=cmd");
    expect(csv.split("\n")[0]).toContain("pichla_baqi");
  });
});
