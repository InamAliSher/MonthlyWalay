import { describe, expect, it } from "vitest";
import { computeBill, computeBills } from "../src/domain/bill";
import { buildSeed } from "../src/domain/seed";
import { billText, negativeBaqiLabelKey } from "../src/domain/share";
import { salvageState, validateState } from "../src/domain/validate";
import type { AppState } from "../src/domain/types";

describe("overnight remainders", () => {
  it("segments stay chronological when a rate returns (220 -> 240 -> 220)", () => {
    const state = buildSeed("2026-12-31");
    const doodh = state.walay.find((w) => w.id === "demo-doodh")!;
    doodh.rateHistory = [
      { from: "2026-11-01", ratePaisa: 22000 },
      { from: "2026-12-11", ratePaisa: 24000 },
      { from: "2026-12-21", ratePaisa: 22000 }
    ];
    state.entries = state.entries.filter((e) => e.walaId !== "demo-doodh" || !e.date.startsWith("2026-12"));
    for (let d = 1; d <= 30; d++)
      state.entries.push({
        walaId: "demo-doodh",
        date: `2026-12-${String(d).padStart(2, "0")}`,
        status: "aaya",
        qtyMilli: 1000,
        ratePaisa: d <= 10 ? 22000 : d <= 20 ? 24000 : 22000
      });
    const bill = computeBill(state, "demo-doodh", "2026-12", "2026-12-31")!;
    expect(bill.segments.map((s) => [s.ratePaisa, s.days, s.fromDate, s.toDate])).toEqual([
      [22000, 10, "2026-12-01", "2026-12-10"],
      [24000, 10, "2026-12-11", "2026-12-20"],
      [22000, 10, "2026-12-21", "2026-12-30"]
    ]);
    const text = billText(doodh, bill, "en", false, "2026-12-31");
    expect(text.indexOf("Rs 220")).toBeLessThan(text.indexOf("Rs 240"));
    expect(text.lastIndexOf("Rs 220")).toBeGreaterThan(text.indexOf("Rs 240"));
  });

  it("share grammar: one day, one blank day (English)", () => {
    const state = buildSeed("2026-12-20");
    state.entries = state.entries.filter((e) => e.walaId !== "demo-doodh" || !e.date.startsWith("2026-12"));
    state.entries.push({ walaId: "demo-doodh", date: "2026-12-01", status: "aaya", qtyMilli: 1000, ratePaisa: 22000 });
    // blank every other scheduled day up to the 19th except leave exactly one khali:
    for (let d = 3; d <= 19; d++)
      state.entries.push({ walaId: "demo-doodh", date: `2026-12-${String(d).padStart(2, "0")}`, status: "nagha" });
    const doodh = state.walay.find((w) => w.id === "demo-doodh")!;
    const bill = computeBill(state, "demo-doodh", "2026-12", "2026-12-20")!;
    expect(bill.khaliDays).toBe(1);
    const text = billText(doodh, bill, "en", false, "2026-12-20");
    expect(text).toContain("(1 day,");
    expect(text).toContain("1 day is blank, it was not charged.");
    expect(text).not.toContain("1 days");
  });

  it("negative baqi label: katauti-only credit adjusts, cash overpaid is zyada diye", () => {
    expect(negativeBaqiLabelKey({ diyePaisa: 0, katautiPaisa: 5000, pichlaBaqiPaisa: 0, kulPaisa: 1500 })).toBe("adjustNext");
    // some cash paid, but katauti decisively created the credit
    expect(negativeBaqiLabelKey({ diyePaisa: 100, katautiPaisa: 4000, pichlaBaqiPaisa: 1500, kulPaisa: 1500 })).toBe("adjustNext");
    // cash alone overpaid what was owed
    expect(negativeBaqiLabelKey({ diyePaisa: 100, katautiPaisa: 999999, pichlaBaqiPaisa: 0, kulPaisa: 0 })).toBe("zyadaDiye");
    expect(negativeBaqiLabelKey({ diyePaisa: 0, katautiPaisa: 5000, pichlaBaqiPaisa: -1000, kulPaisa: 0 })).toBe("zyadaDiye");
    expect(negativeBaqiLabelKey({ diyePaisa: 5000, katautiPaisa: 0, pichlaBaqiPaisa: 0, kulPaisa: 1500 })).toBe("zyadaDiye");
  });

  it("salvage counts invalid shell fields as dropped", () => {
    const raw = JSON.parse(JSON.stringify(buildSeed("2026-12-20"))) as Record<string, unknown>;
    raw.version = 99;
    raw.lang = "xx";
    raw.hideAmounts = "yes";
    raw.householdName = 42;
    raw.seedStamp = "not-a-date";
    raw.updatedAt = "junk";
    const salvaged = salvageState(raw)!;
    expect(salvaged.keptWalay).toBe(7);
    expect(salvaged.dropped).toBe(6);
    expect(salvaged.state.lang).toBe("roman");
  });

  it("crafted-import caps: walay and history bounds reject", () => {
    const base = buildSeed("2026-12-20");
    const many = JSON.parse(JSON.stringify(base)) as AppState;
    many.walay = Array.from({ length: 101 }, (_, i) => ({ ...many.walay[0]!, id: `w${i}` }));
    expect(validateState(many, "2026-12-20").ok).toBe(false);
    const hist = JSON.parse(JSON.stringify(base)) as AppState;
    hist.walay[0]!.rateHistory = Array.from({ length: 241 }, (_, i) => ({
      from: `20${String(10 + Math.floor(i / 12)).slice(-2)}-${String((i % 12) + 1).padStart(2, "0")}-01`,
      ratePaisa: 22000
    }));
    expect(validateState(hist, "2026-12-20").ok).toBe(false);
  });

  it("crafted-max state: Mahina bills for 100 walay do not freeze", () => {
    const base = buildSeed("2026-12-20");
    const walay = Array.from({ length: 100 }, (_, i) => ({
      ...base.walay[0]!,
      id: `w${i}`,
      name: `Wala ${i}`,
      rateHistory: Array.from({ length: 240 }, (_, j) => ({
        from: `${2007 + Math.floor(j / 12)}-${String((j % 12) + 1).padStart(2, "0")}-01`,
        ratePaisa: 22000
      })),
      scheduleHistory: Array.from({ length: 240 }, (_, j) => ({
        from: `${2007 + Math.floor(j / 12)}-${String((j % 12) + 1).padStart(2, "0")}-01`,
        days: [0, 1, 2, 3, 4, 5, 6]
      })),
      startDate: "2007-01-01"
    }));
    const entries = walay.flatMap((w) =>
      Array.from({ length: 500 }, (_, d) => ({
        walaId: w.id,
        date: `${2025 + Math.floor(d / 336)}-${String((Math.floor(d / 28) % 12) + 1).padStart(2, "0")}-${String((d % 28) + 1).padStart(2, "0")}`,
        status: "aaya" as const,
        qtyMilli: 1000,
        ratePaisa: 22000
      }))
    );
    const money = walay.flatMap((w) =>
      Array.from({ length: 200 }, (_, d) => ({
        id: `${w.id}-m${d}`,
        walaId: w.id,
        date: "2026-12-01",
        appliesToMonth: "2026-12",
        kind: "payment" as const,
        amountPaisa: 100
      }))
    );
    const state: AppState = { ...base, walay, entries, money };
    const t0 = performance.now();
    const bills = computeBills(state, "2026-12", "2026-12-20");
    const elapsed = performance.now() - t0;
    expect(bills.size).toBe(100);
    expect(elapsed).toBeLessThan(5000);
  });

  it("computeBills matches computeBill for every wala", () => {
    const state = buildSeed("2026-12-20");
    const all = computeBills(state, "2026-12", "2026-12-20");
    for (const w of state.walay) expect(all.get(w.id)).toEqual(computeBill(state, w.id, "2026-12", "2026-12-20"));
  });
});
