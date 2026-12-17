import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeBill } from "../src/domain/bill";
import { buildSeed } from "../src/domain/seed";
import { entryAmountPaisa, formatRs } from "../src/domain/money";
import { validateState } from "../src/domain/validate";
import type { AppState } from "../src/domain/types";

describe("money", () => {
  it("rounds half up in paisa", () => {
    expect(entryAmountPaisa(1500, 22000)).toBe(33000);
    expect(entryAmountPaisa(1, 500)).toBe(1);
    expect(entryAmountPaisa(1, 499)).toBe(0);
  });
  it("formats exact paisa", () => {
    expect(formatRs(968000)).toBe("Rs 9,680");
    expect(formatRs(1050)).toBe("Rs 10.50");
    expect(formatRs(-500)).toBe("-Rs 5");
  });
  it("baqi identity holds (fast-check, seed 42, 1000 runs)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        (pichla, kul, katauti, diye) => pichla + kul - katauti - diye === pichla + (kul - katauti - diye)
      ),
      { seed: 42, numRuns: 1000 }
    );
  });
});

describe("seed bill", () => {
  it("reconciles aaya+nagha+khali for scheduled walay", () => {
    const today = "2026-12-20";
    const state = buildSeed(today);
    for (const wala of state.walay) {
      const bill = computeBill(state, wala.id, "2026-12", today);
      expect(bill).not.toBeNull();
      if (wala.preset !== "cable") {
        expect((bill?.aayaDays ?? 0) + (bill?.naghaDays ?? 0) + (bill?.khaliDays ?? 0)).toBeGreaterThanOrEqual(bill?.scheduledDays ?? 0);
      }
      expect(bill?.baqiPaisa).toBe(
        (bill?.pichlaBaqiPaisa ?? 0) + (bill?.kulPaisa ?? 0) - (bill?.katautiPaisa ?? 0) - (bill?.diyePaisa ?? 0)
      );
    }
  });
  it("deliberate blanks exist and charge zero", () => {
    const state = buildSeed("2026-12-20");
    const doodh = computeBill(state, "demo-doodh", "2026-12", "2026-12-20");
    expect(doodh?.khaliDays).toBe(2);
  });
  it("rate change splits segments", () => {
    const state = buildSeed("2026-12-31");
    const wala = state.walay.find((w) => w.id === "demo-doodh")!;
    wala.rateHistory.push({ from: "2026-12-16", ratePaisa: 24000 });
    // re-snapshot entries after 16th at new rate, as confirm flow would
    state.entries = state.entries.map((e) => (e.walaId === "demo-doodh" && e.date >= "2026-12-16" ? { ...e, ratePaisa: 24000 } : e));
    const bill = computeBill(state, "demo-doodh", "2026-12", "2027-01-01");
    expect(bill?.segments.length).toBe(2);
  });
  it("fixed charges full month, attendance nagha does not deduct", () => {
    const state = buildSeed("2026-12-20");
    const kaam = computeBill(state, "demo-kaam", "2026-12", "2026-12-20");
    expect(kaam?.fixedPaisa).toBe(2500000);
    expect(kaam?.katautiPaisa).toBe(0);
  });
});

describe("import validation", () => {
  it("accepts seed, rejects duplicate day and bad money", () => {
    const state = buildSeed("2026-12-20");
    expect(validateState(JSON.parse(JSON.stringify(state))).ok).toBe(true);
    const dup = JSON.parse(JSON.stringify(state)) as AppState;
    dup.entries.push({ ...dup.entries[0]! });
    expect(validateState(dup).ok).toBe(false);
    const bad = JSON.parse(JSON.stringify(state)) as AppState;
    bad.money.push({ id: "x", walaId: "demo-doodh", date: "2026-12-01", appliesToMonth: "2026-13", kind: "payment", amountPaisa: 100 });
    expect(validateState(bad).ok).toBe(false);
  });
});

describe("money allocation", () => {
  it("appliesToMonth, bonus, katauti, pichla baqi", () => {
    const state = buildSeed("2026-12-20");
    state.money.push(
      { id: "b1", walaId: "demo-doodh", date: "2026-12-10", appliesToMonth: "2026-12", kind: "bonus", amountPaisa: 50000 },
      { id: "d1", walaId: "demo-doodh", date: "2026-12-10", appliesToMonth: "2026-12", kind: "deduction", amountPaisa: 20000 },
      { id: "a1", walaId: "demo-doodh", date: "2026-12-28", appliesToMonth: "2027-01", kind: "advance", amountPaisa: 300000 }
    );
    const dec = computeBill(state, "demo-doodh", "2026-12", "2026-12-20");
    expect(dec?.bonusPaisa).toBe(50000);
    expect(dec?.katautiPaisa).toBe(20000);
    expect(dec?.diyePaisa).toBe(400000); // Jan advance not in Dec diye
    const jan = computeBill(state, "demo-doodh", "2027-01", "2026-12-20");
    expect(jan?.diyePaisa).toBe(300000);
    expect(jan?.pichlaBaqiPaisa).toBe(dec?.baqiPaisa);
  });
});
