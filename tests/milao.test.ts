import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { buildSeed } from "../src/domain/seed";
import { computeBill } from "../src/domain/bill";
import { milao, milaoText } from "../src/domain/milao";

const today = "2026-12-18";
const seed = buildSeed(today);

describe("wala ki copy se milao", () => {
  it("seed farq: nagha gin lene se farq poora milta hai", () => {
    const bill = computeBill(seed, "demo-doodh", "2026-12", today)!;
    const probe = milao(seed, "demo-doodh", "2026-12", today, bill.baqiPaisa)!;
    const nagha = probe.candidates.find((c) => c.kind === "nagha");
    expect(nagha).toBeTruthy();
    const r = milao(seed, "demo-doodh", "2026-12", today, bill.baqiPaisa + nagha!.amountPaisa)!;
    expect(r.exact).toBe(true);
    expect(r.parts.reduce((s, p) => s + p.amountPaisa, 0)).toBe(r.farqPaisa);
    expect(r.residualPaisa).toBe(0);
  });
  it("barabar kul par farq zero", () => {
    const bill = computeBill(seed, "demo-akhbar", "2026-12", today)!;
    const r = milao(seed, "demo-akhbar", "2026-12", today, bill.baqiPaisa)!;
    expect(r.farqPaisa).toBe(0);
    expect(r.exact).toBe(true);
  });
  it("na milne wala farq residual ke saath sach bolta hai", () => {
    const bill = computeBill(seed, "demo-doodh", "2026-12", today)!;
    const r = milao(seed, "demo-doodh", "2026-12", today, bill.baqiPaisa + 12345)!;
    if (!r.exact) expect(r.residualPaisa).toBe(12345);
    expect(r.parts.reduce((s, p) => s + p.amountPaisa, 0) + r.residualPaisa).toBe(r.farqPaisa);
  });
  it("property: parts + residual hamesha farq ke barabar", () => {
    fc.assert(
      fc.property(fc.integer({ min: -200000, max: 200000 }), fc.constantFrom(...seed.walay.map((w) => w.id)), (delta, walaId) => {
        const bill = computeBill(seed, walaId, "2026-12", today)!;
        const r = milao(seed, walaId, "2026-12", today, bill.baqiPaisa + delta)!;
        return r.parts.reduce((s, p) => s + p.amountPaisa, 0) + r.residualPaisa === r.farqPaisa && r.farqPaisa === delta;
      }),
      { seed: 42, numRuns: 500 }
    );
  });
  it("polite WhatsApp farq teeno zubaanon mein, ilzaam nahi", () => {
    const bill = computeBill(seed, "demo-doodh", "2026-12", today)!;
    const probe = milao(seed, "demo-doodh", "2026-12", today, bill.baqiPaisa)!;
    const nagha = probe.candidates.find((c) => c.kind === "nagha")!;
    const r = milao(seed, "demo-doodh", "2026-12", today, bill.baqiPaisa + nagha.amountPaisa)!;
    for (const lang of ["roman", "ur", "en"] as const) {
      const text = milaoText(seed.walay[0]!, "2026-12", r, lang);
      expect(text).toContain("Monthly Walay");
      expect(text.length).toBeGreaterThan(50);
    }
    expect(milaoText(seed.walay[0]!, "2026-12", r, "roman")).toContain("Baraye meharbani");
  });
});

import { validateState } from "../src/domain/validate";
describe("mahina band lite", () => {
  it("closedMonths import roundtrip, future band rejected", () => {
    const s = structuredClone(seed);
    s.walay[0]!.closedMonths = ["2026-11"];
    const ok = validateState(s, today);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.state.walay[0]!.closedMonths).toEqual(["2026-11"]);
    s.walay[0]!.closedMonths = ["2027-01"];
    expect(validateState(s, today).ok).toBe(false);
  });
});

import { mergeStates } from "../src/domain/merge";
describe("fri evening band/milao fixes", () => {
  it("adaigi na ginna farq ki wajah ban sakta hai", () => {
    const bill = computeBill(seed, "demo-akhbar", "2026-12", today)!;
    expect(bill.paymentPaisa).toBeGreaterThan(0);
    const r = milao(seed, "demo-akhbar", "2026-12", today, bill.baqiPaisa + bill.paymentPaisa)!;
    expect(r.exact).toBe(true);
    expect(r.parts.some((p) => p.kind === "payment")).toBe(true);
  });
  it("cross-tab merge band aur sent dono bachata hai", () => {
    const base = structuredClone(seed);
    const local = structuredClone(seed);
    local.walay[0]!.closedMonths = ["2026-12"];
    local.updatedAt = "2026-12-18T10:00:00Z";
    const remote = structuredClone(seed);
    remote.walay[0]!.sentMonths = ["2026-12"];
    remote.updatedAt = "2026-12-18T11:00:00Z";
    const merged = mergeStates(base, local, remote);
    expect(merged.walay[0]!.closedMonths).toEqual(["2026-12"]);
    expect(merged.walay[0]!.sentMonths).toEqual(["2026-12"]);
  });
});

describe("sat evening milao honesty", () => {
  it("unexplained farq WhatsApp text mein residual line jaati hai", () => {
    const bill = computeBill(seed, "demo-doodh", "2026-12", today)!;
    const r = milao(seed, "demo-doodh", "2026-12", today, bill.baqiPaisa + 12345)!;
    expect(r.exact).toBe(false);
    const text = milaoText(seed.walay[0]!, "2026-12", r, "roman");
    expect(text).toContain("Itna farq abhi samajh nahi aaya");
    expect(text).toContain("Rs 123.45");
  });
  it("wala kam maange to farq signed negative dikhta hai", () => {
    const bill = computeBill(seed, "demo-doodh", "2026-12", today)!;
    const r = milao(seed, "demo-doodh", "2026-12", today, bill.baqiPaisa - 50000)!;
    const text = milaoText(seed.walay[0]!, "2026-12", r, "roman");
    expect(text).toContain("-Rs 500");
  });
});

describe("milao fixed nagha denominator", () => {
  it("divides by the full month's routine days, not days elapsed", () => {
    // Fixed Mon-Sat wala, Rs 27,000/month. Dec 2026 has 27 Mon-Sat
    // days, so one nagha deducted pro-rata is exactly Rs 1,000 —
    // even when milao runs on the 10th (9 routine days elapsed).
    const wala = {
      id: "kaam-1",
      preset: "kaam" as const,
      name: "Kaam wali",
      rateType: "fixed" as const,
      unitLabel: "mahina",
      rateHistory: [{ from: "2026-12-01", ratePaisa: 2_700_000 }],
      defaultQtyMilli: 1000,
      qtyStepMilli: 1000,
      schedule: [1, 2, 3, 4, 5, 6],
      scheduleHistory: [],
      startDate: "2026-12-01",
      sentMonths: [],
      sortOrder: 1
    };
    const state = {
      ...seed,
      walay: [wala],
      entries: [{ walaId: "kaam-1", date: "2026-12-02", status: "nagha" as const }],
      money: []
    };
    const bill = computeBill(state, "kaam-1", "2026-12", "2026-12-10")!;
    expect(bill.scheduledDays).toBe(9);
    const r = milao(state, "kaam-1", "2026-12", "2026-12-10", bill.baqiPaisa - 100_000)!;
    expect(r.candidates.find((c) => c.kind === "nagha")!.amountPaisa).toBe(-100_000);
    expect(r.exact).toBe(true);
  });
});
